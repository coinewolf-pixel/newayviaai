import { dispatchToBotTeam } from './agents_hub.ts';

let tgPollingActive = false;
let lastUpdateId = 0;

// 1. Автоподключение Telegram-бота (если в .env указан TELEGRAM_BOT_TOKEN)
export function startTelegramBridge(): void {
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  if (!token || tgPollingActive) return;
  tgPollingActive = true;

  const apiBase = `https://telegram.org{token}`;
  const poll = async () => {
    while (tgPollingActive) {
      try {
        const res = await fetch(`${apiBase}/getUpdates?timeout=25&offset=${lastUpdateId + 1}`, {
          signal: AbortSignal.timeout(30000),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          result?: Array<{ update_id: number; message?: { chat: { id: number }; text?: string } }>;
        };
        for (const upd of data.result || []) {
          lastUpdateId = upd.update_id;
          const chatId = upd.message?.chat?.id;
          const text = (upd.message?.text || '').trim();
          if (!chatId || !text) continue;

          const botReply = await dispatchToBotTeam([{ role: 'user', content: text }], text, 'auto');
          const cleanText = String(botReply.answer || 'Готово').replace(/<[^>]+>/g, '').slice(0, 4000);

          await fetch(`${apiBase}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: chatId, text: cleanText }),
          });
        }
      } catch {
        await new Promise((r) => setTimeout(r, 4000));
      }
    }
  };
  void poll();
}

export function getConnectedServicesStatus() {
  return {
    github_auto_sync: true,
    telegram_bot: Boolean((process.env.TELEGRAM_BOT_TOKEN || '').trim()),
    google_services_webhook: Boolean((process.env.GOOGLE_WEBHOOK_URL || '').trim()),
    live_browser_vnc: true,
  };
}
