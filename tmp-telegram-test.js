require('dotenv').config({ path: './config/.env' });
(async () => {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const url = `https://api.telegram.org/bot${token}/getMe`;
  const res = await fetch(url);
  const text = await res.text();
  console.log(text);
})();
