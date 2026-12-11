import crypto from 'crypto';
import express, { type Request, type Response } from 'express';
import { db } from './database.ts';
import { getBalance } from './store.ts';

export interface AuthUser {
  id: number;
  username: string;
  wallet_id: string;
}

export interface ChatSyncMessage {
  role: string;
  content: unknown;
  meta?: Record<string, unknown> | null;
  created_at?: number;
}

const TOKEN_TTL_SECONDS = 30 * 24 * 3600;
const SESSION_COOKIE_NAME = 'ayvia_session';
const USERNAME_RE = /^[a-zA-Z0-9_.\-а-яА-ЯёЁ]{3,32}$/u;

function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  try {
    const expected = Buffer.from(hexHash, 'hex');
    const actual = crypto.scryptSync(password, salt, 64);
    if (expected.length !== actual.length) return false;
    return crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

function generateWalletId(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = crypto.randomBytes(10);
  let suffix = '';
  for (let i = 0; i < 10; i++) {
    suffix += alphabet[bytes[i] % alphabet.length];
  }
  return `ayvia_${suffix}`;
}

function parseCookies(req: Request): Record<string, string> {
  const raw = req.headers.cookie;
  if (!raw) return {};
  const out: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function extractToken(req: Request): { token: string | null; viaCookie: boolean } {
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    const t = auth.slice(7).trim();
    if (t) return { token: t, viaCookie: false };
  }
  const cookies = parseCookies(req);
  if (cookies[SESSION_COOKIE_NAME]) {
    return { token: cookies[SESSION_COOKIE_NAME], viaCookie: true };
  }
  return { token: null, viaCookie: false };
}

function isSameOriginMutatingRequest(req: Request): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // non-browser clients or same-origin curl without Origin header
  const host = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim().toLowerCase();
  if (!host) return false;
  try {
    const parsed = new URL(origin);
    return parsed.host.toLowerCase() === host;
  } catch {
    return false;
  }
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const isHttps = req.secure || req.get('x-forwarded-proto') === 'https';
  const flags = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${TOKEN_TTL_SECONDS}`,
    isHttps ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax',
  ];
  res.setHeader('Set-Cookie', flags.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const isHttps = req.secure || req.get('x-forwarded-proto') === 'https';
  const flags = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    isHttps ? 'SameSite=None; Secure; Partitioned' : 'SameSite=Lax',
  ];
  res.setHeader('Set-Cookie', flags.join('; '));
}

function issueToken(userId: number): string {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = nowSec() + TOKEN_TTL_SECONDS;
  db.prepare('DELETE FROM auth_tokens WHERE expires_at < ?').run(nowSec());
  db.prepare('INSERT INTO auth_tokens (token, user_id, expires_at) VALUES (?, ?, ?)').run(
    token,
    userId,
    expiresAt
  );
  return token;
}

export function getAuthUser(req: Request, enforceOriginOnCookie = false): AuthUser | null {
  const { token, viaCookie } = extractToken(req);
  if (!token) return null;
  if (enforceOriginOnCookie && viaCookie && !isSameOriginMutatingRequest(req)) {
    return null;
  }
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.wallet_id, t.expires_at
       FROM auth_tokens t
       JOIN users u ON u.id = t.user_id
       WHERE t.token = ?`
    )
    .get(token) as { id: number; username: string; wallet_id: string; expires_at: number } | undefined;

  if (!row) return null;
  if (row.expires_at < nowSec()) {
    db.prepare('DELETE FROM auth_tokens WHERE token = ?').run(token);
    return null;
  }
  return {
    id: row.id,
    username: row.username,
    wallet_id: row.wallet_id,
  };
}

function requireAuth(req: Request, res: Response, isMutating = false): AuthUser | null {
  const user = getAuthUser(req, isMutating);
  if (!user) {
    res.status(401).json({ detail: 'Требуется авторизация' });
    return null;
  }
  return user;
}

function sanitizeSessionId(raw: string): string {
  return raw.trim().replace(/[^a-zA-Z0-9_.\-:]/g, '').slice(0, 96);
}

function serializeContent(content: unknown): string {
  if (typeof content === 'string') return content;
  try {
    return JSON.stringify(content ?? '');
  } catch {
    return String(content ?? '');
  }
}

function deserializeContent(raw: string): unknown {
  if (!raw) return '';
  if (raw.startsWith('[') || raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // plain string content
    }
  }
  return raw;
}

function syncSessionMessages(
  userId: number,
  sessionId: string,
  title: string,
  messages: ChatSyncMessage[],
  updatedAt?: number
): { ok: true; session_id: string; title: string; updated_at: number; count: number } | { conflict: true } {
  const existing = db
    .prepare('SELECT user_id FROM chat_sessions WHERE id = ?')
    .get(sessionId) as { user_id: number } | undefined;

  if (existing && existing.user_id !== userId) {
    return { conflict: true };
  }

  const ts = typeof updatedAt === 'number' && updatedAt > 0 ? updatedAt : nowSec();
  const safeTitle = (title || 'Диалог').trim().slice(0, 80) || 'Диалог';

  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO chat_sessions (id, user_id, title, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET title = excluded.title, updated_at = excluded.updated_at`
    ).run(sessionId, userId, safeTitle, ts);

    db.prepare('DELETE FROM chat_messages WHERE session_id = ?').run(sessionId);

    const insertStmt = db.prepare(
      'INSERT INTO chat_messages (session_id, role, content, meta_json, created_at) VALUES (?, ?, ?, ?, ?)'
    );
    let savedCount = 0;
    for (const msg of messages) {
      if (!msg || (msg.role !== 'user' && msg.role !== 'assistant' && msg.role !== 'system')) continue;
      const contentStr = serializeContent(msg.content);
      const metaStr = msg.meta ? JSON.stringify(msg.meta) : null;
      const msgTs = typeof msg.created_at === 'number' ? msg.created_at : ts;
      insertStmt.run(sessionId, msg.role, contentStr, metaStr, msgTs);
      savedCount++;
    }
    db.exec('COMMIT');
    return { ok: true, session_id: sessionId, title: safeTitle, updated_at: ts, count: savedCount };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function appendUserChatTurn(
  userId: number,
  rawSessionId: string | undefined,
  titleHint: string,
  userContent: unknown,
  assistantContent: string,
  meta?: Record<string, unknown> | null
): string | null {
  const sessionId = sanitizeSessionId(rawSessionId || '');
  if (!sessionId) return null;
  const existing = db
    .prepare('SELECT user_id FROM chat_sessions WHERE id = ?')
    .get(sessionId) as { user_id: number } | undefined;
  if (existing && existing.user_id !== userId) return null;

  const ts = nowSec();
  const safeTitle = (titleHint || 'Диалог').trim().slice(0, 80) || 'Диалог';

  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO chat_sessions (id, user_id, title, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at`
    ).run(sessionId, userId, safeTitle, ts);

    const insertStmt = db.prepare(
      'INSERT INTO chat_messages (session_id, role, content, meta_json, created_at) VALUES (?, ?, ?, ?, ?)'
    );
    insertStmt.run(sessionId, 'user', serializeContent(userContent), null, ts);
    insertStmt.run(
      sessionId,
      'assistant',
      assistantContent,
      meta ? JSON.stringify(meta) : null,
      ts
    );
    db.exec('COMMIT');
    return sessionId;
  } catch {
    db.exec('ROLLBACK');
    return null;
  }
}

export const authRouter = express.Router();

authRouter.post('/auth/register', (req: Request, res: Response) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');

  if (!USERNAME_RE.test(username)) {
    return res.status(400).json({
      detail: 'Логин должен быть от 3 до 32 символов (буквы, цифры, _, -, .)',
    });
  }
  if (password.length < 6 || password.length > 128) {
    return res.status(400).json({
      detail: 'Пароль должен содержать не менее 6 символов',
    });
  }

  const existing = db
    .prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?)')
    .get(username) as { id: number } | undefined;
  if (existing) {
    return res.status(409).json({ detail: 'Пользователь с таким логином уже существует' });
  }

  let walletId = generateWalletId();
  while (db.prepare('SELECT id FROM users WHERE wallet_id = ?').get(walletId)) {
    walletId = generateWalletId();
  }

  const passwordHash = hashPassword(password);
  const createdAt = nowSec();
  const result = db
    .prepare('INSERT INTO users (username, password_hash, wallet_id, created_at) VALUES (?, ?, ?, ?)')
    .run(username, passwordHash, walletId, createdAt);

  const userId = Number(result.lastInsertRowid);
  const token = issueToken(userId);
  setSessionCookie(req, res, token);

  res.status(201).json({
    ok: true,
    token,
    username,
    wallet_id: walletId,
  });
});

authRouter.post('/auth/login', (req: Request, res: Response) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');

  if (!username || !password) {
    return res.status(400).json({ detail: 'Введите логин и пароль' });
  }

  const row = db
    .prepare('SELECT id, username, password_hash, wallet_id FROM users WHERE LOWER(username) = LOWER(?)')
    .get(username) as
    | { id: number; username: string; password_hash: string; wallet_id: string }
    | undefined;

  if (!row || !verifyPassword(password, row.password_hash)) {
    return res.status(401).json({ detail: 'Неверный логин или пароль' });
  }

  const token = issueToken(row.id);
  setSessionCookie(req, res, token);

  res.json({
    ok: true,
    token,
    username: row.username,
    wallet_id: row.wallet_id,
  });
});

authRouter.post('/auth/logout', (req: Request, res: Response) => {
  if (!isSameOriginMutatingRequest(req)) {
    return res.status(403).json({ detail: 'Недопустимый источник запроса' });
  }
  const { token } = extractToken(req);
  if (token) {
    db.prepare('DELETE FROM auth_tokens WHERE token = ?').run(token);
  }
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

authRouter.get('/auth/me', (req: Request, res: Response) => {
  const user = requireAuth(req, res, false);
  if (!user) return;
  const bal = getBalance(user.wallet_id);
  res.json({
    ok: true,
    authenticated: true,
    username: user.username,
    wallet_id: user.wallet_id,
    credits: bal.credits,
  });
});

authRouter.get('/chats', (req: Request, res: Response) => {
  const user = requireAuth(req, res, false);
  if (!user) return;
  const rows = db
    .prepare(
      `SELECT s.id, s.title, s.updated_at,
              (SELECT COUNT(*) FROM chat_messages m WHERE m.session_id = s.id) as message_count
       FROM chat_sessions s
       WHERE s.user_id = ?
       ORDER BY s.updated_at DESC
       LIMIT 100`
    )
    .all(user.id) as Array<{
    id: string;
    title: string;
    updated_at: number;
    message_count: number;
  }>;

  res.json({ ok: true, chats: rows });
});

authRouter.get('/chats/:sessionId', (req: Request, res: Response) => {
  const user = requireAuth(req, res, false);
  if (!user) return;
  const sessionId = sanitizeSessionId(String(req.params.sessionId || ''));
  if (!sessionId) {
    return res.status(400).json({ detail: 'Некорректный ID чата' });
  }

  const session = db
    .prepare('SELECT id, title, updated_at FROM chat_sessions WHERE id = ? AND user_id = ?')
    .get(sessionId, user.id) as { id: string; title: string; updated_at: number } | undefined;

  if (!session) {
    return res.status(404).json({ detail: 'Чат не найден' });
  }

  const rows = db
    .prepare('SELECT role, content, meta_json, created_at FROM chat_messages WHERE session_id = ? ORDER BY id ASC')
    .all(sessionId) as Array<{
    role: string;
    content: string;
    meta_json: string | null;
    created_at: number;
  }>;

  const messages = rows.map((r) => {
    let meta: Record<string, unknown> | undefined;
    if (r.meta_json) {
      try {
        meta = JSON.parse(r.meta_json) as Record<string, unknown>;
      } catch {
        meta = undefined;
      }
    }
    return {
      role: r.role,
      content: deserializeContent(r.content),
      ...(meta ? { meta } : {}),
      created_at: r.created_at,
    };
  });

  res.json({
    ok: true,
    id: session.id,
    title: session.title,
    updated_at: session.updated_at,
    messages,
  });
});

authRouter.post('/chats/:sessionId/sync', (req: Request, res: Response) => {
  const user = requireAuth(req, res, true);
  if (!user) return;

  const rawId = sanitizeSessionId(String(req.params.sessionId || ''));
  if (!rawId) {
    return res.status(400).json({ detail: 'Некорректный ID чата' });
  }

  const title = String(req.body?.title || 'Диалог');
  const messages = Array.isArray(req.body?.messages) ? (req.body.messages as ChatSyncMessage[]) : [];
  const rawTs = Number(req.body?.updated_at || req.body?.ts || 0);
  const updatedAt = rawTs > 1e12 ? Math.floor(rawTs / 1000) : rawTs > 0 ? Math.floor(rawTs) : nowSec();

  let targetId = rawId;
  let result = syncSessionMessages(user.id, targetId, title, messages, updatedAt);
  if ('conflict' in result) {
    if (req.body?.allow_rekey) {
      targetId = `${rawId}_${crypto.randomBytes(3).toString('hex')}`;
      result = syncSessionMessages(user.id, targetId, title, messages, updatedAt);
    } else {
      return res.status(403).json({ detail: 'Нет доступа к этому диалогу' });
    }
  }
  if ('conflict' in result) {
    return res.status(403).json({ detail: 'Нет доступа к этому диалогу' });
  }

  res.json(result);
});

authRouter.delete('/chats/:sessionId', (req: Request, res: Response) => {
  const user = requireAuth(req, res, true);
  if (!user) return;
  const sessionId = sanitizeSessionId(String(req.params.sessionId || ''));
  if (!sessionId) {
    return res.status(400).json({ detail: 'Некорректный ID чата' });
  }

  const session = db
    .prepare('SELECT id FROM chat_sessions WHERE id = ? AND user_id = ?')
    .get(sessionId, user.id) as { id: string } | undefined;
  if (!session) {
    return res.status(404).json({ detail: 'Чат не найден' });
  }

  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM chat_messages WHERE session_id = ?').run(sessionId);
    db.prepare('DELETE FROM chat_sessions WHERE id = ? AND user_id = ?').run(sessionId, user.id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  res.json({ ok: true, id: sessionId });
});
