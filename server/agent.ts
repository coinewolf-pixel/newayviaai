import { chat } from './ai.ts';
import { addAgentActivity } from './database.ts';
import { fetchPage, type PageElement } from './web.ts';

const SERVICE_MAP: Record<string, string> = {
  youtube: 'https://www.youtube.com',
  yutub: 'https://www.youtube.com',
  ютуб: 'https://www.youtube.com',
  google: 'https://www.google.com',
  гугл: 'https://www.google.com',
  github: 'https://github.com',
  гитхаб: 'https://github.com',
  wikipedia: 'https://ru.wikipedia.org',
  википед: 'https://ru.wikipedia.org',
  wiki: 'https://ru.wikipedia.org',
};

const VIEW_W = 1366;
const VIEW_H = 820;

interface BrowserState {
  url: string;
  title: string;
  text: string;
  elements: PageElement[];
  scrollY: number;
  history: string[];
  screenB64: string;
  ts: number;
}

const browserState: BrowserState = {
  url: '',
  title: 'Ayvia Browser',
  text: '',
  elements: [],
  scrollY: 0,
  history: [],
  screenB64: '',
  ts: 0,
};

export const agentState = {
  running: false,
  goal: '',
  step: 0,
  max_steps: 15,
  logs: [] as string[],
  final_answer: '',
  stop_requested: false,
  updated: 0,
  needs_more: false,
};

function escXml(s: string): string {
  return (s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderScreenSvg() {
  const urlLine = escXml((browserState.url || 'about:blank').slice(0, 100));
  const titleLine = escXml((browserState.title || 'Ayvia Live Browser').slice(0, 80));
  const lines = (browserState.text || '')
    .slice(browserState.scrollY, browserState.scrollY + 1800)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 18);

  const textSvg = lines
    .map(
      (line, idx) =>
        `<text x="48" y="${175 + idx * 28}" fill="#d1d5db" font-family="system-ui,sans-serif" font-size="18">${escXml(
          line.slice(0, 95)
        )}</text>`
    )
    .join('');

  const elsSvg = browserState.elements
    .slice(0, 8)
    .map((el, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = 48 + col * 620;
      const y = 690 + row * 28;
      return `<rect x="${x}" y="${y - 18}" width="600" height="24" rx="6" fill="#1e2433" stroke="#334155"/><text x="${
        x + 10
      }" y="${y - 1}" fill="#f5c84b" font-family="monospace" font-size="14">[${el.id}] ${escXml(
        `${el.tag}: ${el.text}`.slice(0, 58)
      )}</text>`;
    })
    .join('');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${VIEW_W}" height="${VIEW_H}" viewBox="0 0 ${VIEW_W} ${VIEW_H}">
    <rect width="${VIEW_W}" height="${VIEW_H}" fill="#0d1017"/>
    <rect x="0" y="0" width="${VIEW_W}" height="64" fill="#161a24"/>
    <circle cx="28" cy="32" r="7" fill="#ef4444"/><circle cx="52" cy="32" r="7" fill="#f59e0b"/><circle cx="76" cy="32" r="7" fill="#10b981"/>
    <rect x="110" y="14" width="1210" height="36" rx="10" fill="#0b0d13" stroke="#2d3344"/>
    <text x="128" y="38" fill="#93c5fd" font-family="monospace" font-size="16">${urlLine}</text>
    <text x="48" y="114" fill="#f5c84b" font-family="system-ui,sans-serif" font-size="28" font-weight="700">${titleLine}</text>
    <line x1="48" y1="134" x2="1318" y2="134" stroke="#252a38"/>
    ${textSvg}
    <line x1="48" y1="662" x2="1318" y2="662" stroke="#252a38"/>
    ${elsSvg}
  </svg>`;

  browserState.screenB64 = Buffer.from(svg, 'utf-8').toString('base64');
  browserState.ts = Date.now() / 1000;
}

export function resolveTarget(raw: string): { target: string; extra: string } {
  const u = (raw || '').trim();
  if (!u) return { target: 'https://www.google.com', extra: '' };
  if (/^https?:\/\//i.test(u)) return { target: u, extra: '' };
  const low = u.toLowerCase();
  const dm = low.match(/((?:[a-z0-9-]+\.)+[a-z]{2,})(\/[^\s]*)?/i);
  if (dm) {
    return { target: `https://${dm[1]}${dm[2] || ''}`, extra: '' };
  }
  for (const [k, site] of Object.entries(SERVICE_MAP)) {
    if (low.includes(k)) {
      const rest = low.replace(k, ' ').replace(/\s+/g, ' ').trim();
      return { target: site, extra: rest };
    }
  }
  return {
    target: `https://html.duckduckgo.com/html/?q=${encodeURIComponent(u)}`,
    extra: '',
  };
}

export async function manualOpen(rawUrl: string) {
  const { target } = resolveTarget(rawUrl);
  try {
    const page = await fetchPage(target);
    if (browserState.url && browserState.url !== page.url) {
      browserState.history.push(browserState.url);
    }
    browserState.url = page.url;
    browserState.title = page.title;
    browserState.text = page.text;
    browserState.elements = page.elements;
    browserState.scrollY = 0;
    renderScreenSvg();
    return { ok: true, url: page.url, title: page.title };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function manualClick(x: number, y: number) {
  if (!browserState.url) return { ok: false, error: 'Сначала открой сайт' };
  const idx = Math.min(
    browserState.elements.length - 1,
    Math.max(0, Math.floor((y / VIEW_H) * 8) + (x > VIEW_W / 2 ? 1 : 0))
  );
  const el = browserState.elements[idx];
  if (el?.href) {
    return manualOpen(el.href);
  }
  renderScreenSvg();
  return { ok: true };
}

export async function manualType(text: string, enter = false) {
  if (!text) return { ok: true };
  if (enter) {
    return manualOpen(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(text)}`);
  }
  renderScreenSvg();
  return { ok: true };
}

export function manualScroll(dy = 600) {
  browserState.scrollY = Math.max(0, browserState.scrollY + dy);
  renderScreenSvg();
  return { ok: true };
}

export async function manualBack() {
  const prev = browserState.history.pop();
  if (!prev) return { ok: false, error: 'История пуста' };
  return manualOpen(prev);
}

export function manualClose() {
  browserState.url = '';
  browserState.title = 'Ayvia Browser';
  browserState.text = '';
  browserState.elements = [];
  browserState.screenB64 = '';
  return { ok: true };
}

export function getAgentScreen() {
  if (!browserState.screenB64) return { ok: false };
  return {
    ok: true,
    mime: 'image/svg+xml',
    image_b64: browserState.screenB64,
    ts: browserState.ts,
  };
}

export async function runVisualAgent(url: string, goal: string) {
  const { target, extra } = resolveTarget(url);
  const effectiveGoal = extra && !goal ? extra : goal || 'Изучи сайт и основные функции';
  try {
    const page = await fetchPage(target);
    browserState.url = page.url;
    browserState.title = page.title;
    browserState.text = page.text;
    browserState.elements = page.elements;
    browserState.scrollY = 0;
    renderScreenSvg();

    const summary = await chat([
      {
        role: 'user',
        content:
          `Задача пользователя: ${effectiveGoal}\n\nСтраница: ${page.title}\nURL: ${page.url}\n\n` +
          `Текст страницы:\n${page.text.slice(0, 3000)}\n\nДай краткий экспертный вывод по задаче.`,
      },
    ]);

    return {
      ok: true,
      url: page.url,
      title: page.title,
      goal: effectiveGoal,
      steps: [{ step: 1, action: `Открыл: ${page.url}`, title: page.title }],
      links: page.links.slice(0, 12),
      text: page.text.slice(0, 6000),
      summary,
    };
  } catch (err) {
    return { ok: false, error: `не удалось открыть сайт: ${err instanceof Error ? err.message : String(err)}` };
  }
}

async function runAutoLoop(goal: string, maxSteps: number, continueRun: boolean) {
  agentState.running = true;
  agentState.goal = goal;
  agentState.step = 0;
  agentState.max_steps = maxSteps;
  if (!continueRun) agentState.logs = [];
  agentState.final_answer = '';
  agentState.stop_requested = false;
  agentState.updated = Date.now() / 1000;
  agentState.needs_more = false;

  const visited: string[] = [];
  const started = Date.now() / 1000;

  try {
    if (!continueRun) {
      const { target } = resolveTarget(goal);
      const res = await manualOpen(target);
      if (!res.ok) {
        agentState.final_answer = `Не удалось открыть страницу: ${res.error || ''}`;
        return;
      }
    }

    for (let step = 1; step <= maxSteps; step++) {
      if (agentState.stop_requested) break;
      agentState.step = step;
      agentState.updated = Date.now() / 1000;

      if (browserState.url && visited[visited.length - 1] !== browserState.url) {
        visited.push(browserState.url);
      }

      const elText =
        browserState.elements
          .slice(0, 20)
          .map((e) => `[${e.id}] ${e.tag}: ${e.text}${e.href ? ` (${e.href})` : ''}`)
          .join('\n') || '(нет элементов)';

      const prompt =
        `ЦЕЛЬ: ${goal}\nТекущий URL: ${browserState.url}\nЗаголовок: ${browserState.title}\n` +
        `Текст страницы:\n${browserState.text.slice(0, 2500)}\n\nЭлементы:\n${elText}\n\n` +
        'Выбери ОДНО следующее действие. Поля thought и answer пиши ПО-РУССКИ.\n' +
        'Ответь СТРОГО JSON:\n' +
        '{"thought":"зачем","action":"goto|click|scroll|done","url":"если goto","id":0,"answer":"если done"}';

      let act: { thought?: string; action?: string; url?: string; id?: number; answer?: string } = {
        action: 'done',
        thought: 'Анализ завершён',
        answer: 'Задача выполнена.',
      };

      try {
        const raw = await chat([{ role: 'user', content: prompt }], { fast: true });
        const m = raw.match(/\{[\s\S]*\}/);
        if (m) act = JSON.parse(m[0]);
      } catch (err) {
        act = {
          action: 'done',
          thought: 'Завершаю шаг',
          answer: err instanceof Error ? err.message : 'Готово.',
        };
      }

      agentState.logs.push(`Шаг ${step}: ${act.thought || ''}`);
      if (act.action === 'done') {
        agentState.final_answer = act.answer || 'Задача выполнена.';
        break;
      } else if (act.action === 'goto' && act.url) {
        await manualOpen(act.url);
      } else if (act.action === 'click' && typeof act.id === 'number') {
        const targetEl = browserState.elements.find((e) => e.id === act.id);
        if (targetEl?.href) await manualOpen(targetEl.href);
      } else if (act.action === 'scroll') {
        manualScroll(700);
      }
    }

    if (!agentState.final_answer && !agentState.stop_requested) {
      agentState.final_answer =
        'Достигнут лимит шагов — задача ещё не закончена. Нажми «Продолжить», чтобы агент шёл дальше.';
      agentState.needs_more = true;
    }
  } finally {
    agentState.running = false;
    addAgentActivity(goal, visited.slice(-20), agentState.step, agentState.final_answer, started);
  }
}

export function startAutoAgent(goal: string, maxSteps = 10, continueRun = false) {
  const stale = agentState.running && Date.now() / 1000 - agentState.updated > 120;
  if (agentState.running && !stale) {
    return { ok: false, error: 'Агент уже работает' };
  }
  void runAutoLoop(goal, maxSteps, continueRun);
  return { ok: true, message: 'Агент запущен' };
}
