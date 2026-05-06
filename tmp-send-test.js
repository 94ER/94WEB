require('dotenv').config({ path: './config/.env' });
const fs = require('fs');
const session = JSON.parse(fs.readFileSync('./runtime/state/chat-session.json', 'utf8'));
(async () => {
  const body = new URLSearchParams({ chat_id: String(session.chatId), text: '原生輪詢 gateway 已啟動，請現在重新發 /status 測試。' });
  const res = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: 'POST', body });
  const json = await res.json();
  console.log(JSON.stringify(json));
})();
