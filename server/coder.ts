import JSZip from 'jszip';
import { chat, type ChatMessage } from './ai.ts';
import { savePreviewFiles } from './store.ts';

const CODER_SYSTEM =
  'Ты — senior full-stack разработчик и дизайнер. Пишешь чистый, современный, рабочий код без заглушек.\n' +
  'Если пользователь просит сайт, лендинг, веб-приложение или игру — делай красивый адаптивный HTML5/CSS3/JS ' +
  '(index.html + при необходимости style.css и app.js), который сразу открывается в браузере.\n' +
  'Возвращай проект СТРОГО в следующем текстовом формате (БЕЗ markdown-обёрток ```):\n' +
  'PROJECT: короткое-имя-латиницей\n' +
  'NOTE: краткое описание того, что сделано (1-2 предложения на языке пользователя)\n' +
  '---FILE: index.html---\n' +
  '<!DOCTYPE html>\n...\n' +
  '---FILE: README.md---\n' +
  '...\n';

const MOBILE_SYSTEM =
  'Ты — senior mobile разработчик. Создай рабочее мобильное веб-приложение (PWA с manifest.json, sw.js и index.html) ' +
  'или проект React Native / Flutter по запросу пользователя.\n' +
  'Возвращай проект СТРОГО в формате:\n' +
  'PROJECT: mobile-app\n' +
  'NOTE: краткое описание\n' +
  '---FILE: index.html---\n...\n';

function parseMarkerFiles(raw: string): {
  project: string;
  note: string;
  files: Array<{ path: string; content: string }>;
} {
  let project = 'ayvia-code';
  let note = 'Готовый проект.';
  const files: Array<{ path: string; content: string }> = [];

  const projMatch = raw.match(/^\s*PROJECT:\s*(.+?)\s*$/m);
  if (projMatch) project = projMatch[1].trim();

  const noteMatch = raw.match(/^\s*NOTE:\s*(.+?)\s*$/m);
  if (noteMatch) note = noteMatch[1].trim();

  const fileRegex = /^-{2,}\s*FILE:\s*(.+?)\s*-{2,}\s*$/gm;
  const matches: Array<{ name: string; start: number; headerEnd: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = fileRegex.exec(raw)) !== null) {
    matches.push({
      name: m[1].trim(),
      start: m.index,
      headerEnd: m.index + m[0].length,
    });
  }

  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i];
    const nextStart = i + 1 < matches.length ? matches[i + 1].start : raw.length;
    let content = raw.slice(cur.headerEnd, nextStart).replace(/^\r?\n/, '').trimEnd();
    content = content.replace(/^```[a-zA-Z]*\r?\n/, '').replace(/\r?\n```$/, '');
    if (cur.name) {
      files.push({ path: cur.name, content: content + '\n' });
    }
  }


  if (files.length === 0) {
    const fenceRe = /```(html|css|js|javascript|ts|tsx|py|python|json)\s*\n([\s\(\S\)]*?)```/gi;
    let m: RegExpExecArray | null;
    let idx = 1;
    while ((m = fenceRe.exec(raw)) !== null) {
      const lang = m[1].toLowerCase();
      const body = m[2].trim();
      if (!body) continue;
      let fname = `file_${idx}.txt`;
      if (lang === 'html') fname = files.some(f => f.path === 'index.html') ? `page_${idx}.html` : 'index.html';
      else if (lang === 'css') fname = 'styles.css';
      else if (lang === 'js' || lang === 'javascript') fname = 'app.js';
      else if (lang === 'py' || lang === 'python') fname = 'main.py';
      else if (lang === 'json') fname = 'data.json';
      files.push({ path: fname, content: body + '\n' });
      idx++;
    }
  }
  return { project, note, files };
}

function sanitizeProjectName(name: string): string {
  const clean = (name || 'ayvia-code').replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 40);
  return clean || 'ayvia-code';
}

export async function proposeProject(task: string): Promise<string> {
  return chat([
    {
      role: 'user',
      content:
        'Пользователь описал крупный проект. Предложи краткий, чёткий план архитектуры (модули, стек, 2-3 варианта реализации) ' +
        'и предложи написать «собери вариант 1», чтобы сразу получить готовый архив с кодом.\n\nЗадача: ' +
        task,
    },
  ]);
}

export async function buildZip(
  task: string,
  context?: ChatMessage[],
  isMobile = false
): Promise<{
  project: string;
  note: string;
  files: string[];
  zip_name: string;
  zip_b64: string;
  fallback: boolean;
  preview_url: string | null;
  is_mobile: boolean;
  text: string | null;
}> {
  const msgs: ChatMessage[] = [];
  for (const m of (context || []).slice(-6)) {
    if ((m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim()) {
      msgs.push({ role: m.role, content: m.content.slice(0, 2000) });
    }
  }
  msgs.push({ role: 'user', content: task });

  const raw = await chat(msgs, {
    systemInstruction: isMobile ? MOBILE_SYSTEM : CODER_SYSTEM,
  });

  const parsed = parseMarkerFiles(raw);
  const fallback = parsed.files.length === 0;
  const files = fallback ? [{ path: 'ОТВЕТ.md', content: raw }] : parsed.files;
  const project = sanitizeProjectName(parsed.project);
  const note = parsed.note || 'Готовый проект.';

  const previewUrl = !fallback ? savePreviewFiles(project, files) : null;

  const zip = new JSZip();
  for (const f of files) {
    const safe = f.path.replace(/^\/+/, '').replace(/\.\./g, '_');
    zip.file(`${project}/${safe}`, f.content);
    if (!fallback) {
      zip.file(`${project}/cloudflare_dist/${safe}`, f.content);
    }
  }
  if (!fallback) {
    zip.file(
      `${project}/cloudflare_dist/_headers`,
      "/*\n  X-Frame-Options: SAMEORIGIN\n  X-Content-Type-Options: nosniff\n  Cache-Control: public, max-age=3600\n"
    );
  }
  const zipB64 = await zip.generateAsync({ type: 'base64', compression: 'DEFLATE' });

  return {
    project,
    note,
    files: files.map((f) => f.path),
    zip_name: `${project}.zip`,
    zip_b64: zipB64,
    fallback,
    preview_url: previewUrl,
    is_mobile: isMobile,
    text: fallback ? raw : null,
  };
}
