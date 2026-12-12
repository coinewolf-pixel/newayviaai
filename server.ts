import { registerMcpRoutes } from './server/mcp_server.ts';
import { enqueuePcTask, pollPendingPcTask, completePcTask } from './server/pc_bridge.ts';
import 'dotenv/config';
import { routeFastCloudChat } from './server/smart_router.ts';
import { registerUserRoutes } from './server/user_auth.ts';
import { registerUserRoutes } from './server/user_auth.ts';
import { registerUserRoutes } from './server/user_auth.ts';
import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  chat,
  chatStream,
  getConfig,
  getVoice,
  setConfig,
  providersStatus,
  setProvider,
  setPrimary,
  setVoice,
  setLocalVision,
  setImageEngine,
  type ChatMessage,
} from './server/ai.ts';
import { synthesizeSpeech } from './server/voice.ts';
import { BOT_TEAM, dispatchToBotTeam, getRecentBotActivity } from './server/agents_hub.ts';
import { getSelfImproveStats, rememberUserFact, saveBotLesson } from './server/self_improve.ts';
import { anonymizeSensitiveData, queryArmenianLegalBase, createMcpClientKey, verifyMcpApiKey, listMcpKeys } from './server/mcp_connectors.ts';
import { startAutoTrainer, getTrainerStatus, addTrainingTopics, runOneTrainingCycle } from './server/auto_trainer.ts';
import { startDailyGitHubSync, runGitHubDailySync } from './server/daily_sync.ts';
import { getCloudMlStatus, pushDatasetToHuggingFace, triggerKaggleGpuTraining, pullTrainedModelFromHfAndImport } from './server/cloud_ml.ts';
import { launchParallelCloudTraining, syncAllTrainedModelsFromHf, startFullAutoTrainingLoop } from './server/auto_cloud_pipeline.ts';
import { startTelegramBridge, getConnectedServicesStatus } from './server/integrations.ts';
import { buildTrainingDatasetJsonl, generateColabTrainScript, generateColabNotebookIpynb } from './server/dataset_export.ts';
import {
  classifyIntent,
  extractUrl,
  isBigProject,
  isBuildCmd,
  isLearnRequest,
  isMobileRequest,
} from './server/router.ts';
import { buildZip, proposeProject } from './server/coder.ts';
import { DisallowedContentError, editImage, generateImage, makeSlides } from './server/media.ts';
import { answerFromUrl, answerWeb, askConstitution, fetchPage, learnTopic } from './server/web.ts';
import {
  agentState,
  getAgentScreen,
  manualBack,
  manualClick,
  manualClose,
  manualOpen,
  manualScroll,
  manualType,
  runVisualAgent,
  startAutoAgent,
} from './server/agent.ts';
import {
  creditWork,
  getBalance,
  getLedger,
  getStats,
  gpuNodes,
  readPreviewFile,
} from './server/store.ts';
import {
  addDatasetEntry,
  countAgentActivity,
  countDataset,
  countMemory,
  getDatasetBatch,
  listAgentActivity,
  listMemory,
} from './server/database.ts';
import { appendUserChatTurn, authRouter, getAuthUser } from './server/auth.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIR = path.resolve(__dirname, 'web');

const app = express();
app.use(express.json({ limit: '25mb' }));
registerMcpRoutes(app);
app.use(express.json({ limit: '50mb' }));

app.use(async (req, res, next) => {
  if (req.method === 'POST' && req.path === '/chat') {
    try {
      const msg = String(req.body?.message || req.body?.text || '').trim();
      const img = req.body?.image;
      const mode = String(req.body?.mode || 'chat');
      if ((msg || img) && mode !== 'image') {
        const fast = await routeFastCloudChat(msg, req.body?.style, img, req.body?.history);
        if (fast) {
          res.json({ ok: true, answer: fast, reply: fast, provider: 'ayvia-cloud-auto' });
          return;
        }
      }
    } catch (e) { console.error('[smart_router]', e); }
  }
  next();
});


// CORS headers: strict same-origin credentials on /auth and /chats, open on public endpoints
app.use((req, res, next) => {
  const isPrivateRoute = req.path.startsWith('/auth') || req.path.startsWith('/chats');
  if (isPrivateRoute) {
    const origin = req.headers.origin;
    const host = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim().toLowerCase();
    if (origin && host) {
      try {
        if (new URL(origin).host.toLowerCase() === host) {
          res.header('Access-Control-Allow-Origin', origin);
          res.header('Vary', 'Origin');
          res.header('Access-Control-Allow-Credentials', 'true');
        }
      } catch {
        // ignore invalid Origin
      }
    }
    res.header('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  } else {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
    res.header('Access-Control-Allow-Headers', '*');
  }
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  next();
});

function hasImage(messages: ChatMessage[]): boolean {
  return messages.some(
    (m) => Array.isArray(m.content) && m.content.some((p) => p && p.type === 'image_url')
  );
}

function lastUserText(messages: ChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== 'user') continue;
    if (typeof m.content === 'string') return m.content;
    if (Array.isArray(m.content)) {
      const txt = m.content.find((p) => p && p.type === 'text' && p.text);
      if (txt?.text) return txt.text;
    }
  }
  return '';
}

function requireAdmin(key: string | undefined, res: Response): boolean {
  const adminKey = (process.env.AYVIA_ADMIN_KEY || '').trim();
  if (!adminKey || key !== adminKey) {
    res.status(401).json({ detail: 'неверный или не заданный админ-ключ' });
    return false;
  }
  return true;
}

// --- Static Web Frontend (original web/*.html) ---
app.get('/', (_req, res) => {
  res.sendFile(path.join(WEB_DIR, 'index.html'));
});

for (const page of ['index', 'app', 'connect', 'wallet', 'memory', 'admin']) {
  app.get(`/${page}`, (_req, res) => {
    res.sendFile(path.join(WEB_DIR, `${page}.html`));
  });
}

app.use((req, res, next) => { if (req.path === '/' || req.path.endsWith('.html')) res.setHeader('Cache-Control', 'no-store'); next(); });
app.use(express.static(WEB_DIR));
app.use('/generated', express.static(path.resolve(process.cwd(), 'data', 'generated')));
app.use('/src/assets', express.static(path.resolve(__dirname, 'src', 'assets')));

// --- Health & Info ---
app.get('/health', (_req, res) => {
  res.json({ service: 'Ayvia AI Pro', status: 'ok' });
});


app.get('/team/live', (_req, res) => {
  const trainer = getTrainerStatus();
  const logs = getRecentBotActivity();
  const agents = Object.values(BOT_TEAM);
  const html = `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><meta http-equiv="refresh" content="5"><title>Монитор команды ботов Ayvia AI</title><script src="https://tailwindcss.com"></script></head><body class="bg-zinc-950 text-zinc-100 p-6 font-sans">
  <div class="max-w-4xl mx-auto space-y-6">
    <div class="flex items-center justify-between border-b border-zinc-800 pb-4">
      <h1 class="text-2xl font-bold text-amber-400">🤖 Живой монитор команды ботов Ayvia AI</h1>
      <span class="text-xs text-zinc-400">Автообновление каждые 5 сек</span>
    </div>
    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
      ${agents.map(a => `<div class="bg-zinc-900 border border-zinc-800 rounded-xl p-4"><div class="font-semibold text-amber-300">${a.badge} — ${a.name}</div><div class="text-xs text-zinc-400 mt-1">Модель: ${a.model}</div><div class="text-sm text-zinc-300 mt-2">${a.description}</div></div>`).join('')}
    </div>
    <div class="bg-zinc-900 border border-zinc-800 rounded-xl p-4">
      <h2 class="font-semibold text-emerald-400 mb-2">📚 Фоновый авто-тренер (ResearchBot)</h2>
      <p class="text-sm">Статус: <b>${trainer.busy ? '🔄 Сейчас изучает тему...' : '✅ Активен (ждёт цикл)'}</b> | Изучено циклов: <b>${trainer.completed_count}</b></p>
      <p class="text-sm text-zinc-400 mt-1">Последняя тема: ${trainer.last_topic || 'ещё не запускался'} | Следующая: ${trainer.next_topic || '-'}</p>
    </div>
    <div class="bg-zinc-900 border border-zinc-800 rounded-xl p-4">
      <h2 class="font-semibold text-sky-400 mb-3">⚡ Лента последних действий ботов</h2>
      ${logs.length === 0 ? '<p class="text-sm text-zinc-500">Пока нет новых задач в этой сессии — напишите что-нибудь в чат!</p>' : `<div class="space-y-2">${logs.map(l => `<div class="text-sm border-b border-zinc-800/60 pb-1 flex gap-3"><span class="text-zinc-500 font-mono">${l.time}</span><span class="text-amber-300 font-medium">${l.bot}</span><span class="text-zinc-300">${l.task}</span></div>`).join('')}</div>`}
    </div>
  </div></body></html>`;
  res.type('text/html').send(html);
});

app.get('/agents/list', (_req, res) => {
  res.json({ ok: true, agents: Object.values(BOT_TEAM) });
});

// --- Auth & Cloud Chat Sync ---
app.use(authRouter);

// --- Chat & Smart Assistant ---
app.post('/chat', async (req: Request, res: Response) => {
  try {
    const messages = (req.body?.messages || []) as ChatMessage[];
    const authUser = getAuthUser(req);
    const servedBy = (req.body?.served_by as string | undefined) || authUser?.wallet_id;
    const vision = hasImage(messages);
    if (vision) {
      const vRes = await dispatchToBotTeam(messages, lastUserText(messages), 'vision_media');
      creditWork(servedBy, String(vRes.creditAction || 'vision'), Number(vRes.creditAmount || 1.0), String(vRes.bot || 'VisionMediaBot'));
      return res.json({ ...vRes, ok: true });
    }
    const answer = (await chat(messages, { vision })) || '(модель вернула пустой ответ)';
    creditWork(servedBy, 'inference', 1.0, 'обслужил /chat');
    if (authUser && req.body?.session_id) {
      const promptMsg = [...messages].reverse().find((m) => m.role === 'user');
      const title = lastUserText(messages).slice(0, 44) || 'Диалог';
      if (promptMsg) {
        appendUserChatTurn(authUser.id, String(req.body.session_id), title, promptMsg.content, answer);
      }
    }
    res.json({ answer, ok: true });
  } catch (err) {
    res.status(502).json({
      detail: `ошибка модели: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
});

app.post('/chat/stream', async (req: Request, res: Response) => {
  const messages = (req.body?.messages || []) as ChatMessage[];
  if (hasImage(messages)) {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-Accel-Buffering', 'no');
    res.write(`data: ${JSON.stringify({ redirect: 'assistant' })}\n\n`);
    return res.end();
  }
  const authUser = getAuthUser(req);
  const servedBy = (req.body?.served_by as string | undefined) || authUser?.wallet_id;
  const sessionId = req.body?.session_id ? String(req.body.session_id) : undefined;
  const mode = String(req.body?.mode || 'auto');
  const vision = hasImage(messages);
  const text = lastUserText(messages);

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  let closed = false;
  res.on('close', () => {
    if (!res.writableFinished) closed = true;
  });

  const sendEvent = (payload: Record<string, unknown>) => {
    if (closed || res.writableEnded) return;
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  };

  try {
    if (mode !== 'chat' && !vision) {
      if (isLearnRequest(text) || isMobileRequest(text)) {
        sendEvent({ redirect: 'json' });
        return res.end();
      }
      const intent = await classifyIntent(text);
      if (intent !== 'chat') {
        sendEvent({ redirect: 'json' });
        return res.end();
      }
    }

    let fullText = '';
    for await (const chunk of chatStream(messages, { vision })) {
      if (closed) break;
      if (!chunk) continue;
      fullText += chunk;
      sendEvent({ chunk });
    }

    if (!closed) {
      const cleanFull = fullText.trim() || '(модель вернула пустой ответ)';
      creditWork(servedBy, 'inference', 1.0, 'стрим /chat/stream');
      if (authUser && sessionId) {
        const promptMsg = [...messages].reverse().find((m) => m.role === 'user');
        if (promptMsg) {
          appendUserChatTurn(authUser.id, sessionId, text.slice(0, 44) || 'Диалог', promptMsg.content, cleanFull);
        }
      }
      sendEvent({ done: true, full_text: cleanFull });
      res.end();
    }
  } catch (err) {
    if (!closed) {
      sendEvent({
        error: `ошибка модели: ${err instanceof Error ? err.message : String(err)}`,
      });
      res.end();
    }
  }
});

app.post('/assistant', async (req: Request, res: Response) => {
  const messages = (req.body?.messages || []) as ChatMessage[];
  const authUser = getAuthUser(req);
  const servedBy = (req.body?.served_by as string | undefined) || authUser?.wallet_id;
  const forcedBot = req.body?.bot as string | undefined;
  const text = lastUserText(messages);

  try {
    const result = await dispatchToBotTeam(messages, text, forcedBot);
    const action = String(result.creditAction || 'inference');
    const amount = Number(result.creditAmount || 1.0);
    const botName = String(result.bot || 'Ayvia Bot');
    creditWork(servedBy, action, amount, `${botName}: ${action}`);
    return res.json(result);
  } catch (err) {
    if (err instanceof DisallowedContentError) {
      return res.status(400).json({ detail: err.message });
    }
    return res.status(502).json({
      detail: `ошибка команды ботов: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
});

// --- Direct Capability Endpoints ---
app.post('/code_task', async (req: Request, res: Response) => {
  try {
    const task = String(req.body?.task || '');
    const authUser = getAuthUser(req);
    const servedBy = (req.body?.served_by as string | undefined) || authUser?.wallet_id;
    const isMobile = isMobileRequest(task);
    const out = await buildZip(task, undefined, isMobile);
    creditWork(servedBy, isMobile ? 'mobile' : 'code', isMobile ? 3.0 : 2.0, 'собрал проект (zip)');
    res.json(out);
  } catch (err) {
    res.status(502).json({
      detail: `не удалось собрать код: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
});

app.get(/^\/preview\/([^/]+)(?:\/(.*))?$/, (req: Request, res: Response) => {
  const projectId = decodeURIComponent(req.params[0] || '');
  const rawFile = (req.params[1] || '').replace(/^\/+/, '');
  const filePath = rawFile || 'index.html';
  const content = readPreviewFile(projectId, filePath);
  if (content === null) {
    return res.status(404).json({ detail: 'предпросмотр не найден' });
  }
  const ext = path.extname(filePath).toLowerCase();
  const mime =
    ext === '.css'
      ? 'text/css; charset=utf-8'
      : ext === '.js' || ext === '.mjs'
      ? 'application/javascript; charset=utf-8'
      : ext === '.json'
      ? 'application/json; charset=utf-8'
      : ext === '.svg'
      ? 'image/svg+xml'
      : ext === '.txt' || ext === '.md'
      ? 'text/plain; charset=utf-8'
      : 'text/html; charset=utf-8';
  res.removeHeader('X-Frame-Options');
  res.setHeader('Content-Security-Policy', 'frame-ancestors *');
  res.type(mime).send(content);
});

app.post('/learn/topic', async (req: Request, res: Response) => {
  try {
    const authUser = getAuthUser(req);
    const servedBy = (req.body?.served_by as string | undefined) || authUser?.wallet_id;
    const rep = await learnTopic(String(req.body?.topic || ''));
    creditWork(servedBy, 'learn', 2.0, 'самообучение из интернета');
    res.json(rep);
  } catch (err) {
    res.status(502).json({
      detail: `не удалось изучить тему: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
});

app.post('/image', async (req: Request, res: Response) => {
  try {
    const authUser = getAuthUser(req);
    const servedBy = (req.body?.served_by as string | undefined) || authUser?.wallet_id;
    const out = await generateImage(String(req.body?.prompt || ''));
    creditWork(servedBy, 'image', 1.0, 'нарисовал картинку');
    res.json(out);
  } catch (err) {
    if (err instanceof DisallowedContentError) {
      return res.status(400).json({ detail: err.message });
    }
    res.status(502).json({
      detail: `не удалось сгенерировать картинку: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
});

app.post('/edit', async (req: Request, res: Response) => {
  try {
    const authUser = getAuthUser(req);
    const servedBy = (req.body?.served_by as string | undefined) || authUser?.wallet_id;
    const out = await editImage(String(req.body?.image || ''), String(req.body?.instruction || ''));
    creditWork(servedBy, 'edit', 2.0, 'изменил картинку');
    res.json(out);
  } catch (err) {
    if (err instanceof DisallowedContentError) {
      return res.status(400).json({ detail: err.message });
    }
    res.status(502).json({
      detail: `не удалось изменить картинку: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
});

app.post('/search', async (req: Request, res: Response) => {
  try {
    const authUser = getAuthUser(req);
    const servedBy = (req.body?.served_by as string | undefined) || authUser?.wallet_id;
    const out = await answerWeb(String(req.body?.query || ''));
    creditWork(servedBy, 'search', 1.0, 'поиск в интернете');
    res.json(out);
  } catch (err) {
    res.status(502).json({
      detail: `поиск не удался: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
});

app.post('/slides', async (req: Request, res: Response) => {
  try {
    const authUser = getAuthUser(req);
    const servedBy = (req.body?.served_by as string | undefined) || authUser?.wallet_id;
    const out = await makeSlides(String(req.body?.topic || ''));
    creditWork(servedBy, 'slides', 2.0, 'сделал презентацию');
    res.json(out);
  } catch (err) {
    res.status(502).json({
      detail: `не удалось собрать презентацию: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
});

app.post('/read', async (req: Request, res: Response) => {
  try {
    const answer = await answerFromUrl(
      String(req.body?.url || ''),
      String(req.body?.question || 'Кратко перескажи, о чём эта страница.')
    );
    res.json({ answer });
  } catch (err) {
    res.status(502).json({
      detail: `не удалось открыть страницу: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
});

app.post('/browse', async (req: Request, res: Response) => {
  try {
    const page = await fetchPage(String(req.body?.url || ''));
    res.json(page);
  } catch (err) {
    res.status(502).json({
      detail: `ошибка браузера: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
});

app.post('/ask_law', async (req: Request, res: Response) => {
  try {
    const answer = await askConstitution(String(req.body?.question || ''));
    res.json({ answer });
  } catch (err) {
    res.status(502).json({
      detail: `не удалось прочитать источник конституции: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
});

app.post('/tts', async (req: Request, res: Response) => {
  try {
    const text = String(req.body?.text || '');
    const out = await synthesizeSpeech(text, { preferredRuVoice: getVoice() });
    if (out.ok && out.audio_b64) {
      return res.json(out);
    }
    return res.status(501).json({
      detail: 'Серверный Piper TTS не установлен; используется голос браузера.',
      ...out,
    });
  } catch (err) {
    return res.status(502).json({
      detail: `ошибка озвучки: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
});

// --- Memory & Dataset & GPU Pool ---
app.get('/memory/list', (_req, res) => {
  res.json({
    learned_count: countMemory(),
    train_count: countDataset(),
    activity_count: countAgentActivity(),
    topics: listMemory(80),
    activity: listAgentActivity(80),
  });
});

app.post('/dataset/collect', (req: Request, res: Response) => {
  const prompt = String(req.body?.prompt || '').trim();
  const answer = String(req.body?.answer || '').trim();
  if (!prompt || !answer) {
    return res.status(400).json({ detail: 'нужны prompt и answer' });
  }
  const correction = req.body?.correction ? String(req.body.correction) : null;
  res.json(addDatasetEntry(prompt, answer, correction));
});

app.get('/gpu/dataset', (req: Request, res: Response) => {
  const limit = Math.min(50, Math.max(1, Number(req.query.limit || 8)));
  res.json({ rows: getDatasetBatch(limit), total: countDataset() });
});

app.post('/gpu/register', (req: Request, res: Response) => {
  const wid = String(req.body?.worker_id || '').trim();
  if (!wid) return res.status(400).json({ detail: 'worker_id required' });
  const prev = gpuNodes.get(wid);
  gpuNodes.set(wid, {
    worker_id: wid,
    gpu_name: String(req.body?.gpu_name || ''),
    vram_gb: Number(req.body?.vram_gb || 0),
    modes: Array.isArray(req.body?.modes) ? req.body.modes : ['inference'],
    last_seen: Date.now() / 1000,
    tasks_done: prev?.tasks_done ?? 0,
    status: 'online',
  });
  res.json({ ok: true, nodes: gpuNodes.size });
});

app.get('/gpu/nodes', (_req, res) => {
  const now = Date.now() / 1000;
  for (const [wid, node] of gpuNodes.entries()) {
    if (now - node.last_seen > 60) gpuNodes.delete(wid);
  }
  res.json({ nodes: Array.from(gpuNodes.values()) });
});

// --- Wallet & Chain Ledger (In-memory) ---
app.get('/balance/:workerId', (req: Request, res: Response) => {
  res.json(getBalance(String(req.params.workerId || '')));
});

app.get('/ledger', (_req, res) => {
  res.json(getLedger());
});

app.get('/stats', (_req, res) => {
  res.json(getStats());
});

// --- Admin Settings ---
app.get('/admin/model', (req: Request, res: Response) => {
  if (!requireAdmin(req.query.key as string, res)) return;
  res.json(getConfig());
});

app.post('/admin/model', (req: Request, res: Response) => {
  if (!requireAdmin(req.body?.key, res)) return;
  setConfig(req.body?.base_url, req.body?.api_key, req.body?.model);
  res.json({ ok: true, config: getConfig() });
});

app.get('/admin/providers', (req: Request, res: Response) => {
  if (!requireAdmin(req.query.key as string, res)) return;
  res.json(providersStatus());
});

app.post('/admin/providers', (req: Request, res: Response) => {
  if (!requireAdmin(req.body?.key, res)) return;
  try {
    setProvider(String(req.body?.provider || ''), {
      api_key: req.body?.api_key,
      model: req.body?.model,
      base_url: req.body?.base_url,
    });
    if (req.body?.make_primary) {
      setPrimary(String(req.body?.provider || ''));
    }
    res.json({ ok: true, status: providersStatus() });
  } catch (err) {
    res.status(400).json({ detail: err instanceof Error ? err.message : String(err) });
  }
});

app.post('/admin/vision_local', (req: Request, res: Response) => {
  if (!requireAdmin(req.body?.key, res)) return;
  setLocalVision(String(req.body?.model || ''));
  res.json({ ok: true, status: providersStatus() });
});

app.post('/admin/voice', (req: Request, res: Response) => {
  if (!requireAdmin(req.body?.key, res)) return;
  setVoice(String(req.body?.voice || 'irina'));
  res.json({ ok: true, status: providersStatus() });
});

app.post('/admin/image_engine', (req: Request, res: Response) => {
  if (!requireAdmin(req.body?.key, res)) return;
  setImageEngine(String(req.body?.engine || 'pollinations'));
  res.json({ ok: true, status: providersStatus() });
});

// --- Live Browser & Autonomous Agent ---
app.post('/agent/browse', async (req: Request, res: Response) => {
  res.json(await runVisualAgent(String(req.body?.url || ''), String(req.body?.goal || '')));
});

app.post('/agent/task', async (req: Request, res: Response) => {
  res.json(await runVisualAgent(String(req.body?.url || ''), String(req.body?.goal || '')));
});

app.get('/agent/screen', (_req, res) => {
  res.json(getAgentScreen());
});

app.post('/agent/auto-run', (req: Request, res: Response) => {
  const goal = String(req.body?.goal || '');
  const maxSteps = Number(req.body?.max_steps || 10);
  const continueRun = Boolean(req.body?.continue_run);
  res.json(startAutoAgent(goal, maxSteps, continueRun));
});

app.post('/agent/auto-stop', (_req, res) => {
  agentState.stop_requested = true;
  res.json({ ok: true });
});

app.get('/agent/auto-status', (_req, res) => {
  res.json({
    running: agentState.running,
    step: agentState.step,
    max_steps: agentState.max_steps,
    goal: agentState.goal,
    logs: agentState.logs.slice(-20),
    final_answer: agentState.final_answer,
    needs_more: agentState.needs_more,
  });
});

app.post('/manual/open', async (req: Request, res: Response) => {
  res.json(await manualOpen(String(req.body?.url || '')));
});

app.post('/manual/click', async (req: Request, res: Response) => {
  res.json(await manualClick(Number(req.body?.x || 0), Number(req.body?.y || 0)));
});

app.post('/manual/type', async (req: Request, res: Response) => {
  res.json(await manualType(String(req.body?.text || ''), Boolean(req.body?.enter)));
});

app.post('/manual/scroll', (req: Request, res: Response) => {
  res.json(manualScroll(Number(req.body?.dy || 600)));
});

app.post('/manual/back', async (_req, res) => {
  res.json(await manualBack());
});

app.post('/manual/close', (_req, res) => {
  res.json(manualClose());
});

// --- Stubbed External OAuth / GitHub Integration Routes ---
app.get('/google/status', (_req, res) => {
  res.json({
    oauth_configured: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
    search_api_configured: Boolean(process.env.GOOGLE_API_KEY && process.env.GOOGLE_CSE_ID),
  });
});

app.all(/^\/(github|auth\/google|google)\/.*$/, (_req, res) => {
  res.status(501).json({ error: 'Not yet migrated', detail: 'Интеграция не подключена в этом окружении' });
});


// --- Background Auto-Trainer (ResearchBot) ---

app.get('/memory/stats', (_req, res) => {
  res.json({ ok: true, ...getSelfImproveStats() });
});

app.post('/memory/teach', (req: Request, res: Response) => {
  const text = String(req.body?.text || '').trim();
  const botId = String(req.body?.bot_id || 'all');
  if (text) {
    rememberUserFact(text, 'default', 'manual');
    saveBotLesson(botId, text);
  }
  res.json({ ok: true, ...getSelfImproveStats() });
});


app.get('/trainer/export-dataset.jsonl', (_req, res) => {
  const ds = buildTrainingDatasetJsonl();
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="ayvia_dataset.jsonl"');
  res.send(ds.jsonl);
});


app.get('/trainer/colab-notebook.ipynb', (req: Request, res: Response) => {
  const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
  const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || 'ayvia.am';
  res.setHeader('Content-Type', 'application/x-ipynb+json; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="ayvia_cloud_train.ipynb"');
  res.send(generateColabNotebookIpynb(`${proto}://${host}`));
});

app.get('/trainer/colab-script.py', (req: Request, res: Response) => {
  const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
  const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || 'ayvia.am';
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.send(generateColabTrainScript(`${proto}://${host}`));
});


// --- Cloud ML Services (Hugging Face, Kaggle & Ollama GGUF Importer) ---
app.get('/trainer/cloud-status', (_req, res) => {
  res.json({ ok: true, ...getCloudMlStatus() });
});

app.post('/trainer/push-hf', async (_req, res) => {
  res.json(await pushDatasetToHuggingFace());
});

app.post('/trainer/train-kaggle', async (_req, res) => {
  res.json(await triggerKaggleGpuTraining());
});

app.post('/trainer/import-gguf', async (_req, res) => {
  res.json(await pullTrainedModelFromHfAndImport());
});


// --- Пульт управления обучением (Вкл / Выкл / Полный отчёт) ---
let AUTO_TRAINING_PAUSED = false;

app.get('/trainer/dashboard', async (_req, res) => {
  const local = getTrainerStatus();
  const cloud = getCloudMlStatus();
  const mem = getSelfImproveStats();
  res.json({
    ok: true,
    paused: AUTO_TRAINING_PAUSED,
    where_saved: {
      sqlite_db: '/home/ayvia/newayviaai/data/ayvia.db',
      huggingface_dataset: cloud.huggingface_dataset_repo,
      huggingface_models: cloud.huggingface_model_repo,
      github_repo: 'https://github.com',
    },
    local_trainer: local,
    cloud_gpu: cloud,
    memory: { facts: mem.memories_count, lessons: mem.lessons_count },
  });
});

app.post('/trainer/toggle', (req: Request, res: Response) => {
  const mode = String(req.body?.mode || '');
  if (mode === 'off' || mode === 'pause') AUTO_TRAINING_PAUSED = true;
  else if (mode === 'on' || mode === 'resume') AUTO_TRAINING_PAUSED = false;
  else AUTO_TRAINING_PAUSED = !AUTO_TRAINING_PAUSED;
  res.json({ ok: true, paused: AUTO_TRAINING_PAUSED, status: AUTO_TRAINING_PAUSED ? 'Обучение на ПАУЗЕ' : 'Обучение ВКЛЮЧЕНО' });
});

app.get('/trainer/status', (_req, res) => {
  res.json({ ok: true, ...getTrainerStatus() });
});

app.post('/trainer/topics', (req: Request, res: Response) => {
  const raw = req.body?.topics;
  const list = Array.isArray(raw) ? raw.map(String) : typeof raw === 'string' ? raw.split('\n') : [];
  const updated = addTrainingTopics(list);
  res.json({ ok: true, total_topics: updated.length, topics: updated });
});

app.post('/trainer/run-now', async (_req: Request, res: Response) => {
  const out = await runOneTrainingCycle();
  res.json(out);
});

startAutoTrainer(45);
startDailyGitHubSync();
startFullAutoTrainingLoop();

app.post('/trainer/train-all-parallel', async (_req, res) => {
  res.json(await launchParallelCloudTraining());
});

app.post('/trainer/sync-all-models', async (_req, res) => {
  res.json({ ok: true, results: await syncAllTrainedModelsFromHf() });
});

startTelegramBridge();

// --- Daily GitHub Auto-Sync & External Integrations ---
app.post('/sync/github-now', (_req, res) => {
  res.json(runGitHubDailySync());
});

app.get('/integrations/status', (_req, res) => {
  res.json({ ok: true, services: getConnectedServicesStatus() });
});



// --- Commercial Remote MCP Connectors (Anonymizer + Arlis/DataLex + Market RA) ---
app.get('/mcp/keys', (_req, res) => {
  res.json({ ok: true, keys: listMcpKeys() });
});

app.post('/mcp/keys/create', (req: Request, res: Response) => {
  const name = String(req.body?.client_name || 'B2B Client');
  const plan = String(req.body?.plan || 'pro');
  res.json({ ok: true, ...createMcpClientKey(name, plan) });
});

app.post('/mcp/v1/call', async (req: Request, res: Response) => {
  const apiKey = String(req.headers['x-api-key'] || req.body?.api_key || '');
  if (!verifyMcpApiKey(apiKey)) {
    return res.status(401).json({ detail: 'Invalid or inactive MCP API key' });
  }
  const tool = String(req.body?.tool || '');
  const input = String(req.body?.input || '');
  if (tool === 'anonymize') {
    return res.json({ ok: true, tool, ...anonymizeSensitiveData(input) });
  }
  if (tool === 'arlis_legal') {
    const out = await queryArmenianLegalBase(input);
    return res.json({ ok: true, tool, ...out });
  }
  return res.status(400).json({ detail: 'Unknown MCP tool. Available: anonymize, arlis_legal' });
});


// --- Document Reader (PDF, Word, Excel) & Custom Bots ---
app.post('/files/analyze', async (req: Request, res: Response) => {
  try {
    const filename = String(req.body?.filename || 'document.txt');
    const b64 = String(req.body?.file_b64 || '');
    const question = String(req.body?.question || '');
    const cleanB64 = b64.includes(',') ? b64.split(',')[1] : b64;
    if (!cleanB64) return res.status(400).json({ detail: 'file_b64 required' });
    const answer = await analyzeUploadedDocument(filename, Buffer.from(cleanB64, 'base64'), question);
    res.json({ ok: true, filename, answer });
  } catch (err) {
    res.status(500).json({ detail: `Ошибка чтения документа: ${err instanceof Error ? err.message : String(err)}` });
  }
});

app.get('/custom-bots', (_req, res) => {
  res.json({ ok: true, bots: listCustomBots() });
});

const PORT = 3000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`AYVIA AI server running on http://0.0.0.0:${PORT}`);
});
