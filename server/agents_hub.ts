import fs from 'fs';
import path from 'path';
import { chat, type ChatMessage } from './ai.ts';
import { buildPersonalBotContext, learnFromInteraction } from './self_improve.ts';
import { runPersonalAnalyst } from './personal_analyst.ts';
import { runGlobalMarketAndSocialBot } from './global_studio.ts';
import { runCreativeStudioBot } from './creative_studio.ts';
import { runOfficeAndLogoSuite } from './office_suite.ts';
import { tryHandleCustomBots } from './custom_bots.ts';
import { editImage, generateImage, makeSlides } from './media.ts';
import { buildZip, proposeProject } from './coder.ts';
import { answerFromUrl, answerWeb, learnTopic } from './web.ts';
import { classifyIntent, extractUrl, isBigProject, isBuildCmd, isLearnRequest, isMobileRequest } from './router.ts';

export type BotRoleId = 'auto' | 'coder' | 'vision_media' | 'research' | 'assistant';

export interface BotAgentProfile {
  id: BotRoleId;
  badge: string;
  name: string;
  model: string;
  description: string;
  systemPrompt: string;
}

export const BOT_TEAM: Record<BotRoleId, BotAgentProfile> = {
  auto: {
    id: 'auto',
    badge: '🧠 Dispatcher',
    name: 'Бот-Диспетчер (Авто-команда)',
    model: 'qwen2.5:3b',
    description: 'Автоматически выбирает лучшего бота под вашу задачу.',
    systemPrompt: 'Ты — координатор команды Ayvia AI.',
  },
  coder: {
    id: 'coder',
    badge: '💻 CoderBot',
    name: 'Бот-Архитектор и Кодер',
    model: 'qwen2.5-coder:7b',
    description: 'Сайты, SaaS, CRM, мобильные приложения и сборка ZIP + cloudflare_dist/.',
    systemPrompt: 'Ты — CoderBot, Senior Full-Stack разработчик. Пишешь чистый, рабочий код без заглушек.',
  },
  vision_media: {
    id: 'vision_media',
    badge: '🎨 VisionMediaBot',
    name: 'Бот-Дизайнер и Фото-студия',
    model: 'qwen2.5vl:7b + ComfyUI',
    description: 'Генерация картинок, анализ фото и контурные раскраски без искажения лица и тела.',
    systemPrompt: 'Ты — VisionMediaBot, визуальный эксперт и художник.',
  },
  research: {
    id: 'research',
    badge: '🌐 ResearchBot',
    name: 'Бот-Исследователь и Веб-агент',
    model: 'Playwright + DuckDuckGo',
    description: 'Поиск в интернете, анализ сайтов и самообучение.',
    systemPrompt: 'Ты — ResearchBot, веб-аналитик. Собираешь факты и делаешь точные выжимки.',
  },
  assistant: {
    id: 'assistant',
    badge: '💬 AssistantBot',
    name: 'Бот-Аналитик и Переводчик',
    model: 'qwen2.5 + Piper TTS',
    description: 'Диалог, перевод (ARM / RUS / ENG), презентации и озвучка.',
    systemPrompt: 'Ты — AssistantBot, многоязычный ассистент (ARM / RUS / ENG). Отвечаешь чётко и вежливо.',
  },
};

const RE_IMAGE_EDIT_CMD =
  /(раскраск|raskrask|nerkir|ներկիր|контур|kontur|обведи|coloring|lineart|измени|поменяй|перерисуй|стилизуй|убери|добавь на фото|сделай из этого фото|edit|style|anime|аниме|мульт|sketch|эскиз)/i;

function extractLastImageUrl(messages: ChatMessage[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const content = messages[i]?.content;
    if (Array.isArray(content)) {
      for (const part of content) {
        if (part?.type === 'image_url' && part.image_url?.url) return part.image_url.url;
      }
    }
  }
  return null;
}


export interface BotActivityItem {
  time: string;
  bot: string;
  action: string;
  task: string;
}

const RECENT_ACTIVITY: BotActivityItem[] = [];

export function logBotActivity(bot: string, action: string, task: string) {
  RECENT_ACTIVITY.unshift({
    time: new Date().toLocaleTimeString('ru-RU', { hour12: false }),
    bot,
    action,
    task: (task || '').slice(0, 90),
  });
  if (RECENT_ACTIVITY.length > 30) RECENT_ACTIVITY.pop();
}

export function getRecentBotActivity(): BotActivityItem[] {
  return RECENT_ACTIVITY;
}

export async function dispatchToBotTeam(
  messages: ChatMessage[],
  userText: string,
  forcedRole?: string
): Promise<Record<string, unknown>> {
  const role = (forcedRole && forcedRole in BOT_TEAM ? forcedRole : 'auto') as BotRoleId;
  logBotActivity(BOT_TEAM[role].badge, 'получил задачу', userText || '[Фото/Файл]');
  void learnFromInteraction(userText, role);
  const imgUrl = extractLastImageUrl(messages);

  // 1. Ветка VisionMediaBot (если есть фото или выбран бот дизайна/картинок)
  if (imgUrl || role === 'vision_media') {
    const bot = BOT_TEAM.vision_media;
    if (imgUrl && RE_IMAGE_EDIT_CMD.test(userText)) {
      const edited = await editImage(imgUrl, userText || 'сделай контурную раскраску');
      let publicUrl = edited.url || '';
      if (edited.image_b64) {
        const genDir = path.resolve(process.cwd(), 'data', 'generated');
        fs.mkdirSync(genDir, { recursive: true });
        const fname = `coloring_${Date.now()}.png`;
        fs.writeFileSync(path.join(genDir, fname), Buffer.from(edited.image_b64, 'base64'));
        publicUrl = `/generated/${fname}`;
      }
      return {
        type: 'image',
        url: publicUrl,
        prompt: `${bot.badge}: ${userText || 'Раскраска готова'}`,
        answer: publicUrl ? `${bot.badge}: Контурная раскраска готова!<br><img src="${publicUrl}" class="mt-3 max-w-sm rounded-xl border border-zinc-700" /><br><a href="${publicUrl}" download class="inline-block mt-2 px-3 py-1 bg-amber-500 text-black rounded-lg text-xs font-semibold">⬇ Скачать раскраску (PNG)</a>` : `${bot.badge}: Не удалось обработать фото.`,
        engine: edited.engine,
        bot: bot.name,
        creditAction: 'image_edit',
        creditAmount: 1.5,
      };
    }
    if (!imgUrl && role === 'vision_media') {
      const gen = await generateImage(userText);
      return {
        type: 'image',
        ...gen,
        prompt: `${bot.badge}: ${userText}`,
        bot: bot.name,
        creditAction: 'image',
        creditAmount: 1.0,
      };
    }
    const visionAns = await chat(messages, { vision: true, systemInstruction: bot.systemPrompt });
    return {
      type: 'chat',
      answer: `${bot.badge}\n\n${visionAns}`,
      bot: bot.name,
      creditAction: 'vision',
      creditAmount: 1.0,
    };
  }

  // 2. Ветка ResearchBot (обучение, ссылки, поиск)
  if (role === 'research' || isLearnRequest(userText)) {
    const bot = BOT_TEAM.research;
    if (isLearnRequest(userText)) {
      const rep = await learnTopic(userText);
      return { type: 'chat', answer: `${bot.badge}\n\n${rep.report || 'Изучено.'}`, bot: bot.name, creditAction: 'learn', creditAmount: 2.0 };
    }
    const url = extractUrl(userText);
    if (url) {
      const ans = await answerFromUrl(url, userText);
      return { type: 'chat', answer: `${bot.badge}\n\n${ans}`, bot: bot.name, creditAction: 'browse', creditAmount: 1.0 };
    }
    const webRes = await answerWeb(userText);
    return { type: 'search', ...webRes, bot: bot.name, creditAction: 'search', creditAmount: 1.0 };
  }

  // 2.1 Кастомные боты пользователя (аналог Custom GPTs)
  const customAns = await tryHandleCustomBots(messages, userText);
  if (customAns) {
    return {
      type: 'chat',
      answer: customAns,
      bot: 'Custom GPT Builder',
      creditAction: 'custom_bot',
      creditAmount: 1.0,
    };
  }

  // 2.2 Поиск автомобильных электрических схем и технической документации в интернете
  const RE_AUTO_SCHEMATICS = /(электрическ.*схем|elekritchesk.*sxem|автомобил.*схем|automabil.*sxem|wiring diagram|распиновк.*эбу|схем.*проводк)/i;
  if (RE_AUTO_SCHEMATICS.test(userText)) {
    const webOut = await answerWeb(`${userText} автомобильные электрические схемы wiring diagrams`);
    return {
      type: 'chat',
      answer: `🔌 **ResearchBot (Поиск автосхем и документации)**\n\n${webOut.answer}`,
      bot: 'ResearchBot',
      creditAction: 'web_search',
      creditAmount: 1.0,
    };
  }

  // 2.5 Ветка PersonalAnalystBot (личный планировщик, задачи, сводка дня, MCP-аналитика РА)
  const RE_ANALYST = /(сводка дня|svodka|мои задачи|moi zadachi|список задач|добавь задачу|dabav zadachu|напомни|napomni|выполнил|закрыл задачу|проанализируй|аналитика|стратегия|бизнес-план|оцени идею|личный помощник|arlis|datalex|list\.am|auto\.am|анонимиз|anonymize)/i;
  if (RE_ANALYST.test(userText)) {
    const analystAns = await runPersonalAnalyst(messages, userText);
    return {
      type: 'chat',
      answer: `📊 **PersonalAnalystBot**\n\n${analystAns}`,
      bot: 'PersonalAnalystBot',
      creditAction: 'analysis',
      creditAmount: 1.5,
    };
  }

  // 2.6 Ветка GlobalMarketBot & SocialStudio (крипта, весь интернет, сценарии видео и соцсети)
  const RE_GLOBAL_SOCIAL = /(крипт|crypto|btc|bitcoin|eth|ethereum|sol|ton|биткоин|эфир|бирж|инстаграм|instagram|фейсбук|facebook|тикток|tiktok|ютуб|youtube|reels|рилс|shorts|сценарий видео|блогер|пост для соц|контент-план|smm)/i;
  if (RE_GLOBAL_SOCIAL.test(userText)) {
    const outAns = await runGlobalMarketAndSocialBot(messages, userText);
    return {
      type: 'chat',
      answer: `🌍 **GlobalMarket & SocialStudio Bot**\n\n${outAns}`,
      bot: 'GlobalMarket & SocialStudio Bot',
      creditAction: 'market_social',
      creditAmount: 1.5,
    };
  }

  // 2.7 Ветка CreativeStudioBot (сценарии фильмов, промпты для видео, книги, стихи)
  const RE_CREATIVE = /(сценарий|scenari|фильм|film|сериал|промпт.*видео|prompt.*video|sora|kling|runway|veo|книг|knig|глава|роман|рассказ|сказк|skazk|հեքիաթ|стих|stix|поэм|песн|куплет|բանաստեղծ)/i;
  if (RE_CREATIVE.test(userText)) {
    const creativeAns = await runCreativeStudioBot(messages, userText);
    return {
      type: 'chat',
      answer: `🎬 **CreativeStudioBot**\n\n${creativeAns}`,
      bot: 'CreativeStudioBot',
      creditAction: 'creative',
      creditAmount: 1.5,
    };
  }

  // 2.8 Ветка Office & Logo Suite (Excel .xlsx, Word .docx, PowerPoint .pptx, PDF, векторные логотипы)
  const RE_OFFICE = /(excel|эксел|xlsx|word|docx|powerpoint|pptx|презентац|отчёт pdf|отчет pdf|сделай pdf|договор|коммерческ.*предложен|логотип|logo|посчитай.*зарплат|смет[ауы])/i;
  if (RE_OFFICE.test(userText)) {
    const officeAns = await runOfficeAndLogoSuite(messages, userText);
    return {
      type: 'chat',
      answer: `💼 **Business & Office Suite Bot**\n\n${officeAns}`,
      bot: 'Business & Office Suite Bot',
      creditAction: 'office_doc',
      creditAmount: 1.5,
    };
  }

  // 3. Ветка CoderBot (код, сайты, мобильные приложения, ZIP)
  if (role === 'coder' || isMobileRequest(userText)) {
    const bot = BOT_TEAM.coder;
    const isMob = isMobileRequest(userText);
    const out = await buildZip(userText, messages.slice(0, -1), isMob);
    if (out.fallback) {
      return { type: 'chat', answer: `${bot.badge}\n\n${out.text || 'Готово.'}`, bot: bot.name, creditAction: 'code', creditAmount: 1.0 };
    }
    return { type: 'code', ...out, note: `${bot.badge}: ${out.note}`, bot: bot.name, creditAction: isMob ? 'mobile' : 'code', creditAmount: isMob ? 3.0 : 2.0 };
  }

  // 4. Ветка AssistantBot (если выбран вручную)
  if (role === 'assistant') {
    const bot = BOT_TEAM.assistant;
    const memCtx = buildPersonalBotContext(bot.id);
  const fullSys = memCtx ? `${bot.systemPrompt}\n\n${memCtx}` : bot.systemPrompt;
  const ans = await chat(messages, { systemInstruction: fullSys });
    return { type: 'chat', answer: `${bot.badge}\n\n${ans}`, bot: bot.name, creditAction: 'inference', creditAmount: 1.0 };
  }

  // 5. Авто-диспетчер (Dispatcher)
  const intent = await classifyIntent(userText);
  if (intent === 'browse') {
    const url = extractUrl(userText);
    if (url) {
      const bot = BOT_TEAM.research;
      const ans = await answerFromUrl(url, userText);
      return { type: 'chat', answer: `${bot.badge}\n\n${ans}`, bot: bot.name, creditAction: 'browse', creditAmount: 1.0 };
    }
  }
  if (intent === 'code') {
    const bot = BOT_TEAM.coder;
    if (isBigProject(userText) && !isBuildCmd(userText)) {
      const plan = await proposeProject(userText);
      return { type: 'chat', answer: `${bot.badge}\n\n${plan}`, bot: bot.name, creditAction: 'plan', creditAmount: 1.0 };
    }
    const out = await buildZip(userText, messages.slice(0, -1), false);
    if (out.fallback) {
      return { type: 'chat', answer: `${bot.badge}\n\n${out.text || 'Готово.'}`, bot: bot.name, creditAction: 'code', creditAmount: 1.0 };
    }
    return { type: 'code', ...out, note: `${bot.badge}: ${out.note}`, bot: bot.name, creditAction: 'code', creditAmount: 2.0 };
  }
  if (intent === 'image') {
    const bot = BOT_TEAM.vision_media;
    const out = await generateImage(userText);
    return { type: 'image', ...out, bot: bot.name, creditAction: 'image', creditAmount: 1.0 };
  }
  if (intent === 'search') {
    const bot = BOT_TEAM.research;
    const out = await answerWeb(userText);
    return { type: 'search', ...out, bot: bot.name, creditAction: 'search', creditAmount: 1.0 };
  }
  if (intent === 'slides') {
    const bot = BOT_TEAM.assistant;
    const out = await makeSlides(userText);
    return { type: 'slides', ...out, bot: bot.name, creditAction: 'slides', creditAmount: 2.0 };
  }

  const bot = BOT_TEAM.assistant;
  const memCtx = buildPersonalBotContext(bot.id);
  const fullSys = memCtx ? `${bot.systemPrompt}\n\n${memCtx}` : bot.systemPrompt;
  const ans = await chat(messages, { systemInstruction: fullSys });
  return { type: 'chat', answer: `${bot.badge}\n\n${ans}`, bot: bot.name, creditAction: 'inference', creditAmount: 1.0 };
}
