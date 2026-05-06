const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const express = require('express');
require('dotenv').config({ path: path.join(__dirname, '..', 'config', '.env') });

const root = path.join(__dirname, '..');
const dashboardPath = path.join(root, 'dashboard', 'status.json');
const sessionPath = path.join(root, 'runtime', 'state', 'chat-session.json');
const offsetPath = path.join(root, 'runtime', 'state', 'telegram-offset.json');
const powershell = 'powershell.exe';

function ensureDir(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

function loadJson(filePath, fallback) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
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

function formatTaskReply(rawOutput) {
  try {
    const data = JSON.parse(rawOutput);
    const lines = [
      `task accepted`,
      `taskId: ${data.taskId}`,
      `status: ${data.status}`,
      `brain: ${data.brain?.provider || 'unknown'} / ${data.brain?.model || 'unknown'}`,
      `branch: ${data.branchName || 'n/a'}`,
      `next: ${data.pendingConfirmation || 'none'}`
    ];
    return lines.join('\n');
  } catch {
    return rawOutput || 'task accepted';
  }
}

function formatConfirmReply(rawOutput) {
  try {
    const data = JSON.parse(rawOutput);
    const lines = [
      `task updated`,
      `taskId: ${data.taskId}`,
      `status: ${data.status}`,
      `progress: ${data.progress}%`,
      `next: ${data.pendingConfirmation || 'none'}`
    ];
    return lines.join('\n');
  } catch {
    return rawOutput || 'confirmation processed';
  }
}

async function telegramApi(method, params = {}, usePost = false) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const url = `https://api.telegram.org/bot${token}/${method}`;

  if (usePost) {
    const body = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null) {
        body.append(key, String(value));
      }
    }
    const res = await fetch(url, { method: 'POST', body });
    const json = await res.json();
    if (!json.ok) {
      throw new Error(json.description || `${method} failed`);
    }
    return json.result;
  }

  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) {
      qs.append(key, String(value));
    }
  }
  const res = await fetch(qs.size ? `${url}?${qs.toString()}` : url);
  const json = await res.json();
  if (!json.ok) {
    throw new Error(json.description || `${method} failed`);
  }
  return json.result;
}

async function sendTelegramMessage(chatId, text) {
  return telegramApi('sendMessage', { chat_id: chatId, text }, true);
}

function getLastOffset() {
  const data = loadJson(offsetPath, { updateId: 0 });
  return Number(data.updateId || 0);
}

function setLastOffset(updateId) {
  saveJson(offsetPath, { updateId });
}

async function handleTelegramMessage(message) {
  const text = (message.text || '').trim();
  if (!text) {
    return;
  }

  saveJson(sessionPath, { provider: 'telegram', chatId: String(message.chat.id) });

  if (text === '/start') {
    await sendTelegramMessage(
      message.chat.id,
      'Hermes gateway is online. Send plain text to create a task, /status for dashboard, or /confirm <taskId> <git push|merge>.'
    );
    return;
  }

  if (text === '/status') {
    await runScript('heartbeat.ps1');
    await sendTelegramMessage(message.chat.id, formatStatus());
    return;
  }

  if (text.startsWith('/confirm')) {
    const parts = text.split(/\s+/).slice(1);
    if (parts.length === 0) {
      await sendTelegramMessage(message.chat.id, 'Usage: /confirm <taskId> [git push|merge]');
      return;
    }
    const taskId = parts[0];
    const action = parts.slice(1).join(' ') || 'git push';
    await sendTelegramMessage(message.chat.id, `processing confirm: ${taskId} / ${action}`);
    try {
      const output = await runScript('confirm-task.ps1', ['-TaskId', taskId, '-Action', action]);
      await runScript('heartbeat.ps1');
      await sendTelegramMessage(message.chat.id, formatConfirmReply(output));
    } catch (error) {
      await sendTelegramMessage(message.chat.id, `confirm failed: ${error.message}`);
    }
    return;
  }

  try {
    await sendTelegramMessage(message.chat.id, 'processing task...');
    const output = await runScript('invoke-task.ps1', ['-UserInput', text]);
    await runScript('heartbeat.ps1');
    await sendTelegramMessage(message.chat.id, formatTaskReply(output));
  } catch (error) {
    await sendTelegramMessage(message.chat.id, `task failed: ${error.message}`);
  }
}

async function pollTelegram() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    console.log('TELEGRAM_BOT_TOKEN is missing. Dashboard is running, chat gateway is idle.');
    return;
  }

  const me = await telegramApi('getMe');
  console.log(`telegram polling started for @${me.username}`);

  while (true) {
    try {
      const offset = getLastOffset() + 1;
      const updates = await telegramApi('getUpdates', { offset, timeout: 25 });
      for (const update of updates) {
        setLastOffset(update.update_id);
        if (update.message) {
          try {
            await handleTelegramMessage(update.message);
          } catch (error) {
            console.error('handle message error', error.message);
            if (update.message.chat && update.message.chat.id) {
              try {
                await sendTelegramMessage(update.message.chat.id, `gateway error: ${error.message}`);
              } catch (sendError) {
                console.error('send error notice failed', sendError.message);
              }
            }
          }
        }
      }
    } catch (error) {
      console.error('telegram polling error', error.message);
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}

const app = express();
app.get('/health', (_req, res) => res.json({ ok: true }));
app.get('/status', (_req, res) => res.json(loadJson(dashboardPath, { system: 'idle', activeTasks: [], lastHeartbeat: null })));

const port = Number(process.env.DASHBOARD_PORT || 3010);
app.listen(port, () => {
  console.log(`dashboard listening on http://localhost:${port}`);
});

const intervalMs = 5 * 60 * 1000;
setInterval(async () => {
  const session = loadJson(sessionPath, null);
  if (!session || !session.chatId) {
    return;
  }
  try {
    await runScript('heartbeat.ps1');
    await sendTelegramMessage(session.chatId, formatStatus());
  } catch (error) {
    console.error('heartbeat send failed', error.message);
  }
}, intervalMs);

pollTelegram().catch((error) => {
  console.error('telegram gateway fatal', error.message);
  process.exit(1);
});
