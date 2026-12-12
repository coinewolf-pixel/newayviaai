import { execFileSync } from 'child_process';
import { chat, getImageEngine } from './ai.ts';
import { comfyImg2Img, comfyColoringBook, comfyTxt2Img } from './comfy.ts';

export class DisallowedContentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DisallowedContentError';
  }
}

const BLOCKED_RE =
  /\b(nudify|undress|naked|nude|nsfw|porn|hentai|explicit|раздень|раздеть|голая|голый|обнаж|нюдс|интим|порно|эротик)\b/i;

function guardPrompt(prompt: string) {
  if (BLOCKED_RE.test(prompt || '')) {
    throw new DisallowedContentError(
      'Я не создаю и не редактирую изображения сексуального или обнажённого характера. Могу сделать обычное фото, арт или правку (фон, стиль, цвет).'
    );
  }
}

export function cleanPromptFlags(p: string): string {
  return (p || '')
    .replace(/--[a-zA-Z0-9_-]+(?:=[^\s]+|\s+(?!--)[\w.:/-]+)?/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 420);
}

async function enhancePrompt(prompt: string): Promise<string> {
  try {
    const enhanced = await chat(
      [
        {
          role: 'user',
          content:
            'Ниже запрос пользователя на картинку (может быть на русском, армянском, английском или транслитом). ' +
            'Переведи его смысл ТОЧНО на английский язык в виде промпта для Stable Diffusion / Flux, НЕ придумывай лишних объектов. ' +
            'Добавь качественные теги: photorealistic, highly detailed, sharp focus, natural lighting. ' +
            'Верни ТОЛЬКО короткий детальный промпт НА АНГЛИЙСКОМ без кавычек и пояснений.\n\n' +
            'Запрос: ' +
            prompt,
        },
      ],
      { fast: true }
    );
    const cleaned = cleanPromptFlags(enhanced.replace(/^["']|["']$/g, '').trim());
    if (cleaned && cleaned.length <= 500) return cleaned;
  } catch {
    // fallback to original cleaned prompt
  }
  return prompt;
}

async function generateViaFal(falKey: string, engPrompt: string, originalPrompt: string) {
  const r = await fetch('https://fal.run/fal-ai/flux-pro/v1.1', {
    method: 'POST',
    headers: {
      Authorization: `Key ${falKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      prompt: engPrompt,
      image_size: 'portrait_4_3',
      safety_tolerance: '2',
      output_format: 'jpeg',
    }),
    signal: AbortSignal.timeout(90000),
  });
  if (!r.ok) throw new Error(`FAL HTTP ${r.status}`);
  const j = (await r.json()) as { images?: Array<{ url?: string }> };
  const outUrl = j.images?.[0]?.url;
  if (!outUrl) throw new Error('FAL: пустой URL изображения');
  const imgResp = await fetch(outUrl, { signal: AbortSignal.timeout(720000) });
  if (!imgResp.ok) throw new Error(`FAL image HTTP ${imgResp.status}`);
  const buf = Buffer.from(await imgResp.arrayBuffer());
  return {
    prompt: originalPrompt,
    enhanced: engPrompt,
    url: outUrl,
    image_b64: buf.toString('base64'),
    mime: 'image/jpeg',
    engine: 'flux-pro-1.1',
  };
}

async function generateViaPollinations(engPrompt: string, originalPrompt: string) {
  const seed = Math.floor(Math.random() * 1_000_000) + 1;
  const q = encodeURIComponent(engPrompt);
  const url = `https://image.pollinations.ai/prompt/${q}?width=1024&height=1024&nologo=true&nofeed=true&enhance=true&seed=${seed}&model=flux`;

  const out: {
    prompt: string;
    enhanced: string;
    url: string;
    image_b64?: string;
    mime?: string;
    engine?: string;
  } = { prompt: originalPrompt, enhanced: engPrompt, url, engine: 'pollinations' };

  try {
    const resp = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(90000),
    });
    if (resp.ok) {
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      const buf = Buffer.from(await resp.arrayBuffer());
      if (ct.startsWith('image/') && buf.length > 10_000) {
        out.image_b64 = buf.toString('base64');
        out.mime = ct.split(';')[0] || 'image/jpeg';
      }
    }
  } catch {
    // Return URL fallback so browser can still attempt load
  }

  return out;
}

export async function generateImage(prompt: string, enhance = true) {
  guardPrompt(prompt);
  const cleanP = cleanPromptFlags(prompt);
  const eng = cleanPromptFlags(enhance ? await enhancePrompt(cleanP) : cleanP);

  // 1. Paid FAL_KEY if explicitly configured
  const falKey = (process.env.FAL_KEY || '').trim();
  if (falKey) {
    try {
      return await generateViaFal(falKey, eng, prompt);
    } catch {
      // fall through to local ComfyUI / Pollinations
    }
  }

  // 2. Primary default: Local ComfyUI (:8188)
  if (getImageEngine() !== 'pollinations') {
    try {
      const localRes = await comfyTxt2Img(eng);
      return {
        prompt,
        enhanced: eng,
        url: localRes.url,
        image_b64: localRes.image_b64,
        mime: localRes.mime,
        engine: localRes.engine,
        checkpoint: localRes.checkpoint,
      };
    } catch {
      // ComfyUI (:8188) unavailable -> fall back to Pollinations
    }
  }

  // 3. Last fallback: external Pollinations
  return generateViaPollinations(eng, prompt);
}

export async function editImage(imageUrl: string, instruction: string) {
  guardPrompt(instruction);
  const cleanInstr = cleanPromptFlags(instruction);
  const falKey = (process.env.FAL_KEY || '').trim();

  // Translate edit instruction into clean English Stable Diffusion prompt
  const engInstruction = await enhancePrompt(cleanInstr);

  // 1. Local ComfyUI Img2Img when FAL_KEY is not set and ComfyUI is primary
  if (!falKey && getImageEngine() !== 'pollinations') {
    try {
      const edited = await comfyImg2Img(imageUrl, engInstruction);
      return {
        prompt: instruction,
        enhanced: engInstruction,
        instruction,
        url: edited.url,
        image_b64: edited.image_b64,
        mime: edited.mime,
        engine: edited.engine,
        checkpoint: edited.checkpoint,
        type: 'image',
      };
    } catch {
      // fall back to vision-guided generation when ComfyUI :8188 is unavailable
    }
  }

  if (/(раскраск|raskrask|nerkir|ներկիր|контур|kontur|обведи|coloring|lineart|чёрно-бел.*рисунок|черно-бел.*рисунок)/i.test(cleanInstr)) {
    const b64Out = execFileSync('/home/ayvia/ayvia-ai.old/ComfyUI/venv/bin/python', ['server/make_coloring.py'], { input: imageUrl, encoding: 'utf-8', maxBuffer: 50 * 1024 * 1024 });
    const dataUrl = `data:image/png;base64,${b64Out.trim()}`;
    return { prompt: cleanInstr, enhanced: 'coloring book lineart', url: dataUrl, image_b64: b64Out.trim(), mime: 'image/png', engine: 'ayvia-lineart', checkpoint: 'pillow-edges', instruction, type: 'image' };
  }

  // 2. Vision description fallback (for FAL_KEY or when ComfyUI is offline)
  let prompt = engInstruction;
  try {
    prompt = await chat(
      [
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text:
                'Составь детальный промпт на английском для генерации отредактированной версии этого изображения. ' +
                'Сохрани ключевые черты и композицию, примени изменение: ' +
                cleanInstr,
            },
            { type: 'image_url', image_url: { url: imageUrl } },
          ],
        },
      ],
      { vision: true, fast: true }
    );
  } catch {
    prompt = engInstruction;
  }

  const out = await generateImage(prompt, false);
  return { ...out, instruction, type: 'image' };
}

function escapeHtml(s: string): string {
  return (s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function parseSlides(raw: string): {
  title: string;
  subtitle: string;
  slides: Array<{ title: string; bullets: string[] }>;
} {
  let title = 'Презентация';
  let subtitle = '';
  const tm = raw.match(/^\s*TITLE:\s*(.+?)\s*$/mi);
  if (tm) title = tm[1].trim();
  const sm = raw.match(/^\s*SUBTITLE:\s*(.+?)\s*$/mi);
  if (sm) subtitle = sm[1].trim();

  const slideRegex = /^-{2,}\s*SLIDE:\s*(.+?)\s*-{2,}\s*$/gm;
  const parts: Array<{ title: string; start: number; end: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = slideRegex.exec(raw)) !== null) {
    parts.push({ title: m[1].trim(), start: m.index, end: m.index + m[0].length });
  }

  const slides: Array<{ title: string; bullets: string[] }> = [];
  for (let i = 0; i < parts.length; i++) {
    const cur = parts[i];
    const nextStart = i + 1 < parts.length ? parts[i + 1].start : raw.length;
    const body = raw.slice(cur.end, nextStart);
    const bullets = body
      .split(/\r?\n/)
      .map((ln) => ln.trim())
      .filter((ln) => ln && !/^(title|subtitle):/i.test(ln))
      .map((ln) => ln.replace(/^[-*•]\s*/, '').trim())
      .filter(Boolean)
      .slice(0, 6);
    if (cur.title) {
      slides.push({ title: cur.title, bullets });
    }
  }

  return { title, subtitle, slides };
}

export async function makeSlides(topic: string) {
  const sys =
    'Ты делаешь презентации. Формат ответа СТРОГО такой, без markdown:\n' +
    'TITLE: заголовок презентации\n' +
    'SUBTITLE: короткий подзаголовок\n' +
    '---SLIDE: Заголовок слайда 1---\n' +
    '- короткий пункт\n' +
    'Сделай 6-10 слайдов. Язык — как у пользователя.';

  const raw = await chat([{ role: 'user', content: topic }], { systemInstruction: sys });
  let data = parseSlides(raw);
  if (data.slides.length === 0) {
    data = {
      title: topic.slice(0, 60) || 'Презентация',
      subtitle: '',
      slides: [{ title: 'Содержание', bullets: [raw.slice(0, 300)] }],
    };
  }

  const titleEsc = escapeHtml(data.title);
  const subEsc = escapeHtml(data.subtitle);
  const sections = [
    `<section><h1>${titleEsc}</h1><h3>${subEsc}</h3></section>`,
    ...data.slides.map(
      (sl) =>
        `<section><h2>${escapeHtml(sl.title)}</h2><ul>${sl.bullets
          .map((b) => `<li>${escapeHtml(b)}</li>`)
          .join('')}</ul></section>`
    ),
  ].join('\n');

  const html = `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${titleEsc}</title><link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/reveal.js@4.6.1/dist/reveal.css"><link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/reveal.js@4.6.1/dist/theme/black.css"><style>.reveal h1,.reveal h2,.reveal h3{color:#f5c84b}.reveal{font-size:30px}</style></head><body><div class="reveal"><div class="slides">${sections}</div></div><script src="https://cdn.jsdelivr.net/npm/reveal.js@4.6.1/dist/reveal.js"></script><script>Reveal.initialize({hash:true,slideNumber:true});</script></body></html>`;

  const slug = data.title.replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 40) || 'slides';
  return {
    title: data.title || topic,
    count: data.slides.length,
    file_name: `${slug}.html`,
    html_b64: Buffer.from(html, 'utf-8').toString('base64'),
  };
}
