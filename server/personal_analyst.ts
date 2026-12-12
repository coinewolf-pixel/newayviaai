import { DatabaseSync } from 'node:sqlite';
import path from 'path';
import { chat, type ChatMessage } from './ai.ts';
import { buildPersonalBotContext, getSelfImproveStats } from './self_improve.ts';
import { getTrainerStatus } from './auto_trainer.ts';
import { anonymizeSensitiveData, queryArmenianLegalBase } from './mcp_connectors.ts';
import { answerWeb } from './web.ts';

const DB_PATH = path.resolve(process.cwd(), 'data', 'ayvia.db');
const db = new DatabaseSync(DB_PATH);

db.exec(`
  CREATE TABLE IF NOT EXISTS personal_tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    due_hint TEXT NOT NULL DEFAULT '',
    priority TEXT NOT NULL DEFAULT 'normal',
    status TEXT NOT NULL DEFAULT 'open',
    created_at INTEGER NOT NULL
  );
`);

export function addPersonalTask(title: string, dueHint = '', priority = 'normal') {
  const clean = (title || '').trim();
  if (!clean) return null;
  const res = db
    .prepare('INSERT INTO personal_tasks (title, due_hint, priority, status, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(clean.slice(0, 250), dueHint.slice(0, 80), priority, 'open', Date.now());
  return Number(res.lastInsertRowid);
}

export function listPersonalTasks(status: 'open' | 'done' | 'all' = 'open') {
  if (status === 'all') {
    return db.prepare('SELECT id, title, due_hint, priority, status, created_at FROM personal_tasks ORDER BY id DESC LIMIT 25').all() as Array<{
      id: number; title: string; due_hint: string; priority: string; status: string; created_at: number;
    }>;
  }
  return db.prepare('SELECT id, title, due_hint, priority, status, created_at FROM personal_tasks WHERE status = ? ORDER BY id DESC LIMIT 25').all(status) as Array<{
    id: number; title: string; due_hint: string; priority: string; status: string; created_at: number;
  }>;
}

export function completePersonalTask(idOrQuery: string): boolean {
  const num = Number(idOrQuery.replace(/\D+/g, ''));
  if (num > 0) {
    const r = db.prepare("UPDATE personal_tasks SET status = 'done' WHERE id = ?").run(num);
    return r.changes > 0;
  }
  const clean = idOrQuery.trim();
  if (!clean) return false;
  const r = db.prepare("UPDATE personal_tasks SET status = 'done' WHERE status = 'open' AND title LIKE ?").run(`%${clean}%`);
  return r.changes > 0;
}

export function buildDailyBriefing(): string {
  const tasks = listPersonalTasks('open');
  const mem = getSelfImproveStats();
  const trainer = getTrainerStatus();

  const lines: string[] = ['📊 **Оперативная сводка личного аналитика Ayvia AI**\n'];

  if (tasks.length === 0) {
    lines.push('✅ **Активные задачи:** открытых задач пока нет.');
  } else {
    lines.push(`📌 **Активные задачи (${tasks.length}):**`);
    for (const t of tasks) {
      const due = t.due_hint ? ` _(срок: ${t.due_hint})_` : '';
      lines.push(`- **#${t.id}** ${t.title}${due}`);
    }
  }

  if (mem.recent_facts.length > 0) {
    lines.push('\n🧠 **Ключевой контекст из памяти:**');
    for (const f of mem.recent_facts.slice(0, 5)) {
      lines.push(`- ${f}`);
    }
  }

  lines.push(
    `\n📚 **Самообучение системы:** изучено циклов — **${trainer.completed_count}**, в памяти — **${mem.memories_count}** фактов.`
  );
  return lines.join('\n');
}

export async function runPersonalAnalyst(messages: ChatMessage[], userText: string): Promise<string> {
  const low = (userText || '').toLowerCase();

  // 1. Запрос сводки дня / списка задач
  if (/(сводка дня|svodka|мои задачи|moi zadachi|список задач|план на сегодня|что по задачам|брифинг)/i.test(low)) {
    return buildDailyBriefing();
  }

  // 2. Отметка задачи выполненной
  const doneMatch = userText.match(/(?:выполнил|закрыл|сделал задачу|готово по задаче|zakroy zadachu)\s*(.+)/i);
  if (doneMatch && doneMatch[1]) {
    const ok = completePersonalTask(doneMatch[1]);
    return ok
      ? `✅ Задача **«${doneMatch[1].trim()}»** отмечена как выполненная!\n\n${buildDailyBriefing()}`
      : `Не нашёл открытую задачу по запросу «${doneMatch[1].trim()}». Напиши **«Мои задачи»**, чтобы увидеть номера.`;
  }

  // 3. Добавление новой задачи или напоминания
  const addMatch = userText.match(/(?:добавь задачу|dabav zadachu|напомни|napomni|запиши задачу|новая задача|нужно сделать)\s*[:\-]?\s*(.+)/i);
  if (addMatch && addMatch[1]) {
    const rawTask = addMatch[1].trim();
    const id = addPersonalTask(rawTask, '', /срочно|важно|srochno/i.test(rawTask) ? 'high' : 'normal');
    return `📌 Записал в ваш личный планировщик под номером **#${id}**:\n> **${rawTask}**\n\nЧтобы посмотреть все дела, напишите **«Сводка дня»**, а чтобы закрыть — **«Выполнил #${id}»**.`;
  }

  // 4. Юридический коннектор Армении (Arlis.am / DataLex.am)
  if (/(arlis|datalex|закон.*армени|налог.*армени|кодекс.*ра|օրենք|հարկային|դատալեքս|арлис|даталекс)/i.test(low)) {
    const leg = await queryArmenianLegalBase(userText);
    return `⚖️ **Юридический коннектор РА (${leg.source})**\n\n${leg.answer}`;
  }

  // 5. Локальный Анонимайзер персональных данных (Anonymizer MCP)
  if (/(анонимиз|скрыть данные|убери личные данные|anonymize)/i.test(low)) {
    const anon = anonymizeSensitiveData(userText);
    return `🛡️ **Anonymizer MCP (маскировано полей: ${anon.maskedCount})**\n\n\`\`\`text\n${anon.sanitized}\n\`\`\``;
  }

  // 6. Анализатор рынка Армении (List.am / Auto.am)
  if (/(list\.am|auto\.am|цены в армении|рынок.*ереван|лист ам|авто ам)/i.test(low)) {
    const mkt = await answerWeb(`site:list.am OR site:auto.am ${userText}`);
    return `📈 **Анализатор рынка РА (List.am / Auto.am)**\n\n${mkt.answer}`;
  }

  // 7. Глубокий аналитический разбор с опорой на память пользователя и текущие задачи
  const tasks = listPersonalTasks('open');
  const tasksCtx =
    tasks.length > 0
      ? 'ТЕКУЩИЕ ОТКРЫТЫЕ ЗАДАЧИ ПОЛЬЗОВАТЕЛЯ:\n' + tasks.map((t) => `- #${t.id}: ${t.title}`).join('\n')
      : '';
  const memCtx = buildPersonalBotContext('analyst');

  const analystPrompt = [
    'Ты — PersonalAnalystBot, личный стратегический аналитик, бизнес-ассистент и помощник владельца Ayvia AI.',
    'Твоя задача: давать глубокий, структурный и практичный разбор без воды.',
    'При анализе идей, проектов, рынков (включая Армению и СНГ) и финансов всегда выделяй:',
    '1) Суть и возможности, 2) Главные риски и узкие места, 3) Пошаговый план действий с приоритетами.',
    memCtx,
    tasksCtx,
  ]
    .filter(Boolean)
    .join('\n\n');

  return await chat(messages, { systemInstruction: analystPrompt });
}
