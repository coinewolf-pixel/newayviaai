import { chat, type ChatMessage } from './ai.ts';
import { editImage } from './media.ts';

export type BotRoleId = 'dispatcher' | 'coder' | 'vision_media' | 'research' | 'assistant';

export interface BotAgentProfile {
  id: BotRoleId;
  name: string;
  model: string;
  description: string;
  systemPrompt: string;
}

export const BOT_TEAM: Record<BotRoleId, BotAgentProfile> = {
  dispatcher: {
    id: 'dispatcher',
    name: 'Бот-Диспетчер (Dispatcher)',
    model: 'qwen2.5:3b',
    description: 'За доли секунды определяет нужного бота и распределяет сложные задачи по команде.',
    systemPrompt: 'Ты — Бот-Диспетчер Ayvia AI. Быстро распределяй задачи между специалистами: CoderBot, VisionMediaBot, ResearchBot или AssistantBot.',
  },
  coder: {
    id: 'coder',
    name: 'Бот-Архитектор и Кодер (CoderBot)',
    model: 'qwen2.5-coder:7b',
    description: 'Создаёт сайты, SaaS, CRM, мобильные приложения и собирает ZIP + cloudflare_dist/.',
    systemPrompt: 'Ты — CoderBot, Senior Full-Stack архитектор и UI/UX-дизайнер. Пишешь чистый, модульный, готовый к запуску код без заглушек.',
  },
  vision_media: {
    id: 'vision_media',
    name: 'Бот-Дизайнер и Фото-студия (VisionMediaBot)',
    model: 'qwen2.5vl:7b + ComfyUI',
    description: 'Генерация изображений, анализ фото и контурные раскраски (ControlNet Lineart) без искажения лица и тела.',
    systemPrompt: 'Ты — VisionMediaBot, визуальный эксперт и AI-художник. Анализируешь изображения и управляешь генерацией в ComfyUI.',
  },
  research: {
    id: 'research',
    name: 'Бот-Исследователь и Веб-агент (ResearchBot)',
    model: 'Playwright + DuckDuckGo',
    description: 'Автономно изучает сайты, собирает свежие данные и пополняет базу знаний SQLite.',
    systemPrompt: 'Ты — ResearchBot, автономный веб-аналитик. Собираешь факты из интернета и формируешь структурированные инженерные конспекты.',
  },
  assistant: {
    id: 'assistant',
    name: 'Бот-Аналитик и Переводчик (AssistantBot)',
    model: 'qwen2.5 + Piper TTS',
    description: 'Ведёт диалог, переводит на армянский/русский/английский, озвучивает ответы и готовит презентации.',
    systemPrompt: 'Ты — AssistantBot, многоязычный аналитик и переводчик (ARM / RUS / ENG). Отвечаешь чётко, вежливо и по делу.',
  },
};

const RE_IMAGE_EDIT_CMD =
  /(раскраск|raskrask|nerkir|ներկիր|контур|kontur|обведи|coloring|lineart|измени|поменяй|перерисуй|стилизуй|убери|добавь на фото|сделай из этого фото|edit|style|anime|аниме|мульт|sketch|эскиз)/i;

function extractLastImageUrl(messages: ChatMessage[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const content = messages[i]?.content;
    if (Array.isArray(content)) {
      for (const part of content) {
        if (part?.type === 'image_url' && part.image_url?.url) {
          return part.image_url.url;
        }
      }
    }
  }
  return null;
}

export async function handleVisionMediaBot(messages: ChatMessage[], userText: string) {
  const imgUrl = extractLastImageUrl(messages);
  if (imgUrl && RE_IMAGE_EDIT_CMD.test(userText)) {
    const edited = await editImage(imgUrl, userText);
    return { bot: BOT_TEAM.vision_media.name, mode: 'image_edit' as const, imageResult: edited };
  }
  const answer = await chat(messages, {
    vision: true,
    systemInstruction: BOT_TEAM.vision_media.systemPrompt,
  });
  return { bot: BOT_TEAM.vision_media.name, mode: 'vision_chat' as const, answer };
}
