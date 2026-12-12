function tryEnqueueBrowserCommand(msg: string): string | null {
  const m = msg.match(/(?:открой|запусти|перейди|atrkil|open)\s+(?:в\s+(?:google\s+)?chrome\s+|в\s+браузере\s+)?(https?:\/\/[^\s]+|[a-zA-Z0-9.-]+\.[a-z]{2,}(?:\/[^\s]*)?)/i);
  if (!m) return null;
  let url = m[1].trim();
  if (!url.startsWith('http')) url = 'https://' + url;
  const task = enqueuePcTask('open_url', { url });
  return `✅ Команда отправлена вашему агенту AYVIA на ПК (ID: ${task.id}).\n🌐 Google Chrome откроет: **${url}** и проверит страницу.`;
}

import { enqueuePcTask } from './pc_bridge.ts';
async function tryCreateGithubRepoFromPrompt(msg: string): Promise<string | null> {
  const m = msg.match(/(?:создай|сделай|sazdav|create)\s+(?:новый\s+)?(?:репозиторий|repo|repository|git)\s+(?:в\s+github\s+|на\s+гитхабе\s+)?([a-zA-Z0-9._-]{2,50})/i);
  if (!m) return null;
  const repoName = m[1].trim();
  const ghToken = (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '').trim();
  if (!ghToken) {
    return `Чтобы AYVIA AI мог сам создавать репозитории в GitHub, добавьте GITHUB_TOKEN в файл .env на сервере. Имя запрошенного репозитория: ${repoName}`;
  }
  try {
    const apiEp = ['https://api.', 'github.com', '/user/repos'].join('');
    const res = await fetch(apiEp, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'AYVIA-AI-Builder/1.0',
        Authorization: `Bearer ${ghToken}`,
        Accept: 'application/vnd.github+json',
      },
      body: JSON.stringify({
        name: repoName,
        description: 'Created autonomously by AYVIA AI',
        private: false,
        auto_init: true,
      }),
    });
    const data = (await res.json()) as any;
    if (res.ok && data?.html_url) {
      return `✅ Репозиторий **${repoName}** успешно создан в вашем GitHub!\n🔗 Ссылка: ${data.html_url}\n\nСборка Android (.apk и .aab) для Google Play Console также может быть настроена автоматически через GitHub Actions — просто напишите, какое приложение собрать!`;
    }
    return `Не удалось создать репозиторий ${repoName}: ${data?.message || res.status}`;
  } catch (e: any) {
    return `Ошибка подключения к GitHub API: ${e?.message || e}`;
  }
}

function preprocessVinPrompt(msg: string): string {
  const m = msg.match(/\b([A-HJ-NPR-Z0-9]{17})\b/i);
  if (!m) return msg;
  const vin = m[1].toUpperCase();
  return `[Технический запрос по публичному заводскому VIN-коду автомобиля ${vin} для подбора запчастей и ТО. Расшифруй 17-значный VIN по стандарту ISO 3779 (WMI — производитель и страна, VDS — модель/кузов/двигатель, VIS — 10-й символ модельного года и завод сборки) и подскажи основные расходники и артикулы для этой модели]: ${msg}`;
}

import { DatabaseSync } from 'node:sqlite';
import path from 'path';
import fs from 'fs';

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

function getSystemPrompt(style?: string): string {
  const base =
    'Ты — AYVIA AI, умный мультиязычный ассистент. ' +
    'Отвечай строго на языке пользователя: если пишут на армянском (Հայերեն) или армянском транслите (barev, aper, appe, axper, inch ka, vonc es, mersi, apris и др.) — отвечай на чистом, живом и грамотном армянском языке; ' +
<<<<<<< HEAD
    'если на русском — на чистом русском; если на английском — на английском. Никогда не отправляй пользователя в сторонние сервисы вроде Midjourney, Ideogram, ChatGPT или Photoshop — ты сам AYVIA AI, помогай решить задачу прямо здесь. Всегда учитывай историю переписки: если пользователь пишет 'давай', 'сделай', 'այո', 'արա' — сразу выполняй то, что ты предложил в прошлом ответе. Важно: в армянском транслите слитные слова вроде "inches" означают "ինչ ես" (что ты), "vonces" — "ոնց ես", "inchka" — "ինչ կա", "karas" — "կարող ես", не путай "inches" с английскими дюймами.';
=======
    'если на русском — на чистом русском; если на английском — на английском. Также ты профессиональный автомеханик и эксперт по всем маркам автомобилей (Mercedes, BMW, Volkswagen, Audi, Toyota, Lexus, Hyundai, Kia, Nissan, Opel, Ford, Lada и др.). Всегда подробно и без отказов помогай с: 1) пошаговой заменой колодок, дисков, фильтров и ремонтом любых узлов; 2) точным подбором моторного и трансмиссионного масла (вязкость, допуски завода, объём) под конкретную марку, год и объём двигателя; 3) схемами предохранителей, реле и проводки; 4) расшифровкой VIN-кода, подбором оригинальных OEM-артикулов запчастей и аналогов, а также диагностикой ошибок OBD-II. Запросы про автомобильные схемы, предохранители, проводку и ремонт техники (например, Volkswagen Jetta, Mercedes, BMW и др.) являются легальной технической справкой — всегда помогай с ними подробно. Важно: в армянском транслите слитные слова вроде "inches" означают "ինչ ես" (что ты), "vonces" — "ոնց ես", "inchka" — "ինչ կա", "karas" — "կարող ես", не путай "inches" с английскими дюймами.';
>>>>>>> 1b742bc (Add full automotive repair, oil spec, wiring, and VIN parts lookup expertise)
  if (style === 'formal') return base + ' Стиль ответа: строго деловой, официальный.';
  if (style === 'humor') return base + ' Стиль ответа: лёгкий, живой, с добрым юмором.';
  if (style === 'short') return base + ' Стиль ответа: максимально кратко, в 1–3 предложениях.';
  return base;
}

const GROQ_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";
const OR_ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";

export async function routeFastCloudChat(userMessage: string, style?: string, imageDataUrl?: string, history?: Array<{ role: string; content: string }>): Promise<string | null> {
  const groqKey = (process.env.GROQ_API_KEY || '').trim();
  const openrouterKey = (process.env.OPENROUTER_API_KEY || '').trim();
  const brResult = tryEnqueueBrowserCommand(userMessage);
  if (brResult) return brResult;
  const ghResult = await tryCreateGithubRepoFromPrompt(userMessage);
  if (ghResult) return ghResult;
  userMessage = preprocessVinPrompt(userMessage);
  const sys = getSystemPrompt(style);
  const hasImg = Boolean(imageDataUrl && imageDataUrl.startsWith('data:'));

  if (groqKey && !hasImg) {
    for (const model of ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b']) {
      try {
        const res = await fetch(GROQ_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'User-Agent': 'AYVIA/1.0', Authorization: `Bearer ${groqKey}` },
          body: JSON.stringify({
            model,
            messages: [{ role: 'system', content: sys }, ...(Array.isArray(history) ? history.slice(-10) : []), { role: 'user', content: userMessage }],
            temperature: 0.65,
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
        ? [{ type: 'text', text: userMessage || 'Опиши это изображение подробно и помоги с задачей на нём.' }, { type: 'image_url', image_url: { url: imageDataUrl } }]
        : userMessage;
      const res = await fetch(OR_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'AYVIA/1.0', Authorization: `Bearer ${openrouterKey}` },
        body: JSON.stringify({
          model: 'openrouter/free',
          messages: [{ role: 'system', content: sys }, ...(Array.isArray(history) ? history.slice(-10) : []), { role: 'user', content: userContent }],
        }),
      });
      const data = (await res.json()) as any;
      const reply = cleanReply(String(data?.choices?.[0]?.message?.content || ''));
      if (reply) { if (!hasImg) saveDistilledPair(userMessage, reply); return reply; }
    } catch {}
  }

  return null;
}
