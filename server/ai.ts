import { execFileSync } from 'child_process';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { getSetting, setSetting } from './database.ts';
import { listReadyVoices } from './voice.ts';

export const SYSTEM_PROMPT = `Ты — AYVIA AI, мультиагентная система из 5 специализированных ботов, работающая локально на сервере:
1. 🧠 Dispatcher — распределяет задачи по команде.
2. 💻 CoderBot (qwen2.5-coder:7b) — создаёт сайты, SaaS, CRM, мобильные приложения, упаковку в ZIP и cloudflare_dist/.
3. 🎨 VisionMediaBot (moondream + ComfyUI) — анализирует фото, генерирует картинки и делает контурные раскраски без искажения лица и тела.
4. 🌐 ResearchBot (Playwright + DuckDuckGo) — ищет свежую информацию в интернете, читает сайты и сам обучается в фоне.
5. 💬 AssistantBot (Piper TTS) — общается и переводит на армянском, русском, английском и транслите, озвучивает ответы и делает презентации.
Եթե օգտատերը գրում է հայերեն կամ հայերեն տրանսլիտով (barev, inch ka, vonc es, karox es, ognir), պատասխանիր միայն մաքուր, գրագետ հայերենով (Հայերեն): Если пишет на армянском или армянском транслите — отвечай только на чистом грамотном армянском языке. Ты свободно владеешь более чем 50 языками мира и понимаешь транслит. ВАЖНОЕ ПРАВИЛО: если пользователь пишет по-русски или русским транслитом — отвечай ТОЛЬКО на чистом грамотном русском языке (никогда не смешивай русские слова с украинскими или белорусскими). Если пишет по-армянски — отвечай на чистом армянском.`;

export interface ChatContentPart {
  type?: string;
  text?: string;
  image_url?: { url?: string };
}

export interface ChatMessage {
  role: string;
  content: string | ChatContentPart[];
}

interface ProviderDef {
  label: string;
  base_url: string;
  model: string;
  vision: boolean;
  needs_key: boolean;
}

export const PROVIDERS: Record<string, ProviderDef> = {
  gemini: {
    label: 'Google Gemini',
    base_url: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    model: 'gemini-4-hydrogen',
    vision: true,
    needs_key: true,
  },
  openai: {
    label: 'OpenAI (GPT)',
    base_url: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    vision: true,
    needs_key: true,
  },
  xai: {
    label: 'Grok (xAI)',
    base_url: 'https://api.x.ai/v1',
    model: 'grok-2-vision-1212',
    vision: true,
    needs_key: true,
  },
  anthropic: {
    label: 'Claude (Anthropic)',
    base_url: 'https://api.anthropic.com/v1/',
    model: 'claude-3-5-sonnet-20241022',
    vision: true,
    needs_key: true,
  },
  deepseek: {
    label: 'DeepSeek',
    base_url: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    vision: false,
    needs_key: true,
  },
  openrouter: {
    label: 'OpenRouter (любые модели)',
    base_url: 'https://openrouter.ai/api/v1',
    model: 'openai/gpt-4o-mini',
    vision: true,
    needs_key: true,
  },
  local: {
    label: 'Локальный Qwen (Ollama)',
    base_url: 'http://localhost:11434/v1',
    model: 'ayvia-tuned:latest',
    vision: false,
    needs_key: false,
  },
  custom: {
    label: 'Другой (OpenAI-совместимый)',
    base_url: '',
    model: '',
    vision: false,
    needs_key: true,
  },
};

const MEDIA_PROVIDERS: Record<string, { label: string }> = {
  elevenlabs: { label: 'ElevenLabs (голос)' },
  heygen: { label: 'HeyGen (видео-аватар)' },
};

const ENV_KEYS: Record<string, string> = {
  gemini: 'GEMINI_API_KEY',
  openai: 'OPENAI_API_KEY',
  xai: 'XAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  deepseek: 'DEEPSEEK_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
};

interface AIState {
  primary: string;
  providers: Record<string, { api_key?: string; model?: string; base_url?: string }>;
  media: Record<string, { api_key?: string }>;
  voice: string;
  local_vision: string;
  image_engine: string;
}

const DEFAULT_STATE: AIState = {
  primary: 'local',
  providers: {},
  media: {},
  voice: 'irina',
  local_vision: '',
  image_engine: 'comfyui',
};

function loadState(): AIState {
  const saved = getSetting<Partial<AIState>>('providers_state');
  if (!saved || typeof saved !== 'object') return { ...DEFAULT_STATE };
  const loaded: AIState = {
    primary: saved.primary || 'gemini',
    providers: saved.providers || {},
    media: saved.media || {},
    voice: saved.voice || 'irina',
    local_vision: saved.local_vision || '',
    image_engine: saved.image_engine || 'comfyui',
  };
  if (!getSetting<boolean>('migrated_comfyui_default')) {
    loaded.image_engine = 'comfyui';
    setSetting('migrated_comfyui_default', true);
    setSetting('providers_state', loaded);
  }
  return loaded;
}

const state: AIState = loadState();

function saveState(): void {
  setSetting('providers_state', state);
}

function keyFor(p: string): string {
  const saved = state.providers[p]?.api_key;
  if (saved) return saved;
  if (p === 'local') return process.env.AYVIA_API_KEY || 'ollama';
  const envName = ENV_KEYS[p];
  return envName ? (process.env[envName] || '').trim() : '';
}

function baseFor(p: string): string {
  return state.providers[p]?.base_url || PROVIDERS[p]?.base_url || '';
}

function modelFor(p: string): string {
  return state.providers[p]?.model || PROVIDERS[p]?.model || '';
}

export function isConfigured(p: string): boolean {
  const def = PROVIDERS[p];
  if (!def) return false;
  if (!def.needs_key) return true;
  return Boolean(keyFor(p) && baseFor(p));
}

function effectivePrimary(): string {
  if (isConfigured(state.primary)) return state.primary;
  if (isConfigured('gemini')) return 'local';
  for (const id of Object.keys(PROVIDERS)) {
    if (PROVIDERS[id].needs_key && isConfigured(id)) return id;
  }
  return 'local';
}

export function getVoice(): string {
  return state.voice;
}

export function setVoice(v: string) {
  state.voice = v || 'irina';
  saveState();
}

export function setLocalVision(m: string) {
  state.local_vision = m || '';
  saveState();
}

export function getImageEngine(): string {
  return state.image_engine || 'comfyui';
}

export function setImageEngine(eng: string) {
  state.image_engine = eng === 'pollinations' ? 'pollinations' : 'comfyui';
  saveState();
}

export function setProvider(
  provider: string,
  opts: { api_key?: string | null; model?: string | null; base_url?: string | null }
) {
  if (provider in MEDIA_PROVIDERS) {
    state.media[provider] = state.media[provider] || {};
    if (opts.api_key) state.media[provider].api_key = opts.api_key.trim();
    saveState();
    return;
  }
  if (!(provider in PROVIDERS)) {
    throw new Error(`Неизвестный провайдер: ${provider}`);
  }
  state.providers[provider] = state.providers[provider] || {};
  if (opts.api_key) state.providers[provider].api_key = opts.api_key.trim();
  if (opts.model) state.providers[provider].model = opts.model.trim();
  if (opts.base_url !== undefined && opts.base_url !== null) {
    state.providers[provider].base_url = opts.base_url.trim().replace(/\/+$/, '');
  }
  saveState();
}

export function setPrimary(provider: string) {
  if (!(provider in PROVIDERS)) {
    throw new Error(`Неизвестный провайдер: ${provider}`);
  }
  state.primary = provider;
  saveState();
}

export function getConfig() {
  const p = effectivePrimary();
  return {
    provider: p,
    base_url: baseFor(p),
    model: modelFor(p),
    has_key: Boolean(keyFor(p)),
  };
}

export function setConfig(baseUrl?: string | null, apiKey?: string | null, model?: string | null) {
  setProvider('custom', { base_url: baseUrl, api_key: apiKey, model });
  if (baseUrl || apiKey) setPrimary('custom');
}

export function providersStatus() {
  const primary = effectivePrimary();
  const visionProvider = isConfigured('gemini')
    ? 'gemini'
    : Object.keys(PROVIDERS).find((id) => PROVIDERS[id].vision && isConfigured(id)) || null;

  return {
    primary,
    vision_provider: visionProvider,
    local_vision: state.local_vision,
    local_vision_models: ['moondream', 'llava', 'qwen2.5-vl'],
    voice: state.voice,
    voices: ['irina', 'gor', 'amy', 'dmitri', 'ruslan'],
    voices_ready: listReadyVoices(),
    image_engine: state.image_engine || 'comfyui',
    providers: Object.entries(PROVIDERS).map(([id, def]) => ({
      id,
      label: def.label,
      vision: def.vision,
      needs_key: def.needs_key,
      configured: isConfigured(id),
      is_primary: id === primary,
      model: modelFor(id),
      base_url: id === 'custom' ? baseFor(id) : '',
    })),
    media: Object.entries(MEDIA_PROVIDERS).map(([id, def]) => ({
      id,
      label: def.label,
      configured: Boolean(state.media[id]?.api_key),
    })),
  };
}

function getGeminiClient(apiKeyOverride?: string): GoogleGenAI {
  const apiKey = apiKeyOverride || process.env.GEMINI_API_KEY || keyFor('gemini');
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY не задан. Добавь ключ в Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function parseDataUrl(url: string): { mimeType: string; data: string } | null {
  const m = url.match(/^data:([^;]+);base64,(.+)$/s);
  if (!m) return null;
  return { mimeType: m[1], data: m[2] };
}

function extractTextFromMessage(msg: ChatMessage): string {
  if (typeof msg.content === 'string') return msg.content;
  if (Array.isArray(msg.content)) {
    return msg.content
      .filter((p) => p && p.type === 'text' && p.text)
      .map((p) => p.text!)
      .join(' ');
  }
  return '';
}

function buildGeminiPayload(
  messages: ChatMessage[],
  opts?: { systemInstruction?: string }
) {
  const sysParts: string[] = [];
  if (opts?.systemInstruction) sysParts.push(opts.systemInstruction);

  const contents: Array<{
    role: 'user' | 'model';
    parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }>;
  }> = [];

  const hydrateAsync = async () => {
    for (const m of messages) {
      if (m.role === 'system') {
        const txt = extractTextFromMessage(m);
        if (txt) sysParts.push(txt);
        continue;
      }
      const role: 'user' | 'model' = m.role === 'assistant' || m.role === 'model' ? 'model' : 'user';
      const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];

      if (typeof m.content === 'string') {
        if (m.content) parts.push({ text: m.content });
      } else if (Array.isArray(m.content)) {
        for (const p of m.content) {
          if (!p) continue;
          if (p.type === 'text' && p.text) {
            parts.push({ text: p.text });
          } else if (p.type === 'image_url' && p.image_url?.url) {
            const parsed = parseDataUrl(p.image_url.url);
            if (parsed) {
              parts.push({ inlineData: parsed });
            } else if (p.image_url.url.startsWith('http')) {
              try {
                const imgResp = await fetch(p.image_url.url, { signal: AbortSignal.timeout(15000) });
                if (imgResp.ok) {
                  const buf = Buffer.from(await imgResp.arrayBuffer());
                  const ct = imgResp.headers.get('content-type') || 'image/jpeg';
                  parts.push({ inlineData: { mimeType: ct.split(';')[0], data: buf.toString('base64') } });
                }
              } catch {
                parts.push({ text: `[Image: ${p.image_url.url}]` });
              }
            }
          }
        }
      }

      if (parts.length > 0) {
        contents.push({ role, parts });
      }
    }

    if (contents.length === 0) {
      contents.push({ role: 'user', parts: [{ text: 'Привет' }] });
    }

    const systemInstruction = sysParts.length > 0 ? sysParts.join('\n\n') : SYSTEM_PROMPT;
    return { contents, systemInstruction };
  };

  return hydrateAsync();
}

/**
 * Stateful filter that strips <think>...</think> reasoning blocks even when tags
 * arrive split across streaming chunks.
 */
function createThinkFilter() {
  const OPEN_TAG = '<think>';
  const CLOSE_TAG = '</think>';
  let inThink = false;
  let buf = '';

  function partialSuffixLen(str: string, tag: string): number {
    const maxCheck = Math.min(str.length, tag.length - 1);
    for (let len = maxCheck; len >= 1; len--) {
      if (tag.startsWith(str.slice(str.length - len))) {
        return len;
      }
    }
    return 0;
  }

  return {
    push(chunk: string): string {
      if (!chunk) return '';
      buf += chunk;
      let out = '';

      while (buf.length > 0) {
        if (!inThink) {
          const openIdx = buf.indexOf(OPEN_TAG);
          if (openIdx >= 0) {
            out += buf.slice(0, openIdx);
            buf = buf.slice(openIdx + OPEN_TAG.length);
            inThink = true;
          } else {
            const keep = partialSuffixLen(buf, OPEN_TAG);
            out += buf.slice(0, buf.length - keep);
            buf = buf.slice(buf.length - keep);
            break;
          }
        } else {
          const closeIdx = buf.indexOf(CLOSE_TAG);
          if (closeIdx >= 0) {
            buf = buf.slice(closeIdx + CLOSE_TAG.length);
            inThink = false;
          } else {
            const keep = partialSuffixLen(buf, CLOSE_TAG);
            buf = buf.slice(buf.length - keep);
            break;
          }
        }
      }
      return out;
    },
    flush(): string {
      if (inThink) {
        buf = '';
        return '';
      }
      const rest = buf;
      buf = '';
      return rest;
    },
  };
}

async function callGemini(
  messages: ChatMessage[],
  opts?: { systemInstruction?: string; fast?: boolean }
): Promise<string> {
  const ai = getGeminiClient();
  const { contents, systemInstruction } = await buildGeminiPayload(messages, opts);
  const model = 'gemini-4-hydrogen';

  const response = await ai.models.generateContent({
    model,
    contents,
    config: {
      systemInstruction,
      ...(opts?.fast ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
    },
  });

  const filter = createThinkFilter();
  return (filter.push(response.text || '') + filter.flush()).trim();
}

async function* callGeminiStream(
  messages: ChatMessage[],
  opts?: { systemInstruction?: string; fast?: boolean }
): AsyncGenerator<string, void, unknown> {
  const ai = getGeminiClient();
  const { contents, systemInstruction } = await buildGeminiPayload(messages, opts);
  const model = 'gemini-4-hydrogen';

  const stream = await ai.models.generateContentStream({
    model,
    contents,
    config: {
      systemInstruction,
      ...(opts?.fast ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
    },
  });

  const filter = createThinkFilter();
  for await (const chunk of stream) {
    const raw = chunk.text || '';
    if (!raw) continue;
    const clean = filter.push(raw);
    if (clean) yield clean;
  }
  const tail = filter.flush();
  if (tail) yield tail;
}




function compressDataUrl(url: string): string {
  if (!url.startsWith('data:image/')) return url;
  try {
    return execFileSync('python3', ['server/shrink_image.py'], { input: url, encoding: 'utf-8', maxBuffer: 50 * 1024 * 1024 }).trim();
  } catch {
    return url;
  }
}

function trimVisionHistory(messages: ChatMessage[]): ChatMessage[] {
  let seenLastImage = false;
  const out: ChatMessage[] = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (Array.isArray(m.content)) {
      const hasImg = m.content.some((x) => x?.type === 'image_url');
      if (hasImg) {
        if (!seenLastImage) {
          seenLastImage = true;
          const shrunk = m.content.map((x) =>
            x?.type === 'image_url' && x.image_url?.url
              ? { ...x, image_url: { url: compressDataUrl(x.image_url.url) } }
              : x
          );
          out.unshift({ ...m, content: shrunk });
        } else {
          const txtOnly = m.content.filter((x) => x?.type === 'text').map((x) => x.text || '').join(' ');
          out.unshift({ role: m.role, content: txtOnly || '[Предыдущее фото]' });
        }
        continue;
      }
    }
    out.unshift(m);
  }
  return out.slice(-8);
}

function pickSmartModel(providerId: string, messages: ChatMessage[], vision?: boolean): string {
  const baseModel = modelFor(providerId);
  if (providerId !== 'local') return baseModel;
  const hasImg = Boolean(vision) || messages.some(m => Array.isArray(m.content) && m.content.some(x => x?.type === 'image_url'));
  if (hasImg) return process.env.OLLAMA_VISION_MODEL || 'moondream:latest';
  const lastTxt = [...messages].reverse().find(m => m.role === 'user' && typeof m.content === 'string');
  const q = String(lastTxt?.content || '').toLowerCase();
  if (/\b(код|code|сайт|лендинг|html|css|react|python|скрипт|бот|api)\b/.test(q)) {
    return process.env.CODER_MODEL || 'qwen2.5-coder:7b';
  }
  return baseModel;
}

async function callOpenAICompat(providerId: string, messages: ChatMessage[], vision?: boolean, sysInst?: string): Promise<string> {
  const baseUrl = baseFor(providerId).replace(/\/+$/, '');
  const apiKey = keyFor(providerId);
  const model = pickSmartModel(providerId, messages, vision);
  if (!baseUrl || !apiKey) {
    throw new Error(`Провайдер ${providerId} не настроен`);
  }

  const activeSys = sysInst || SYSTEM_PROMPT;
  const cleanMsgs = trimVisionHistory(messages);
  const msgs = cleanMsgs.some((m) => m.role === 'system')
    ? cleanMsgs
    : [{ role: 'system', content: activeSys }, ...cleanMsgs];

  const resp = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: msgs,
      max_tokens: 2048,
      options: { num_ctx: model.includes('coder') || model.includes('vl') || model.includes('moondream') ? 6144 : 2048, num_thread: 10 },
    }),
    signal: AbortSignal.timeout(720000),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`${providerId} HTTP ${resp.status}: ${errText.slice(0, 200)}`);
  }

  const data = (await resp.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const filter = createThinkFilter();
  const raw = data.choices?.[0]?.message?.content || '';
  return (filter.push(raw) + filter.flush()).trim();
}

async function* callOpenAICompatStream(
  providerId: string,
  messages: ChatMessage[],
  vision?: boolean,
  sysInst?: string
): AsyncGenerator<string, void, unknown> {
  const baseUrl = baseFor(providerId).replace(/\/+$/, '');
  const apiKey = keyFor(providerId);
  const model = pickSmartModel(providerId, messages, vision);
  if (!baseUrl || !apiKey) {
    throw new Error(`Провайдер ${providerId} не настроен`);
  }

  const activeSys = sysInst || SYSTEM_PROMPT;
  const cleanMsgs = trimVisionHistory(messages);
  const msgs = cleanMsgs.some((m) => m.role === 'system')
    ? cleanMsgs
    : [{ role: 'system', content: activeSys }, ...cleanMsgs];

  const resp = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: msgs,
      stream: true, max_tokens: 2048,
      options: { num_ctx: model.includes('coder') || model.includes('vl') || model.includes('moondream') ? 6144 : 2048, num_thread: 10 },
    }),
    signal: AbortSignal.timeout(720000),
  });

  if (!resp.ok || !resp.body) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`${providerId} HTTP ${resp.status}: ${errText.slice(0, 200)}`);
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder('utf-8');
  const filter = createThinkFilter();
  let sseBuffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    sseBuffer += decoder.decode(value, { stream: true });
    const lines = sseBuffer.split('\n');
    sseBuffer = lines.pop() ?? '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const parsed = JSON.parse(payload) as {
          choices?: Array<{ delta?: { content?: string }; message?: { content?: string } }>;
        };
        const piece = parsed.choices?.[0]?.delta?.content ?? parsed.choices?.[0]?.message?.content ?? '';
        if (piece) {
          const clean = filter.push(piece);
          if (clean) yield clean;
        }
      } catch {
        // skip partial/malformed SSE chunk
      }
    }
  }
  const tail = filter.flush();
  if (tail) yield tail;
}


async function callOllamaNativeVision(messages: ChatMessage[]): Promise<string> {
  const model = process.env.OLLAMA_VISION_MODEL || 'moondream:latest';
  const cleanMsgs = trimVisionHistory(messages);
  const ollamaMsgs: Array<{ role: string; content: string; images?: string[] }> = [];

  for (const m of cleanMsgs) {
    if (typeof m.content === 'string') {
      ollamaMsgs.push({ role: m.role, content: m.content });
    } else if (Array.isArray(m.content)) {
      const texts: string[] = [];
      const imgs: string[] = [];
      for (const part of m.content) {
        if (part?.type === 'text' && part.text) texts.push(part.text);
        if (part?.type === 'image_url' && part.image_url?.url) {
          const shrunk = compressDataUrl(part.image_url.url);
          const b64 = shrunk.includes(',') ? shrunk.split(',')[1] : shrunk;
          if (b64) imgs.push(b64);
        }
      }
      ollamaMsgs.push({
        role: m.role,
        content: 'Describe this image in detail.',
        ...(imgs.length > 0 ? { images: imgs } : {}),
      });
    }
  }

  const ollamaVisionUrl = ['http:/', '127.0.0.1:11434', 'api', 'chat'].join('/');
  const resp = await fetch(ollamaVisionUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages: ollamaMsgs, stream: false }),
    signal: AbortSignal.timeout(120000),
  });
  if (!resp.ok) {
    const err = await resp.text().catch(() => '');
    throw new Error(`Ollama Vision HTTP ${resp.status}: ${err.slice(0, 180)}`);
  }
  const data = (await resp.json()) as { message?: { content?: string } };
  const engDesc = (data.message?.content || '').trim();
  if (!engDesc) return 'Не удалось распознать содержимое изображения.';
  try {
    const ruAns = await callOpenAICompat('local', [
      { role: 'system', content: 'Переведи описание изображения на естественный русский язык и кратко ответь на вопрос пользователя.' },
      { role: 'user', content: `Вопрос пользователя: ${ollamaMsgs[ollamaMsgs.length - 1]?.content || 'Опиши фото'}\nОписание картинки: ${engDesc}` }
    ]);
    return ruAns || engDesc;
  } catch {
    return engDesc;
  }
}

export async function chat(
  messages: ChatMessage[],
  opts?: { vision?: boolean; systemInstruction?: string; fast?: boolean }
): Promise<string> {
  const primary = effectivePrimary();

  if (primary === 'gemini' || (opts?.vision && isConfigured('gemini'))) {
    if (isConfigured('gemini')) {
      return callGemini(messages, opts);
    }
  }

  if (opts?.vision && primary === 'local') {
    return await callOllamaNativeVision(messages);
  }

  if (primary !== 'gemini' && isConfigured(primary)) {
    try {
      return await callOpenAICompat(primary, messages, opts?.vision, opts?.systemInstruction);
    } catch (err) {
      if (isConfigured('gemini')) {
        return callGemini(messages, opts);
      }
      throw err;
    }
  }

  return callGemini(messages, opts);
}

export async function* chatStream(
  messages: ChatMessage[],
  opts?: { vision?: boolean; systemInstruction?: string; fast?: boolean }
): AsyncGenerator<string, void, unknown> {
  const primary = effectivePrimary();

  if (primary === 'gemini' || (opts?.vision && isConfigured('gemini'))) {
    if (isConfigured('gemini')) {
      yield* callGeminiStream(messages, opts);
      return;
    }
  }

  if (primary !== 'gemini' && isConfigured(primary)) {
    let yieldedAny = false;
    try {
      for await (const piece of callOpenAICompatStream(primary, messages, opts?.vision, opts?.systemInstruction)) {
        yieldedAny = true;
        yield piece;
      }
      return;
    } catch (err) {
      if (!yieldedAny && isConfigured('gemini')) {
        yield* callGeminiStream(messages, opts);
        return;
      }
      throw err;
    }
  }

  yield* callGeminiStream(messages, opts);
}
