import { DatabaseSync } from 'node:sqlite';
import path from 'path';
import { chat } from './ai.ts';

const DB_PATH = path.resolve(process.cwd(), 'data', 'ayvia.db');
const db = new DatabaseSync(DB_PATH);

db.exec(`
  CREATE TABLE IF NOT EXISTS user_long_memory (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_key TEXT NOT NULL DEFAULT 'default',
    fact TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'preference',
    updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS bot_lessons (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bot_id TEXT NOT NULL,
    lesson TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
`);

export function rememberUserFact(fact: string, userKey = 'default', category = 'preference'): void {
  const clean = (fact || '').trim();
  if (!clean || clean.length < 4) return;
  const exists = db
    .prepare('SELECT id FROM user_long_memory WHERE user_key = ? AND fact = ?')
    .get(userKey, clean);
  if (!exists) {
    db.prepare('INSERT INTO user_long_memory (user_key, fact, category, updated_at) VALUES (?, ?, ?, ?)')
      .run(userKey, clean.slice(0, 300), category, Date.now());
  }
}

export function saveBotLesson(botId: string, lesson: string): void {
  const clean = (lesson || '').trim();
  if (!clean || clean.length < 5) return;
  db.prepare('INSERT INTO bot_lessons (bot_id, lesson, created_at) VALUES (?, ?, ?)')
    .run(botId, clean.slice(0, 300), Date.now());
}

export function buildPersonalBotContext(botId: string, userKey = 'default'): string {
  const facts = db
    .prepare('SELECT fact FROM user_long_memory WHERE user_key = ? ORDER BY updated_at DESC LIMIT 12')
    .all(userKey) as Array<{ fact: string }>;

  const lessons = db
    .prepare('SELECT lesson FROM bot_lessons WHERE bot_id = ? OR bot_id = ? ORDER BY created_at DESC LIMIT 8')
    .all(botId, 'all') as Array<{ lesson: string }>;

  const parts: string[] = [];
  if (facts.length > 0) {
    parts.push('ЧТО ТЫ ПОМНИШЬ О ПОЛЬЗОВАТЕЛЕ:\n- ' + facts.map((f) => f.fact).join('\n- '));
  }
  if (lessons.length > 0) {
    parts.push('УСВОЕННЫЕ ПРАВИЛА САМОУЛУЧШЕНИЯ:\n- ' + lessons.map((l) => l.lesson).join('\n- '));
  }
  return parts.join('\n\n');
}

export async function learnFromInteraction(userText: string, botId: string): Promise<void> {
  const txt = (userText || '').trim();
  if (!txt || txt.length < 8) return;

  // 1. Мгновенная фиксация явных просьб запомнить или исправлений
  if (/(запомни|zapanmi|zapomni|учти|всегда делай|не делай|мой проект|меня зовут|я из|я работаю)/i.test(txt)) {
    rememberUserFact(txt, 'default', 'explicit');
  }
  if (/(не так|исправь|улучши|плохо|лучше делай|в следующий раз)/i.test(txt)) {
    saveBotLesson(botId, `Учтено замечание пользователя: ${txt}`);
  }

  // 2. Фоновое извлечение ключевых фактов о пользователе через быструю модель (не тормозит ответ)
  if (txt.length >= 20) {
    try {
      const extracted = await chat(
        [
          {
            role: 'user',
            content:
              'Извлеки из фразы пользователя только долговременные факты о нём, его бизнесе, проектах или предпочтениях (1 короткая строка). Если фактов нет — ответь ровно NONE.\n\nФраза: ' +
              txt.slice(0, 500),
          },
        ],
        { systemInstruction: 'Return 1 short fact in Russian or NONE.', fast: true }
      );
      const clean = (extracted || '').trim();
      if (clean && !clean.toUpperCase().includes('NONE') && clean.length < 220) {
        rememberUserFact(clean, 'default', 'auto');
      }
    } catch {}
  }
}

export function getSelfImproveStats() {
  const memCount = (db.prepare('SELECT COUNT(*) as c FROM user_long_memory').get() as { c: number }).c;
  const lessonCount = (db.prepare('SELECT COUNT(*) as c FROM bot_lessons').get() as { c: number }).c;
  const recentFacts = db
    .prepare('SELECT fact FROM user_long_memory ORDER BY updated_at DESC LIMIT 10')
    .all() as Array<{ fact: string }>;
  const recentLessons = db
    .prepare('SELECT bot_id, lesson FROM bot_lessons ORDER BY created_at DESC LIMIT 10')
    .all() as Array<{ bot_id: string; lesson: string }>;
  return {
    memories_count: memCount,
    lessons_count: lessonCount,
    recent_facts: recentFacts.map((r) => r.fact),
    recent_lessons: recentLessons,
  };
}
