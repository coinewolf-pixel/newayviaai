import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'ayvia.db');

fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS memory (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    topic TEXT NOT NULL,
    content TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT '[]',
    created_at REAL NOT NULL
  );

  CREATE TABLE IF NOT EXISTS wallet_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    worker_id TEXT NOT NULL,
    work_type TEXT NOT NULL DEFAULT 'work',
    units REAL NOT NULL DEFAULT 1.0,
    delta REAL NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    created_at REAL NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_wallet_worker ON wallet_ledger(worker_id);

  CREATE TABLE IF NOT EXISTS dataset (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    prompt TEXT UNIQUE NOT NULL,
    answer TEXT NOT NULL,
    correction TEXT,
    created_at REAL NOT NULL
  );

  CREATE TABLE IF NOT EXISTS agent_activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    goal TEXT NOT NULL,
    urls TEXT NOT NULL DEFAULT '[]',
    steps INTEGER NOT NULL DEFAULT 0,
    final_answer TEXT NOT NULL DEFAULT '',
    created_at REAL NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    wallet_id TEXT UNIQUE NOT NULL,
    created_at REAL NOT NULL
  );

  CREATE TABLE IF NOT EXISTS auth_tokens (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    expires_at REAL NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_auth_tokens_user ON auth_tokens(user_id);

  CREATE TABLE IF NOT EXISTS chat_sessions (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    updated_at REAL NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_chat_sessions_user ON chat_sessions(user_id, updated_at DESC);

  CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    meta_json TEXT,
    created_at REAL NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_chat_messages_session ON chat_messages(session_id, id ASC);
`);

export function getSetting<T = unknown>(key: string, fallback?: T): T | undefined {
  const stmt = db.prepare('SELECT value FROM settings WHERE key = ?');
  const row = stmt.get(key) as { value?: string } | undefined;
  if (!row?.value) return fallback;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return row.value as unknown as T;
  }
}

export function setSetting(key: string, value: unknown): void {
  const serialized = typeof value === 'string' ? value : JSON.stringify(value);
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, serialized);
}

// --- Memory (Learned Knowledge) ---
export function addMemory(topic: string, content: string, sources: string[] = [], ts?: number): void {
  const createdAt = ts ?? Math.floor(Date.now() / 1000);
  db.prepare('INSERT INTO memory (topic, content, source, created_at) VALUES (?, ?, ?, ?)').run(
    topic,
    content,
    JSON.stringify(sources),
    createdAt
  );
}

export function listMemory(limit = 80): Array<{
  topic: string;
  summary: string;
  sources: string[];
  ts: number;
}> {
  const rows = db
    .prepare('SELECT topic, content, source, created_at FROM memory ORDER BY id DESC LIMIT ?')
    .all(limit) as Array<{ topic: string; content: string; source: string; created_at: number }>;

  return rows.map((r) => {
    let sources: string[] = [];
    try {
      const parsed = JSON.parse(r.source);
      if (Array.isArray(parsed)) sources = parsed.map(String);
    } catch {
      if (r.source) sources = [r.source];
    }
    return {
      topic: r.topic,
      summary: (r.content || '').slice(0, 400),
      sources,
      ts: r.created_at,
    };
  });
}

export function countMemory(): number {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM memory').get() as { cnt: number };
  return row?.cnt ?? 0;
}

// --- Agent Activity ---
export function addAgentActivity(
  goal: string,
  urls: string[],
  steps: number,
  finalAnswer: string,
  ts?: number
): void {
  const createdAt = ts ?? Math.floor(Date.now() / 1000);
  db.prepare(
    'INSERT INTO agent_activity (goal, urls, steps, final_answer, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(goal, JSON.stringify(urls || []), steps, finalAnswer || '', createdAt);
}

export function listAgentActivity(limit = 80): Array<{
  goal: string;
  urls: string[];
  steps: number;
  final_answer: string;
  ts: number;
}> {
  const rows = db
    .prepare('SELECT goal, urls, steps, final_answer, created_at FROM agent_activity ORDER BY id DESC LIMIT ?')
    .all(limit) as Array<{
    goal: string;
    urls: string;
    steps: number;
    final_answer: string;
    created_at: number;
  }>;

  return rows.map((r) => {
    let urls: string[] = [];
    try {
      const parsed = JSON.parse(r.urls);
      if (Array.isArray(parsed)) urls = parsed.map(String);
    } catch {
      if (r.urls) urls = [r.urls];
    }
    return {
      goal: r.goal,
      urls,
      steps: r.steps,
      final_answer: (r.final_answer || '').slice(0, 300),
      ts: r.created_at,
    };
  });
}

export function countAgentActivity(): number {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM agent_activity').get() as { cnt: number };
  return row?.cnt ?? 0;
}

// --- Dataset ---
export function addDatasetEntry(
  prompt: string,
  answer: string,
  correction?: string | null,
  ts?: number
): { ok: boolean; count: number } {
  const createdAt = ts ?? Math.floor(Date.now() / 1000);
  db.prepare(
    `INSERT INTO dataset (prompt, answer, correction, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(prompt) DO UPDATE SET answer = excluded.answer, correction = excluded.correction`
  ).run(prompt, answer, correction ?? null, createdAt);
  return { ok: true, count: countDataset() };
}

export function countDataset(): number {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM dataset').get() as { cnt: number };
  return row?.cnt ?? 0;
}

export function getDatasetBatch(limit = 8): Array<{ prompt: string; answer: string; correction: string | null }> {
  return db
    .prepare('SELECT prompt, answer, correction FROM dataset ORDER BY RANDOM() LIMIT ?')
    .all(limit) as Array<{ prompt: string; answer: string; correction: string | null }>;
}

// --- Wallet Ledger ---
export function addLedgerEntry(
  workerId: string,
  workType: string,
  units: number,
  delta: number,
  reason: string,
  ts?: number
): number {
  const createdAt = ts ?? Math.floor(Date.now() / 1000);
  db.prepare(
    'INSERT INTO wallet_ledger (worker_id, work_type, units, delta, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(workerId, workType, units, delta, reason, createdAt);
  return getWorkerBalance(workerId);
}

export function getWorkerBalance(workerId: string): number {
  const row = db
    .prepare('SELECT COALESCE(SUM(delta), 0) as bal FROM wallet_ledger WHERE worker_id = ?')
    .get(workerId) as { bal: number };
  return Number((row?.bal ?? 0).toFixed(4));
}

export function getAllBalances(): Record<string, number> {
  const rows = db
    .prepare('SELECT worker_id, COALESCE(SUM(delta), 0) as bal FROM wallet_ledger GROUP BY worker_id')
    .all() as Array<{ worker_id: string; bal: number }>;
  const out: Record<string, number> = { GENESIS: 0 };
  for (const r of rows) {
    if (r.worker_id) {
      out[r.worker_id] = Number((r.bal ?? 0).toFixed(4));
    }
  }
  return out;
}

export function getAllLedgerEntries(): Array<{
  id: number;
  worker_id: string;
  work_type: string;
  units: number;
  credits: number;
  detail: string;
  ts: number;
}> {
  const rows = db
    .prepare(
      'SELECT id, worker_id, work_type, units, delta, reason, created_at FROM wallet_ledger ORDER BY id ASC'
    )
    .all() as Array<{
    id: number;
    worker_id: string;
    work_type: string;
    units: number;
    delta: number;
    reason: string;
    created_at: number;
  }>;

  return rows.map((r) => ({
    id: r.id,
    worker_id: r.worker_id,
    work_type: r.work_type,
    units: r.units,
    credits: Number((r.delta ?? 0).toFixed(4)),
    detail: r.reason,
    ts: r.created_at,
  }));
}

// --- One-time JSONL / JSON Migration ---
function readJsonlLines(filePath: string): Array<Record<string, unknown>> {
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, 'utf-8');
  const out: Array<Record<string, unknown>> = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      out.push(JSON.parse(trimmed) as Record<string, unknown>);
    } catch {
      // skip malformed JSONL line
    }
  }
  return out;
}

function migrateLegacyFilesOnce(): void {
  if (!getSetting<boolean>('migrated_learned_jsonl')) {
    const rows = readJsonlLines(path.join(DATA_DIR, 'learned_knowledge.jsonl'));
    for (const r of rows) {
      const topic = String(r.topic || '').trim();
      const summary = String(r.summary || r.content || '').trim();
      const sources = Array.isArray(r.sources) ? r.sources.map(String) : [];
      const ts = typeof r.ts === 'number' ? r.ts : Math.floor(Date.now() / 1000);
      if (topic && summary) {
        addMemory(topic, summary, sources, ts);
      }
    }
    setSetting('migrated_learned_jsonl', true);
  }

  if (!getSetting<boolean>('migrated_dataset_jsonl')) {
    const rows = readJsonlLines(path.join(DATA_DIR, 'training_dataset.jsonl'));
    for (const r of rows) {
      const prompt = String(r.prompt || '').trim();
      const answer = String(r.answer || '').trim();
      const correction = r.correction ? String(r.correction) : null;
      const ts = typeof r.ts === 'number' ? r.ts : Math.floor(Date.now() / 1000);
      if (prompt && answer) {
        addDatasetEntry(prompt, answer, correction, ts);
      }
    }
    setSetting('migrated_dataset_jsonl', true);
  }

  if (!getSetting<boolean>('migrated_activity_jsonl')) {
    const rows = readJsonlLines(path.join(DATA_DIR, 'agent_activity.jsonl'));
    for (const r of rows) {
      const goal = String(r.goal || '').trim();
      const urls = Array.isArray(r.urls) ? r.urls.map(String) : [];
      const steps = typeof r.steps === 'number' ? r.steps : 0;
      const finalAnswer = String(r.final_answer || '');
      const ts = typeof r.ts === 'number' ? r.ts : Math.floor(Date.now() / 1000);
      if (goal) {
        addAgentActivity(goal, urls, steps, finalAnswer, ts);
      }
    }
    setSetting('migrated_activity_jsonl', true);
  }

  const providersJsonPath = path.join(DATA_DIR, 'providers.json');
  if (!getSetting<boolean>('migrated_providers_json') && fs.existsSync(providersJsonPath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(providersJsonPath, 'utf-8'));
      if (raw && typeof raw === 'object' && !getSetting('providers_state')) {
        setSetting('providers_state', raw);
      }
    } catch {
      // ignore invalid providers.json
    }
    setSetting('migrated_providers_json', true);
  }
}

migrateLegacyFilesOnce();
