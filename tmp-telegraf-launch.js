require('dotenv').config({ path: './config/.env' });
const { Telegraf } = require('telegraf');
const bot = new Telegraf(process.env.TELEGRAM_BOT_TOKEN);
bot.start((ctx) => ctx.reply('pong-start'));
bot.command('status', (ctx) => ctx.reply('pong-status'));
bot.catch((e) => console.error('BOTERR', e.message));
bot.launch().then(() => console.log('LAUNCHED')).catch((e) => console.error('LAUNCHERR', e.message));
setTimeout(() => {}, 10 * 60 * 1000);
