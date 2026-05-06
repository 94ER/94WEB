const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const express = require('express');
const { Telegraf } = require('telegraf');
require('dotenv').config({ path: path.join(__dirname, '..', 'config', '.env') });

const root = path.join(__dirname, '..');
const dashboardPath = path.join(root, 'dashboard', 'status.json');
const sessionPath = path.join(root, 'runtime', 'state', 'chat-session.json');
const powershell = 'powershell.exe';

function ensureDir(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

function loadJson(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function saveJson(filePath, data) {
  ensureDir(filePath);
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
}

function runScript(scriptName, args = []) {
  return new Promise((resolve, reject) => {
    const scriptPath = path.join(root, 'scripts', scriptName);
    const allArgs = ['-ExecutionPolicy', 'Bypass', '-File', scriptPath, ...args];
    execFile(powershell, allArgs, { cwd: root, maxBuffer: 1024 * 1024 * 10 }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(stderr || stdout || error.message));
        return;
      }
      resolve(stdout.trim());
    });
  });
}

function formatStatus() {
  const dashboard = loadJson(dashboardPath, { system: 'idle', activeTasks: [], lastHeartbeat: null });
  const lines = [
    `system: ${dashboard.system}`,
    `active tasks: ${dashboard.activeTasks.length}`,
    `last heartbeat: ${dashboard.lastHeartbeat || 'n/a'}`
  ];
  for (const task of dashboard.activeTasks.slice(0, 5)) {
    lines.push(`- ${task.taskId} | ${task.status} | ${task.progress}% | ${task.pendingConfirmation || 'none'}`);
  }
  return lines.join('\n');
}

const app = express();
app.get('/health', (_req, res) => res.json({ ok: true }));
app.get('/status', (_req, res) => res.json(loadJson(dashboardPath, { system: 'idle', activeTasks: [], lastHeartbeat: null })));

const port = Number(process.env.DASHBOARD_PORT || 3010);
app.listen(port, () => {
  console.log(`dashboard listening on http://localhost:${port}`);
});

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) {
  console.log('TELEGRAM_BOT_TOKEN is missing. Dashboard is running, chat gateway is idle.');
  process.exitCode = 0;
} else {
  const bot = new Telegraf(token);

  bot.start(async (ctx) => {
    saveJson(sessionPath, { provider: 'telegram', chatId: String(ctx.chat.id) });
    await ctx.reply('Hermes gateway is online. Send plain text to create a task, /status for dashboard, or /confirm <taskId> <git push|merge>.');
  });

  bot.command('status', async (ctx) => {
    await runScript('heartbeat.ps1');
    await ctx.reply(formatStatus());
  });

  bot.command('confirm', async (ctx) => {
    const parts = ctx.message.text.split(/\s+/).slice(1);
    if (parts.length === 0) {
      await ctx.reply('Usage: /confirm <taskId> [git push|merge]');
      return;
    }
    const taskId = parts[0];
    const action = parts.slice(1).join(' ') || 'git push';
    try {
      const output = await runScript('confirm-task.ps1', ['-TaskId', taskId, '-Action', action]);
      await runScript('heartbeat.ps1');
      await ctx.reply(output || `confirmed ${taskId} ${action}`);
    } catch (error) {
      await ctx.reply(`confirm failed: ${error.message}`);
    }
  });

  bot.on('text', async (ctx) => {
    const text = ctx.message.text.trim();
    if (!text || text.startsWith('/')) {
      return;
    }
    saveJson(sessionPath, { provider: 'telegram', chatId: String(ctx.chat.id) });
    try {
      const output = await runScript('invoke-task.ps1', ['-UserInput', text]);
      await runScript('heartbeat.ps1');
      await ctx.reply(output || 'task accepted');
    } catch (error) {
      await ctx.reply(`task failed: ${error.message}`);
    }
  });

  const intervalMs = 5 * 60 * 1000;
  setInterval(async () => {
    const session = loadJson(sessionPath, null);
    if (!session || !session.chatId) {
      return;
    }
    try {
      await runScript('heartbeat.ps1');
      await bot.telegram.sendMessage(session.chatId, formatStatus());
    } catch (error) {
      console.error('heartbeat send failed', error.message);
    }
  }, intervalMs);

  bot.launch().then(() => {
    console.log('telegram gateway started');
  });

  process.once('SIGINT', () => bot.stop('SIGINT'));
  process.once('SIGTERM', () => bot.stop('SIGTERM'));
}
