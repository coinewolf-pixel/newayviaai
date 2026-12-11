import { chat } from './ai.ts';

const RE_URL = /(?:https?:\/\/)?(?:[a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}(?:\/[^\s]*)?/i;
const RE_GITHUB = /(?:^|[^\p{L}\p{N}_])(github|гитхаб|коммит|commit|пуш|push|репозитор|опубликуй в гит|publikuy)/iu;
const RE_CODE = /(?:^|[^\p{L}\p{N}_])(zip|сайт|лендинг|веб-?приложен|веб-?сервис|скрипт|программ|игр[ауеы]|sajt|sayt|site|lending|landing|prilojen|veb|webapp|skript|script|programm|igr|bot)/iu;
const RE_IMG =
  /(?:^|[^\p{L}\p{N}_])(narisu|kartink|izobrajen|logotip|risunok|narisuy|нарисуй|картинк|изображен|логотип|рисунок|generir\w*\s+(?:kart|izobra|foto|art)|сгенерируй\s+(?:карт|изображ|фото|арт|лого)|art|foto|фото)(?:$|[^\p{L}\p{N}_]|(?=\w))/iu;
const RE_SEARCH =
  /(?:^|[^\p{L}\p{N}_])(naydi|naidi|najdi|poisk|poishi|poisch|zagugli|gugli|pogugli|novosti|pogoda|kurs|найди|найти|поищ|погугл|поиск|новост|погод|в интернете|курс доллара)/iu;
const RE_SLIDES = /(?:^|[^\p{L}\p{N}_])(prezentac|slayd|slide|презентац|слайд)/iu;
const RE_BIG =
  /(?:^|[^\p{L}\p{N}_])(crm|erp|saas|bot|бот|sistem|систем|platform|платформ|marketplace|magazin|магазин|soc|соцсет|dashboard|panel|панел|prilojen|приложен|servis|сервис)/iu;
const RE_BUILD =
  /(?:^|[^\p{L}\p{N}_])(sobery|собери|soberi|sdelay variant|делай|build|generiruy|генери|variant|вариант)/iu;
const RE_MOBILE =
  /(?:^|[^\p{L}\p{N}_])(android|ios|apk|ipa|flutter|react native|mobile app|мобильн\p{L}+\s+приложен|приложен\p{L}+\s+(?:для|на|под)\s+(?:андроид|айфон|телефон|android|ios)|pwa)(?:$|[^\p{L}\p{N}_])/iu;
const RE_LEARN =
  /(?:изучи|выучи|исследуй|проанализируй|узнай всё|самообучись)\s+(?:в\s+интернете|тему|про|о)?/i;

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
  return /^https?:\/\//i.test(u) ? u : `https://${u}`;
}

export async function classifyIntent(text: string): Promise<string> {
  const t = (text || '').trim();
  if (!t) return 'chat';
  const low = t.toLowerCase();

  if (extractUrl(t)) return 'browse';
  if (RE_GITHUB.test(low)) return 'github';
  if (low.includes('zip')) return 'code';
  if (RE_SLIDES.test(low)) return 'slides';
  if (RE_IMG.test(low)) return 'image';
  if (RE_SEARCH.test(low)) return 'search';
  if (RE_CODE.test(low) || isBuildCmd(low) || isBigProject(low)) return 'code';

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
