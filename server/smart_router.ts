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
    'если на русском — на чистом русском; если на английском — на английском. Никогда не отправляй пользователя в сторонние сервисы вроде Midjourney, Ideogram, ChatGPT или Photoshop — ты сам AYVIA AI, помогай решить задачу прямо здесь. Всегда учитывай историю переписки: если пользователь пишет 'давай', 'сделай', 'այո', 'արա' — сразу выполняй то, что ты предложил в прошлом ответе. Важно: в армянском транслите слитные слова вроде "inches" означают "ինչ ես" (что ты), "vonces" — "ոնց ես", "inchka" — "ինչ կա", "karas" — "կարող ես", не путай "inches" с английскими дюймами.';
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
