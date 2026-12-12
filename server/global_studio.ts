import { chat, type ChatMessage } from './ai.ts';
import { answerWeb } from './web.ts';

// 1. Живые котировки криптовалют и глобального рынка (бесплатный публичный API CoinGecko)
export async function fetchCryptoMarketSnapshot(coins = ['bitcoin', 'ethereum', 'solana', 'toncoin', 'ripple']) {
  try {
    const url = `https://coingecko.com{coins.join(',')}&vs_currencies=usd&include_24hr_change=true`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = (await resp.json()) as Record<string, { usd?: number; usd_24h_change?: number }>;
    const lines = Object.entries(data).map(([id, info]) => {
      const price = info.usd ?? 0;
      const chg = (info.usd_24h_change ?? 0).toFixed(2);
      const sign = Number(chg) >= 0 ? '+' : '';
      return `- **${id.toUpperCase()}**: $${price.toLocaleString('en-US')} (${sign}${chg}% за 24ч)`;
    });
    return lines.join('\n');
  } catch {
    return '';
  }
}

export async function runGlobalMarketAndSocialBot(messages: ChatMessage[], userText: string): Promise<string> {
  const low = (userText || '').toLowerCase();

  // А) Запрос по криптовалютам, курсам, трейдингу или мировым рынкам
  if (/(крипт|crypto|btc|bitcoin|eth|ethereum|sol|ton|биткоин|эфир|курс|бирж|акци|трейдинг|рынок)/i.test(low)) {
    const [prices, webNews] = await Promise.all([
      fetchCryptoMarketSnapshot(),
      answerWeb(`${userText} crypto market news analysis`),
    ]);
    const analysis = await chat(
      [
        {
          role: 'user',
          content:
            `Пользователь спрашивает: ${userText}\n\n` +
            (prices ? `Актуальные котировки сейчас:\n${prices}\n\n` : '') +
            `Свежие данные из интернета:\n${webNews.answer}\n\n` +
            `Дай чёткий аналитический обзор рынка, трендов и рисков на языке пользователя.`,
        },
      ],
      { systemInstruction: 'Ты — GlobalMarketBot, профессиональный аналитик криптовалют и мировых рынков.' }
    );
    return (prices ? `📉 **Текущие котировки:**\n${prices}\n\n` : '') + analysis;
  }

  // Б) Создание контента для соцсетей, видео-блогеров, Reels, Shorts, Instagram, Facebook
  const socialPrompt =
    'Ты — SocialMedia & VideoProducer Bot (продюсер блогеров и SMM-стратег для Instagram, Facebook, YouTube, TikTok). ' +
    'Ты создаёшь готовые к публикации посты, цепляющие заголовки (хуки), сценарии для Reels/Shorts/YouTube с таймингом кадров, хэштеги и промпты для генерации обложек/видео. ' +
    'Отвечай структурированно и на языке пользователя.';

  return await chat(messages, { systemInstruction: socialPrompt });
}
