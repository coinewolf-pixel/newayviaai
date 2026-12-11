import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';
import { chat, type ChatMessage } from './ai.ts';

const WORKSPACE_DIR = path.resolve(process.cwd(), 'data', 'workspace');
const ACTIVE_WS_FILE = path.join(WORKSPACE_DIR, 'active.json');
const PREVIEW_ROOT = path.resolve(process.cwd(), 'data', 'last_preview');

interface ProjectFile { path: string; content: string; }
interface WorkspaceState { project: string; note: string; files: ProjectFile[]; updatedAt: number; }

function loadWorkspace(): WorkspaceState | null {
  try {
    if (fs.existsSync(ACTIVE_WS_FILE)) {
      const data = JSON.parse(fs.readFileSync(ACTIVE_WS_FILE, 'utf-8')) as WorkspaceState;
      const ageMs = Date.now() - (data.updatedAt || 0);
      if (data && Array.isArray(data.files) && data.files.length > 0 && ageMs < 2 * 60 * 60 * 1000) {
        return data;
      }
    }
  } catch {}
  return null;
}

function saveWorkspace(state: WorkspaceState): void {
  fs.mkdirSync(WORKSPACE_DIR, { recursive: true });
  fs.writeFileSync(ACTIVE_WS_FILE, JSON.stringify(state, null, 2), 'utf-8');
}

function clearWorkspace(): void {
  try { if (fs.existsSync(ACTIVE_WS_FILE)) fs.unlinkSync(ACTIVE_WS_FILE); } catch {}
}

function savePreviewFiles(project: string, files: ProjectFile[]): string | null {
  try {
    const dir = path.join(PREVIEW_ROOT, project);
    fs.mkdirSync(dir, { recursive: true });
    for (const f of files) {
      const safe = f.path.replace(/^\/+/, '').replace(/\.\./g, '_');
      const full = path.join(dir, safe);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, f.content, 'utf-8');
    }
    const hasIndex = files.some((f) => f.path.replace(/^\/+/, '') === 'index.html');
    return hasIndex ? `/preview/${encodeURIComponent(project)}/index.html` : null;
  } catch { return null; }
}

const CODER_SYSTEM =
  'Ты — Senior Full-Stack архитектор и UI/UX-дизайнер. Создаёшь сложные коммерческие сайты, SaaS-платформы и CRM-системы пошагово, сохраняя всю архитектуру и не теряя ранее созданный код.\n' +
  '1. Используй современный стек: HTML5, Tailwind CSS (https://tailwindcss.com), иконки Lucide (https://unpkg.com), шрифт Inter/Manrope.\n' +
  '2. Делай богатый интерфейс уровня Linear / Stripe / HubSpot (адаптивная сетка, тёмная или светлая палитра, карточки, реальные тексты на языке пользователя).\n' +
  '3. Для CRM / SaaS: левое боковое меню (Sidebar), переключаемые разделы, KPI-карточки, таблицы, Kanban-доски, модальные окна и рабочий JS с сохранением в localStorage.\n' +
  '4. Если переданы УЖЕ СУЩЕСТВУЮЩИЕ ФАЙЛЫ ПРОЕКТА: не ломай старый функционал, возвращай новые файлы или полностью обновлённые файлы со встроенными функциями без сокращений.\n' +
  'Возвращай проект СТРОГО в формате:\n' +
  'PROJECT: короткое-имя-латиницей\n' +
  'NOTE: краткое описание того, что сделано\n' +
  '---FILE: index.html---\n' +
  '<!DOCTYPE html>\n...\n';

const MOBILE_SYSTEM =
  'Ты — Senior Mobile разработчик. Создай рабочее мобильное веб-приложение (PWA с manifest.json, sw.js и index.html) или проект React Native / Flutter.\n' +
  'Возвращай проект СТРОГО в формате:\n' +
  'PROJECT: mobile-app\n' +
  'NOTE: краткое описание\n' +
  '---FILE: index.html---\n...\n';

function parseMarkerFiles(raw: string): { project: string; note: string; files: ProjectFile[] } {
  let project = 'ayvia-saas';
  let note = 'Готовый модуль проекта.';
  const files: ProjectFile[] = [];
  const projMatch = raw.match(/^\s*PROJECT:\s*(.+?)\s*$/m);
  if (projMatch) project = projMatch[1].trim();
  const noteMatch = raw.match(/^\s*NOTE:\s*(.+?)\s*$/m);
  if (noteMatch) note = noteMatch[1].trim();

  const fileRegex = /^-{2,}\s*FILE:\s*(.+?)\s*-{2,}\s*$/gm;
  const matches: Array<{ name: string; start: number; headerEnd: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = fileRegex.exec(raw)) !== null) {
    matches.push({ name: m[1].trim(), start: m.index, headerEnd: m.index + m[0].length });
  }
  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i];
    const nextStart = i + 1 < matches.length ? matches[i + 1].start : raw.length;
    let content = raw.slice(cur.headerEnd, nextStart).replace(/^\r?\n/, '').trimEnd();
    content = content.replace(/^```[a-zA-Z]*\(\r?\n/, '').replace(/\r\)?\n```$/, '');
    if (cur.name) files.push({ path: cur.name, content: content + '\n' });
  }
  if (files.length === 0) {
    const fenceRe = /```(html|css|js|javascript|ts|tsx|py|python|json)\s*\n([\s\S]*?)```/gi;
    let fm: RegExpExecArray | null;
    let idx = 1;
    while ((fm = fenceRe.exec(raw)) !== null) {
      const lang = fm[1].toLowerCase();
      const body = fm[2].trim();
      if (!body) continue;
      let fname = `file_${idx}.txt`;
      if (lang === 'html') fname = files.some((f) => f.path === 'index.html') ? `page_${idx}.html` : 'index.html';
      else if (lang === 'css') fname = 'style.css';
      else if (lang === 'js' || lang === 'javascript') fname = 'app.js';
      else if (lang === 'py' || lang === 'python') fname = 'backend/main.py';
      else if (lang === 'json') fname = 'data.json';
      files.push({ path: fname, content: body + '\n' });
      idx++;
    }
  }
  return { project, note, files };
}

function sanitizeProjectName(name: string): string {
  const clean = (name || 'ayvia-saas').replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 40);
  return clean || 'ayvia-saas';
}

async function packProjectZip(project: string, note: string, files: ProjectFile[], isMobile: boolean) {
  const previewUrl = savePreviewFiles(project, files);
  const zip = new JSZip();
  for (const f of files) {
    const safe = f.path.replace(/^\/+/, '').replace(/\.\./g, '_');
    zip.file(`${project}/${safe}`, f.content);
    if (!safe.startsWith('backend/')) {
      zip.file(`${project}/cloudflare_dist/${safe}`, f.content);
    }
  }
  zip.file(`${project}/cloudflare_dist/_headers`, '/*\n  X-Frame-Options: SAMEORIGIN\n  X-Content-Type-Options: nosniff\n  Cache-Control: public, max-age=3600\n');
  const zipB64 = await zip.generateAsync({ type: 'base64', compression: 'DEFLATE' });
  return { project, note, files: files.map((f) => f.path), zip_name: `${project}.zip`, zip_b64: zipB64, fallback: false, preview_url: previewUrl, is_mobile: isMobile, text: null };
}

export async function proposeProject(task: string): Promise<string> {
  return chat([{ role: 'user', content: 'Разбей крупный SaaS-продукт на 3–4 этапа (Шаг 1: каркас и дашборд, Шаг 2: модули и интерактив, Шаг 3: FastAPI-бэкенд) и предложи начать с Шага 1.\n\nЗадача: ' + task }]);
}

export async function buildZip(task: string, context?: ChatMessage[], isMobile = false) {
  const qLower = task.toLowerCase().trim();
  if (/(новый проект|сбрось проект|очисти проект|начни заново|new project|reset project)/i.test(qLower)) {
    clearWorkspace();
  }
  const isZipExportCmd = /(дай|day|daj|скачать|skachat|собери|soberi|выдай|финальный|итоговый|готовый).*(zip|зип|архив|arxiv|проект|praekt|fayl|файл)/i.test(qLower) && qLower.length < 80;
  const lastAssistantMsg = [...(context || [])].reverse().find(m => m.role === 'assistant' && typeof m.content === 'string' && m.content.includes('```'));

  if (isZipExportCmd && lastAssistantMsg) {
    const fromChat = parseMarkerFiles(String(lastAssistantMsg.content));
    if (fromChat.files.length > 0) {
      const projName = sanitizeProjectName(fromChat.project !== 'ayvia-saas' ? fromChat.project : 'ayvia-project');
      saveWorkspace({ project: projName, note: fromChat.note, files: fromChat.files, updatedAt: Date.now() });
      return packProjectZip(projName, `Собран архив текущего проекта из чата (${fromChat.files.length} файлов).`, fromChat.files, isMobile);
    }
  }

  const existingWs = loadWorkspace();
  if (existingWs && isZipExportCmd) {
    return packProjectZip(existingWs.project, `Финальный архив текущего проекта «${existingWs.project}» (${existingWs.files.length} файлов).`, existingWs.files, isMobile);
  }
  const isIncremental = Boolean(existingWs) && /(добавь|доработай|обнови|измени|улучши|встрой|сделай ещё|шаг 2|шаг 3|шаг 4|бэкенд|backend|канбан|kanban|график|оплат|тариф)/i.test(qLower);

  const msgs: ChatMessage[] = [];
  for (const m of (context || []).slice(-4)) {
    if ((m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim()) {
      msgs.push({ role: m.role, content: m.content.slice(0, 1200) });
    }
  }
  let userPrompt = task;
  if (isIncremental && existingWs) {
    const fileList = existingWs.files.map((f) => f.path).join(', ');
    const snapshot = existingWs.files.map((f) => `---EXISTING FILE: ${f.path}---\n${f.content.slice(0, 4500)}`).join('\n\n');
    userPrompt = `ТЕКУЩИЙ ПРОЕКТ В ПАМЯТИ: ${existingWs.project} (файлы: ${fileList}).\nСОХРАНЁННЫЙ КОД ПРОЕКТА:\n${snapshot}\n\nНОВАЯ ЗАДАЧА ПО ДОРАБОТКЕ (сохрани весь старый функционал):\n${task}`;
  }
  msgs.push({ role: 'user', content: userPrompt });

  const raw = await chat(msgs, { systemInstruction: isMobile ? MOBILE_SYSTEM : CODER_SYSTEM });
  const parsed = parseMarkerFiles(raw);
  if (parsed.files.length === 0) {
    const zip = new JSZip();
    zip.file('ayvia-code/ОТВЕТ.md', raw);
    const zipB64 = await zip.generateAsync({ type: 'base64', compression: 'DEFLATE' });
    return { project: 'ayvia-code', note: parsed.note, files: ['ОТВЕТ.md'], zip_name: 'ayvia-code.zip', zip_b64: zipB64, fallback: true, preview_url: null, is_mobile: isMobile, text: raw };
  }

  const mergedMap = new Map<string, string>();
  if (isIncremental && existingWs) {
    for (const oldF of existingWs.files) mergedMap.set(oldF.path, oldF.content);
  }
  for (const newF of parsed.files) mergedMap.set(newF.path, newF.content);

  const finalFiles: ProjectFile[] = Array.from(mergedMap.entries()).map(([p, c]) => ({ path: p, content: c }));
  const finalProject = isIncremental && existingWs ? existingWs.project : sanitizeProjectName(parsed.project);
  const finalNote = `${parsed.note} (Всего файлов в проекте: ${finalFiles.length}).`;

  saveWorkspace({ project: finalProject, note: finalNote, files: finalFiles, updatedAt: Date.now() });
  return packProjectZip(finalProject, finalNote, finalFiles, isMobile);
}
