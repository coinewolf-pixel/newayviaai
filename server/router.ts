import fs from 'fs';
import path from 'path';
import { chat } from './ai.ts';

const RE_URL = /(?:https?:\/\/)?(?:[a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}(?:\/[^\s]*)?/i;
const FILE_EXT_RE = /\.(html?|css|jsx?|tsx?|py|json|md|txt|sql|sh|yml|yaml|xml|svg|png|jpe?g|webp|zip|db)$/i;

const RE_GITHUB = /(?:^|[^\p{L}\p{N}_])(github|гитхаб|коммит|commit|пуш|push|репозитор|опубликуй в гит|publikuy)/iu;
const RE_CODE = /(?:^|[^\p{L}\p{N}_])(zip|зип|сайт|лендинг|веб-?приложен|веб-?сервис|скрипт|программ|игр[ауеы]|sajt|sayt|site|lending|landing|prilojen|veb|webapp|skript|script|programm|igr|bot|бот|html|tailwind|react|fastapi|бэкенд|backend|фронтенд|frontend)/iu;
const RE_IMG =
  /(?:^|[^\p{L}\p{N}_])(narisu|kartink|izobrajen|logotip|risunok|narisuy|нарисуй|картинк|изображен|логотип|рисунок|generir\w*\s+(?:kart|izobra|foto|art)|сгенерируй\s+(?:карт|изображ|фото|арт|лого)|art|foto|фото)(?:$|[^\p{L}\p{N}_]|(?=\w))/iu;
const RE_SEARCH =
  /(?:^|[^\p{L}\p{N}_])(naydi|naidi|najdi|poisk|poishi|poisch|zagugli|gugli|pogugli|novosti|pogoda|kurs|найди|найти|поищ|погугл|поиск|новост|погод|в интернете|курс доллара)/iu;
const RE_SLIDES = /(?:^|[^\p{L}\p{N}_])(prezentac|slayd|slide|презентац|слайд)/iu;
const RE_BIG =
  /(?:^|[^\p{L}\p{N}_])(crm|erp|saas|bot|бот|sistem|систем|platform|платформ|marketplace|magazin|магазин|soc|соцсет|dashboard|дашборд|panel|панел|prilojen|приложен|servis|сервис|kanban|канбан)/iu;
const RE_BUILD =
  /(?:^|[^\p{L}\p{N}_])(sobery|собери|soberi|sdelay variant|делай|build|generiruy|генери|variant|вариант|новый проект|new project)/iu;
const RE_MOBILE =
  /(?:^|[^\p{L}\p{N}_])(android|ios|apk|ipa|flutter|react native|mobile app|мобильн\p{L}+\s+приложен|приложен\p{L}+\s+(?:для|на|под)\s+(?:андроид|айфон|телефон|android|ios)|pwa)(?:$|[^\p{L}\p{N}_])/iu;
const RE_LEARN =
  /(?:изучи|выучи|исследуй|проанализируй|узнай всё|самообучись)\s+(?:в\s+интернете|тему|про|о)?/i;
const RE_WORKSPACE_FOLLOWUP =
  /(?:^|[^\p{L}\p{N}_])(добавь|dabav|доработай|обнови|измени|улучши|встрой|шаг 2|шаг 3|шаг 4|day.*fayl|дай.*файл|ves praekt|весь проект)/iu;

function hasActiveWorkspace(): boolean {
  try {
    const wsPath = path.resolve(process.cwd(), 'data', 'workspace', 'active.json');
    if (!fs.existsSync(wsPath)) return false;
    const data = JSON.parse(fs.readFileSync(wsPath, 'utf-8')) as { updatedAt?: number };
    return Date.now() - (data.updatedAt || 0) < 2 * 60 * 60 * 1000;
  } catch {
    return false;
  }
}

export function isBigProject(text: string): boolean {
  return RE_BIG.test(text || '');
}

export function isBuildCmd(text: string): boolean {
  return RE_BUILD.test(text || '');
}

export function isMobileRequest(text: string): boolean {
  return RE_MOBILE.test(text || '');
}

export function isLearnRequest(text: string): boolean {
  const t = (text || '').trim();
  return RE_LEARN.test(t) || /^learn\s+(?:topic|about)\b/i.test(t);
}

export function extractUrl(text: string): string | null {
  const m = (text || '').match(RE_URL);
  if (!m) return null;
  const u = m[0].replace(/[.,;)]+$/, '');
  // Не путаем имена файлов проекта (index.html, main.py, app.js) с доменами сайтов
  if (!/^https?:\/\//i.test(u) && FILE_EXT_RE.test(u.split('/')[0])) {
    return null;
  }
  return /^https?:\/\//i.test(u) ? u : `https://${u}`;
}

export async function classifyIntent(text: string): Promise<string> {
  if (/(barev|inch ka|vonc es|karas|karox es|ognir|inchpes|բարև|ինչ կա|ոնց ես|կարող ես|օգնիր)/i.test(text)) {
    return 'chat';
  }

  if (/(найди|nayti|найти|поиск|где скачать).*(схем|sxem|мануал|распиновк|проводк|wiring)/i.test(text) || /(электрическ.*схем|elekritchesk.*sxem|автомобил.*схем|wiring diagram)/i.test(text)) {
    return 'search';
  }

  if (/(язык|yazik|знаешь|zanesh|znaesh|перевод|perevod|умеешь|umeesh|можешь|mojesh)/i.test(text)) {
    return 'chat';
  }

  const t = (text || '').trim();
  if (!t) return 'chat';
  const low = t.toLowerCase();

  // 1. Явные команды действий и разработки имеют высший приоритет
  if (RE_GITHUB.test(low)) return 'github';
  if (low.includes('zip') || low.includes('зип')) return 'code';
  if (isMobileRequest(low)) return 'code';
  if (RE_SLIDES.test(low)) return 'slides';

  // 2. Разработка сайтов, CRM, SaaS и пошаговые доработки (раньше поиска и картинок!)
  if (RE_CODE.test(low) || isBuildCmd(low) || isBigProject(low)) return 'code';
  if (hasActiveWorkspace() && RE_WORKSPACE_FOLLOWUP.test(low)) return 'code';

  // 3. Браузер-агент (только реальные сайты, не имена файлов)
  if (extractUrl(t)) return 'browse';

  // 4. Генерация картинок и веб-поиск (не отправляем в поиск длинные ТЗ)
  if (RE_IMG.test(low)) return 'image';
  if (RE_SEARCH.test(low) && t.length < 180) return 'search';

  try {
    const out = (
      await chat(
        [
          {
            role: 'user',
            content:
              'Определи намерение запроса (может быть на русском, английском, армянском или транслитом). ' +
              'Ответь ОДНИМ словом из списка: browse, github, code, image, search, slides, chat.\n\nЗапрос: ' +
              t,
          },
        ],
        { systemInstruction: 'Return only one word: browse, github, code, image, search, slides, or chat.', fast: true }
      )
    )
      .trim()
      .toLowerCase();

    for (const k of ['browse', 'github', 'slides', 'image', 'search', 'code', 'chat']) {
      if (out.includes(k)) return k;
    }
  } catch {
    // fallback to chat
  }
  return 'chat';
}
