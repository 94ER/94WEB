require('dotenv').config({ path: './config/.env' });
const { Telegraf } = require('telegraf');
const bot = new Telegraf(process.env.TELEGRAM_BOT_TOKEN);
bot.telegram.getMe().then((x) => { console.log(JSON.stringify(x)); process.exit(0); }).catch((e) => { console.error(e); process.exit(1); });
