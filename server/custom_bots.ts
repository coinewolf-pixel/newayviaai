import { DatabaseSync } from 'node:sqlite';
import path from 'path';
import { chat, type ChatMessage } from './ai.ts';

const DB_PATH = path.resolve(process.cwd(), 'data', 'ayvia.db');
const db = new DatabaseSync(DB_PATH);

db.exec(`
  CREATE TABLE IF NOT EXISTS custom_gpts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    instructions TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
`);

export function createCustomBot(name: string, instructions: string) {
  const cleanName = (name || 'Мой Бот').trim().slice(0, 60);
  const slug = 'bot_' + Date.now().toString(36);
  db.prepare('INSERT INTO custom_gpts (slug, name, instructions, created_at) VALUES (?, ?, ?, ?)')
    .run(slug, cleanName, (instructions || '').trim().slice(0, 2000), Date.now());
  return { slug, name: cleanName };
}

export function listCustomBots() {
  return db.prepare('SELECT id, slug, name, instructions FROM custom_gpts ORDER BY id DESC').all() as Array<{
    id: number; slug: string; name: string; instructions: string;
  }>;
}

export async function tryHandleCustomBots(messages: ChatMessage[], userText: string): Promise<string | null> {
  const low = (userText || '').toLowerCase();

  // 1. Создание нового кастомного бота: "Создай бота: Юрист | Ты проверяешь договоры..."
  const createMatch = userText.match(/(?:создай бота|новый бот|настрой бота|sazday bota)\s*[:\-]\s*(.+)/i);
  if (createMatch && createMatch[1]) {
    const raw = createMatch[1].trim();
    const parts = raw.split(/\||—|-|:/);
    const botName = (parts[0] || 'Личный специалист').trim();
    const botInstr = parts.slice(1).join(' ').trim() || `Ты — специализированный эксперт: ${botName}. Отвечай профессионально и по делу.`;
    const created = createCustomBot(botName, botInstr);
    return (
      `🤖 **Новый кастомный бот создан!**\n\n` +
      `- **Имя:** ${created.name}\n` +
      `- **Специализация:** ${botInstr}\n\n` +
      `Чтобы обратиться к нему в любой момент, начните сообщение с его имени (например: **«${created.name}, помоги с...»**) или напишите **«Мои боты»**.`
    );
  }

  // 2. Список созданных пользователем ботов
  if (/(мои боты|список ботов|moi boti|кастомные боты)/i.test(low)) {
    const bots = listCustomBots();
    if (bots.length === 0) {
      return 'У вас пока нет собственных ботов. Создайте первого командой:\n> **Создай бота: Маркетолог — ты пишешь продающие тексты и воронки для Instagram**';
    }
    return (
      `🤖 **Ваши созданные боты (${bots.length}):**\n\n` +
      bots.map((b) => `- **${b.name}** — _${b.instructions.slice(0, 90)}_`).join('\n')
    );
  }

  // 3. Вызов любого созданного бота по имени в начале сообщения
  const bots = listCustomBots();
  for (const b of bots) {
    if (low.startsWith(b.name.toLowerCase())) {
      const ans = await chat(messages, { systemInstruction: `Ты — ${b.name}. ${b.instructions}` });
      return `🤖 **[${b.name}]**\n\n${ans}`;
    }
  }

  return null;
}
