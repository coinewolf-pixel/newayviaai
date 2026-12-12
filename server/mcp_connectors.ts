import crypto from 'crypto';
import { DatabaseSync } from 'node:sqlite';
import path from 'path';
import { answerWeb } from './web.ts';

const DB_PATH = path.resolve(process.cwd(), 'data', 'ayvia.db');
const db = new DatabaseSync(DB_PATH);

db.exec(`
  CREATE TABLE IF NOT EXISTS mcp_api_keys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_name TEXT NOT NULL,
    api_key TEXT NOT NULL UNIQUE,
    plan TEXT NOT NULL DEFAULT 'pro',
    calls_count INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  );
`);

// 1. Локальный Анонимайзер персональных данных (Армения / СНГ / Международный формат)
export function anonymizeSensitiveData(input: string): { sanitized: string; maskedCount: number } {
  let text = input || '';
  let count = 0;

  const patterns: Array<[RegExp, string]> = [
    [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[EMAIL_HIDDEN]'],
    [/(?:\+374|0)\s*\(?\d{2}\)?[\s.-]?\d{2}[\s.-]?\d{2}[\s.-]?\d{2}/g, '[PHONE_AM_HIDDEN]'],
    [/(?:\+7|8)\s*\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}/g, '[PHONE_RU_HIDDEN]'],
    [/\b(?:\d{4}[\s-]?){3}\d{4}\b/g, '[CARD_HIDDEN]'],
    [/\b[A-Z]{2}\d{7}\b/g, '[PASSPORT_AM_HIDDEN]'],
    [/\b(?:ՀՎՀՀ|ИНН|TIN)\s*[:#№]?\s*\d{8,12}\b/gi, '[TAX_ID_HIDDEN]'],
  ];

  for (const [rx, label] of patterns) {
    text = text.replace(rx, () => {
      count += 1;
      return label;
    });
  }
  return { sanitized: text, maskedCount: count };
}

// 2. Коннектор к законодательству и судебной базе Армении (Arlis.am / DataLex)
export async function queryArmenianLegalBase(question: string) {
  const cleanQ = (question || '').trim();
  const res = await answerWeb(`site:arlis.am OR site:datalex.am ${cleanQ}`);
  return {
    source: 'Arlis.am / DataLex.am',
    query: cleanQ,
    answer: res.answer,
    sources: res.sources || [],
  };
}

// 3. Управление клиентскими API-ключами (SaaS / Remote MCP без раскрытия кода)
export function createMcpClientKey(clientName: string, plan = 'pro') {
  const key = 'ayvia_mcp_' + crypto.randomBytes(18).toString('hex');
  db.prepare('INSERT INTO mcp_api_keys (client_name, api_key, plan, created_at) VALUES (?, ?, ?, ?)')
    .run((clientName || 'Client').trim(), key, plan, Date.now());
  return { client_name: clientName, api_key: key, plan };
}

export function verifyMcpApiKey(apiKey: string): boolean {
  if (!apiKey) return false;
  const row = db.prepare('SELECT id FROM mcp_api_keys WHERE api_key = ? AND active = 1').get(apiKey) as { id?: number } | undefined;
  if (!row?.id) return false;
  db.prepare('UPDATE mcp_api_keys SET calls_count = calls_count + 1 WHERE id = ?').run(row.id);
  return true;
}

export function listMcpKeys() {
  return db.prepare('SELECT id, client_name, substr(api_key, 1, 16) || "..." as key_preview, plan, calls_count, active FROM mcp_api_keys ORDER BY id DESC').all();
}
