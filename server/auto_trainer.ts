import fs from 'fs';
import path from 'path';
import { learnTopic } from './web.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const TOPICS_FILE = path.join(DATA_DIR, 'learning_topics.txt');
const STATE_FILE = path.join(DATA_DIR, 'trainer_state.json');

const DEFAULT_TOPICS = [
  'Лучшие техники и промпты для создания детских книжных раскрасок с чистым векторным контуром без теней',
  'Векторная графика SVG, типографика и принципы создания запоминающихся логотипов',
  'Промпт-инжиниринг для видео-нейросетей Sora, Kling и Runway Gen-3: свет, камера и динамика',
  'Автоматизация продаж и контент-маркетинга в Instagram, Facebook и Telegram с помощью ИИ',
  'Современная архитектура SaaS и CRM систем на Python FastAPI, SQLite и React',
  'UI/UX дизайн 2026: Tailwind CSS, Bento Grid, тёмные темы и адаптивная вёрстка',
  'Разработка автономных ИИ-агентов, Function Calling и мультиагентных систем',
  'Создание Telegram-ботов на Python aiogram 3, Webhooks и Telegram Mini Apps',
  'Налоговый кодекс и регистрация ИП / ООО в Республике Армения (актуальные ставки)',
  'Трудовое и гражданское законодательство Республики Армения: базовые нормы',
  'Информационная безопасность веб-приложений: защита от XSS, SQL-инъекций и CSRF',
  'Оптимизация производительности веб-приложений и Core Web Vitals',
  'Деплой и настройка серверов на Ubuntu Linux: Nginx, systemd и Cloudflare Pages',
  'Цифровой маркетинг, SEO-оптимизация и аналитика конверсий для стартапов',
];

interface TrainerState {
  currentIndex: number;
  completedCount: number;
  lastTopic: string;
  lastRunAt: number;
  isRunning: boolean;
}

function ensureTopicsFile(): string[] {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(TOPICS_FILE)) {
    fs.writeFileSync(TOPICS_FILE, DEFAULT_TOPICS.join('\n') + '\n', 'utf-8');
  }
  return fs
    .readFileSync(TOPICS_FILE, 'utf-8')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
}

function loadState(): TrainerState {
  try {
    if (fs.existsSync(STATE_FILE)) {
      return JSON.parse(fs.readFileSync(STATE_FILE, 'utf-8')) as TrainerState;
    }
  } catch {}
  return { currentIndex: 0, completedCount: 0, lastTopic: '', lastRunAt: 0, isRunning: false };
}

function saveState(st: TrainerState): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(st, null, 2), 'utf-8');
}

let timerHandle: NodeJS.Timeout | null = null;
let busy = false;

export async function runOneTrainingCycle(): Promise<{ ok: boolean; topic: string; report?: string }> {
  const topics = ensureTopicsFile();
  if (topics.length === 0) return { ok: false, topic: '', report: 'Список тем пуст.' };
  if (busy) return { ok: false, topic: '', report: 'Авто-тренер уже изучает тему прямо сейчас.' };

  busy = true;
  const st = loadState();
  const idx = st.currentIndex % topics.length;
  const topic = topics[idx];
  st.isRunning = true;
  saveState(st);

  try {
    const res = await learnTopic(`Изучи тему: ${topic}`);
    st.currentIndex = (idx + 1) % topics.length;
    st.completedCount += 1;
    st.lastTopic = topic;
    st.lastRunAt = Date.now();
    st.isRunning = false;
    saveState(st);
    return { ok: true, topic, report: res.report };
  } catch (err) {
    st.isRunning = false;
    saveState(st);
    return { ok: false, topic, report: err instanceof Error ? err.message : String(err) };
  } finally {
    busy = false;
  }
}

export function startAutoTrainer(intervalMinutes = 45): void {
  ensureTopicsFile();
  if (timerHandle) return;
  // Первый фоновый цикл запускаем через 3 минуты после старта сервера, далее каждые 45 минут
  setTimeout(() => {
    void runOneTrainingCycle();
  }, 3 * 60 * 1000);

  timerHandle = setInterval(() => {
    void runOneTrainingCycle();
  }, intervalMinutes * 60 * 1000);
}

export function getTrainerStatus() {
  const topics = ensureTopicsFile();
  const st = loadState();
  const nextTopic = topics.length > 0 ? topics[st.currentIndex % topics.length] : null;
  return {
    enabled: Boolean(timerHandle),
    busy,
    completed_count: st.completedCount,
    last_topic: st.lastTopic || null,
    last_run_at: st.lastRunAt || null,
    next_topic: nextTopic,
    total_topics: topics.length,
    topics,
  };
}

export function addTrainingTopics(newTopics: string[]): string[] {
  const existing = ensureTopicsFile();
  const set = new Set(existing);
  for (const t of newTopics) {
    const clean = (t || '').trim();
    if (clean) set.add(clean);
  }
  const updated = Array.from(set);
  fs.writeFileSync(TOPICS_FILE, updated.join('\n') + '\n', 'utf-8');
  return updated;
}
