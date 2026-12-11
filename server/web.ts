import fs from 'fs';
import path from 'path';
import * as cheerio from 'cheerio';
import { chat } from './ai.ts';
import { addMemory } from './database.ts';

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

export interface PageElement {
  id: number;
  tag: string;
  text: string;
  href?: string;
}

export interface PageData {
  url: string;
  title: string;
  text: string;
  links: Array<{ text: string; href: string }>;
  elements: PageElement[];
}

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
};

export async function fetchPage(rawUrl: string): Promise<PageData> {
  const url = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
  const resp = await fetch(url, {
    headers: HEADERS,
    redirect: 'follow',
    signal: AbortSignal.timeout(20000),
  });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} при открытии ${url}`);
  }
  const html = await resp.text();
  const $ = cheerio.load(html);
  const title = ($('title').first().text() || url).trim();

  const links: Array<{ text: string; href: string }> = [];
  const elements: PageElement[] = [];

  $('a[href], button, input, textarea').each((_, el) => {
    if (elements.length >= 35) return;
    const tag = el.tagName?.toLowerCase() || 'a';
    const node = $(el);
    const txt = (
      node.text() ||
      node.attr('value') ||
      node.attr('placeholder') ||
      node.attr('aria-label') ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);

    let href: string | undefined;
    const rawHref = node.attr('href');
    if (rawHref && !rawHref.startsWith('#') && !rawHref.startsWith('javascript:')) {
      try {
        href = new URL(rawHref, resp.url || url).toString();
      } catch {
        href = undefined;
      }
    }

    if (href && txt && links.length < 25) {
      links.push({ text: txt, href });
    }
    if (txt || tag === 'input' || tag === 'textarea') {
      elements.push({
        id: elements.length,
        tag,
        text: txt || (tag === 'input' ? 'Поле ввода' : tag),
        href,
      });
    }
  });

  $('script, style, noscript, svg').remove();
  const text = $('body')
    .text()
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim()
    .slice(0, 8000);

  return {
    url: resp.url || url,
    title,
    text,
    links,
    elements,
  };
}

export async function answerFromUrl(url: string, question: string): Promise<string> {
  const page = await fetchPage(url);
  if (!page.text) {
    return `Открыл «${page.title}» (${page.url}), но страница не содержит читаемого текста.`;
  }
  return chat([
    {
      role: 'user',
      content:
        `Проанализируй содержимое веб-страницы и ответь на вопрос пользователя.\n\n` +
        `URL: ${page.url}\nЗаголовок: ${page.title}\n\n` +
        `Текст страницы:\n${page.text.slice(0, 6000)}\n\n` +
        `Вопрос: ${question || 'Кратко перескажи, о чём эта страница.'}`,
    },
  ]);
}

async function braveSearch(query: string): Promise<SearchResult[]> {
  const key = (process.env.BRAVE_KEY || '').trim();
  if (!key) return [];
  const u = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=6`;
  const resp = await fetch(u, {
    headers: { 'X-Subscription-Token': key, Accept: 'application/json' },
    signal: AbortSignal.timeout(10000),
  });
  if (!resp.ok) return [];
  const data = (await resp.json()) as {
    web?: { results?: Array<{ title?: string; url?: string; description?: string }> };
  };
  return (data.web?.results || [])
    .filter((r) => r.url)
    .map((r) => ({
      title: r.title || r.url || '',
      url: r.url || '',
      snippet: r.description || '',
    }));
}

async function ddgSearch(query: string): Promise<SearchResult[]> {
  const u = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const resp = await fetch(u, {
    headers: HEADERS,
    signal: AbortSignal.timeout(12000),
  });
  if (!resp.ok) return [];
  const html = await resp.text();
  const $ = cheerio.load(html);
  const out: SearchResult[] = [];
  $('.result').each((_, el) => {
    if (out.length >= 6) return;
    const a = $(el).find('a.result__a').first();
    let href = a.attr('href') || '';
    if (href.includes('uddg=')) {
      try {
        const parsed = new URL(href, 'https://duckduckgo.com');
        href = parsed.searchParams.get('uddg') || href;
      } catch {
        // ignore
      }
    }
    const title = a.text().trim();
    const snippet = $(el).find('.result__snippet').text().trim();
    if (href.startsWith('http') && title) {
      out.push({ title, url: href, snippet });
    }
  });
  return out;
}

async function wikipediaSearch(query: string): Promise<SearchResult[]> {
  const u = `https://ru.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(query)}&limit=5&namespace=0&format=json`;
  const resp = await fetch(u, { headers: HEADERS, signal: AbortSignal.timeout(10000) });
  if (!resp.ok) return [];
  const data = (await resp.json()) as [string, string[], string[], string[]];
  const titles = data[1] || [];
  const descs = data[2] || [];
  const urls = data[3] || [];
  const out: SearchResult[] = [];
  for (let i = 0; i < titles.length; i++) {
    if (urls[i]) {
      out.push({ title: titles[i], url: urls[i], snippet: descs[i] || '' });
    }
  }
  return out;
}

export async function searchWeb(query: string, limit = 6): Promise<SearchResult[]> {
  for (const fn of [braveSearch, ddgSearch, wikipediaSearch]) {
    try {
      const res = await fn(query);
      if (res.length > 0) return res.slice(0, limit);
    } catch {
      // try next provider
    }
  }
  return [];
}

export async function answerWeb(query: string): Promise<{ answer: string; sources: SearchResult[] }> {
  const res = await searchWeb(query, 6);
  if (res.length === 0) {
    return {
      answer: 'Не удалось получить результаты поиска сейчас. Попробуй переформулировать запрос.',
      sources: [],
    };
  }

  const lines = res.map(
    (r, i) => `${i + 1}. ${r.title} — ${r.url}${r.snippet ? `\n   ${r.snippet}` : ''}`
  );

  const pages: string[] = [];
  for (const item of res.slice(0, 2)) {
    try {
      const page = await fetchPage(item.url);
      if (page.text) {
        pages.push(`--- ИСТОЧНИК: ${item.url} ---\n${page.text.slice(0, 3500)}`);
      }
    } catch {
      // skip unreachable page
    }
  }

  const prompt =
    'Ответь на вопрос пользователя точно и по делу, опираясь на свежие результаты поиска ' +
    'и содержимое страниц ниже. Не выдумывай факты. Ссылки в конце не перечисляй — их покажут отдельно.\n\n' +
    `ВОПРОС: ${query}\n\nРЕЗУЛЬТАТЫ ПОИСКА:\n${lines.join('\n')}` +
    (pages.length ? `\n\nСОДЕРЖИМОЕ САЙТОВ:\n${pages.join('\n\n')}` : '');

  const answer = await chat([{ role: 'user', content: prompt }]);
  return { answer, sources: res };
}

export async function learnTopic(topic: string) {
  const cleanTopic = topic
    .replace(/^(изучи|выучи|исследуй|проанализируй|узнай всё|самообучись|learn(?:\s+(?:topic|about))?)\s*(?:в\s+интернете|тему|про|о)?\s*/i, '')
    .trim() || topic;

  const { answer, sources } = await answerWeb(cleanTopic);
  const urls = sources.map((s) => s.url).filter(Boolean);

  addMemory(cleanTopic, answer, urls);

  return {
    ok: true,
    topic: cleanTopic,
    sources: urls,
    report: `Изучил тему «${cleanTopic}» (источников: ${urls.length}) и сохранил в Память ИИ:\n\n${answer}`,
  };
}

export async function askConstitution(question: string): Promise<string> {
  const localPath = path.resolve(process.cwd(), process.env.CONSTITUTION_FILE || 'data/constitution.txt');
  let text = '';
  try {
    if (fs.existsSync(localPath)) {
      const raw = fs.readFileSync(localPath, 'utf-8').trim();
      if (raw.length > 500 && !raw.startsWith('Сюда положи')) {
        text = raw;
      }
    }
  } catch {
    // ignore
  }

  if (!text) {
    const url =
      process.env.CONSTITUTION_URL || 'http://www.parliament.am/legislation.php?sel=show&ID=1&lang=rus';
    const page = await fetchPage(url);
    text = page.text;
  }

  return chat([
    {
      role: 'user',
      content:
        `Ответь на вопрос строго по тексту документа ниже. Если ответа в тексте нет — скажи об этом честно.\n\n` +
        `Текст:\n${text.slice(0, 7000)}\n\nВопрос: ${question}`,
    },
  ]);
}
