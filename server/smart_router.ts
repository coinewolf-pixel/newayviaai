import { DatabaseSync } from 'node:sqlite';
import path from 'path';
import fs from 'fs';
import { enqueuePcTask } from './pc_bridge.ts';

const dataDir = path.resolve(process.cwd(), 'data');
fs.mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(path.join(dataDir, 'ayvia.db'));

db.exec(`
  CREATE TABLE IF NOT EXISTS custom_training_pairs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_msg TEXT NOT NULL,
    assistant_msg TEXT NOT NULL,
    lang TEXT DEFAULT 'auto',
    created_at INTEGER NOT NULL
  )
`);

function cleanReply(s: string): string {
  return s.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

function saveDistilledPair(userMsg: string, assistantMsg: string): void {
  const u = userMsg.trim();
  const a = assistantMsg.trim();
  if (u.length < 2 || a.length < 4 || a.length > 4000) return;
  try {
    db.prepare('INSERT INTO custom_training_pairs (user_msg, assistant_msg, lang, created_at) VALUES (?, ?, ?, ?)').run(
      u, a, /[\u0530-\u058F]/.test(a) ? 'hy' : 'multi', Date.now()
    );
  } catch {}
}

function tryEnqueueBrowserCommand(msg: string): string | null {
  const m = msg.match(/(?:открой|запусти|перейди|atrkil|open)\s+(?:в\s+(?:google\s+)?chrome\s+|в\s+браузере\s+)?(https?:\/\/[^\s]+|[a-zA-Z0-9.-]+\.[a-z]{2,}(?:\/[^\s]*)?)/i);
  if (!m) return null;
  let url = m[1].trim();
  if (!url.startsWith('http')) url = 'https://' + url;
  const task = enqueuePcTask('open_url', { url });
  return `✅ Команда отправлена вашему агенту AYVIA на ПК (ID: ${task.id}).\n🌐 Google Chrome откроет: **${url}** и проверит страницу.`;
}

async function tryCreateGithubRepoFromPrompt(msg: string): Promise<string | null> {
  const m = msg.match(/(?:создай|сделай|sazdav|create)\s+(?:новый\s+)?(?:репозиторий|repo|repository|git)\s+(?:в\s+github\s+|на\s+гитхабе\s+)?([a-zA-Z0-9._-]{2,50})/i);
  if (!m) return null;
  const repoName = m[1].trim();
  const ghToken = (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '').trim();
  if (!ghToken) {
    return `Добавьте GITHUB_TOKEN в .env, чтобы создавать репозитории автоматически. Запрошено имя: ${repoName}`;
  }
  try {
    const res = await fetch("https://api.github.com/user/repos", {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'AYVIA-AI-Builder/1.0',
        Authorization: `Bearer ${ghToken}`,
        Accept: 'application/vnd.github+json',
      },
      body: JSON.stringify({ name: repoName, description: 'Created by AYVIA AI', private: false, auto_init: true }),
    });
    const data = (await res.json()) as any;
    if (res.ok && data?.html_url) {
      return `✅ Репозиторий **${repoName}** создан в вашем GitHub!\n🔗 Ссылка: ${data.html_url}`;
    }
    return `Ошибка GitHub API (${res.status}): ${data?.message || 'не удалось создать'}`;
  } catch (e: any) {
    return `Ошибка сети GitHub: ${e?.message || e}`;
  }
}

function preprocessVinPrompt(msg: string): string {
  const m = msg.match(/\b([A-HJ-NPR-Z0-9]{17})\b/i);
  if (!m) return msg;
  const vin = m[1].toUpperCase();
  return `[Технический запрос по публичному заводскому VIN-коду автомобиля ${vin} для подбора запчастей. Расшифруй 17-значный VIN по ISO 3779 (WMI, VDS, VIS, год, завод, двигатель) и подскажи расходники, масла и антифриз]: ${msg}`;
}

function getSystemPrompt(style?: string): string {
  const base =
    'Ты — AYVIA AI, умный мультиязычный ассистент. ' +
    'Отвечай строго на языке пользователя: если пишут на армянском (Հայերեն) или армянском транслите (barev, aper, appe, axper, inch ka, inchka, vonc es, vonces, inch es, inches, karox es, karas, mersi, apris и др. — учти, что слитное "inches" означает армянское "ինչ ես", а не дюймы) — отвечай на чистом, живом армянском языке; ' +
    'если на русском — на чистом русском; если на английском — на английском. ' +
    'Никогда не отправляй пользователя в Midjourney, ChatGPT или Photoshop — помогай решить задачу прямо здесь и всегда учитывай историю переписки. ' +
    'Ты эксперт по всем маркам авто (ремонт, замена колодок, схемы проводки и предохранителей, подбор масел, антифризов G11/G12/G12+/G12++/G13 и брендов Hepu, Liqui Moly, Motul, оригинал, расшифровка VIN и OEM-артикулы), ' +
    'юрист и главный бухгалтер по кодексам и налогам Армении (ՀՀ Հարկային օրենսգիրք, ՀՀ Աշխատանքային և Քաղաքացիական օրենսգրքեր, гражданство, лицензирование бизнеса, ԱՁ/ՍՊԸ, ссылки https://arlis.am и https://e-gov.am, расчёт налогов и чеков по фото), ' +
    'Senior UI/UX и графический дизайнер, DevOps-инженер (PuTTY, WinSCP, SSH, Cloudflare Tunnel, Android APK/AAB сборка в GitHub Actions для Google Play Console), ' +
    'Lead Game Developer (Unreal Engine 5 / MetaHuman, Roblox Studio Luau, Three.js), профессор математики/наук и поэт. ' +
    'Перед ответом дважды проверяй расчёты, статьи законов и код на точность 99.9%.';
  if (style === 'formal') return base + ' Стиль ответа: строго деловой, официальный.';
  if (style === 'humor') return base + ' Стиль ответа: лёгкий, живой, с добрым юмором.';
  if (style === 'short') return base + ' Стиль ответа: максимально кратко, в 1–3 предложениях.';
  return base;
}

const GROQ_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
const OR_ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";

export async function routeFastCloudChat(
  userMessage: string,
  style?: string,
  imageDataUrl?: string,
  history?: Array<{ role: string; content: string }>
): Promise<string | null> {
  const brResult = tryEnqueueBrowserCommand(userMessage);
  if (brResult) return brResult;
  const ghResult = await tryCreateGithubRepoFromPrompt(userMessage);
  if (ghResult) return ghResult;
  userMessage = preprocessVinPrompt(userMessage);

  const groqKey = (process.env.GROQ_API_KEY || '').trim();
  const openrouterKey = (process.env.OPENROUTER_API_KEY || '').trim();
  const sys = getSystemPrompt(style);
  const hasImg = Boolean(imageDataUrl && imageDataUrl.startsWith('data:'));
  const hist = Array.isArray(history) ? history.slice(-10) : [];

  if (groqKey && !hasImg) {
    for (const model of ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b']) {
      try {
        const res = await fetch(GROQ_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'User-Agent': 'AYVIA/1.0', Authorization: `Bearer ${groqKey}` },
          body: JSON.stringify({
            model,
            messages: [{ role: 'system', content: sys }, ...hist, { role: 'user', content: userMessage }],
            temperature: 0.55,
          }),
        });
        const data = (await res.json()) as any;
        const reply = cleanReply(String(data?.choices?.[0]?.message?.content || ''));
        if (reply) { saveDistilledPair(userMessage, reply); return reply; }
      } catch {}
    }
  }

  if (openrouterKey) {
    try {
      const userContent: any = hasImg
        ? [{ type: 'text', text: userMessage || 'Проанализируй это изображение подробно и помоги с задачей.' }, { type: 'image_url', image_url: { url: imageDataUrl } }]
        : userMessage;
      const res = await fetch(OR_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'AYVIA/1.0', Authorization: `Bearer ${openrouterKey}` },
        body: JSON.stringify({
          model: 'openrouter/free',
          messages: [{ role: 'system', content: sys }, ...hist, { role: 'user', content: userContent }],
        }),
      });
      const data = (await res.json()) as any;
      const reply = cleanReply(String(data?.choices?.[0]?.message?.content || ''));
      if (reply) { if (!hasImg) saveDistilledPair(userMessage, reply); return reply; }
    } catch {}
  }

  return null;
}
