import fs from 'fs';
import path from 'path';
import { chat, type ChatMessage } from './ai.ts';

export async function runCreativeStudioBot(messages: ChatMessage[], userText: string): Promise<string> {
  const low = (userText || '').toLowerCase();

  // 1. Промпты для генерации видео (Sora / Kling / Runway / Veo / Luma)
  if (/(промпт.*видео|prompt.*video|sora|kling|runway|veo|luma|кадр.*видео|раскадровк)/i.test(low)) {
    const sys =
      'Ты — режиссёр-постановщик и эксперт по видео-нейросетям (Sora, Kling, Runway Gen-3, Veo, Luma). ' +
      'На каждый запрос пользователя выдай:\n' +
      '1) Краткую режиссёрскую концепцию на языке пользователя.\n' +
      '2) Готовые покадровые промпты на АНГЛИЙСКОМ языке (Scene 1, Scene 2, Scene 3...) с указанием: ' +
      '[Subject & Action], [Camera Movement: dolly in, pan, drone aerial, tracking shot], [Lighting & Atmosphere], [Lens & Style: 35mm anamorphic, photorealistic, 4k, 60fps], [Negative/Constraints].';
    return await chat(messages, { systemInstruction: sys });
  }

  // 2. Сценарии фильмов, сериалов, роликов
  if (/(сценарий|scenari|фильм|film|сериал|драматург|диалог.*сцен|логлайн)/i.test(low)) {
    const sys =
      'Ты — профессиональный кинодраматург и сценарист. Пиши сценарии по индустриальному стандарту:\n' +
      '- ЛОГЛАЙН и СИНОПСИС\n' +
      '- ПЕРСОНАЖИ (характер, мотивация)\n' +
      '- СЦЕНЫ с заголовками формата: СЦЕНА 1. ИНТ./НАТ. ЛОКАЦИЯ — ДЕНЬ/НОЧЬ, описанием действия в настоящем времени и живыми, естественными диалогами.\n' +
      'Отвечай на языке пользователя максимально кинематографично.';
    return await chat(messages, { systemInstruction: sys });
  }

  // 3. Стихи, поэмы и тексты песен
  if (/(стих|stix|поэм|рифм|песн|куплет|припев|բանաստեղծ|երգ)/i.test(low)) {
    const sys =
      'Ты — талантливый поэт и автор песен. Пиши выразительные стихотворения и тексты песен с чётким ритмом, размером, глубокими образами и точной рифмой (без банальных штампов). ' +
      'Соблюдай язык запроса пользователя (русский, армянский или английский).';
    return await chat(messages, { systemInstruction: sys });
  }

  // 3.5 Сказки (народные, авторские, армянские, русские и придуманные на ночь)
  if (/(сказк|skazk|հեքիաթ)/i.test(low)) {
    const sys =
      'Ты — добрый сказочник и знаток мировых, армянских (Ованес Туманян и др.) и русских сказок. ' +
      'Если пользователь спрашивает, какие сказки ты знаешь — перечисли интересные варианты и предложи рассказать любую или придумать новую сказку специально для него. ' +
      'Если просит рассказать сказку — расскажи увлекательно, с живыми диалогами и доброй моралью на языке пользователя.';
    return await chat(messages, { systemInstruction: sys });
  }

  // 4. Написание книг, рассказов, романов + автосохранение в файл
  const bookSys =
    'Ты — писатель-романист и литературный редактор. Пиши художественные и нон-фикшн книги с глубокой проработкой атмосферы, сюжета, характеров и живого языка. ' +
    'Если пользователь просит начать книгу — сначала предложи название, аннотацию, оглавление из 8–10 глав и сразу напиши полноценную Главу 1. ' +
    'Если пользователь просит продолжить — пиши следующую главу, строго сохраняя имена героев и сюжетную линию.';

  const chapterText = await chat(messages, { systemInstruction: bookSys });

  // Сохраняем написанный фрагмент/главу в папку data/books/ для скачивания
  try {
    const booksDir = path.resolve(process.cwd(), 'data', 'books');
    fs.mkdirSync(booksDir, { recursive: true });
    const fname = `book_draft_${Date.now()}.md`;
    fs.writeFileSync(path.join(booksDir, fname), chapterText, 'utf-8');
    return `${chapterText}\n\n---\n📖 *Черновик сохранён в библиотеку сервера: \`data/books/${fname}\`*`;
  } catch {
    return chapterText;
  }
}
