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
    `目前系統：${dashboard.system}`,
    `活躍任務：${dashboard.activeTasks.length}`,
    `最後心跳：${dashboard.lastHeartbeat || 'n/a'}`
  ];
  for (const task of dashboard.activeTasks.slice(0, 5)) {
    lines.push(`- ${task.taskId} | ${task.status} | ${task.progress}% | 下一步：${task.pendingConfirmation || 'none'}`);
  }
  return lines.join('\n');
}

function listPendingTasks() {
  const stateDir = path.join(root, 'runtime', 'state');
  const items = fs.existsSync(stateDir)
    ? fs.readdirSync(stateDir)
        .filter((name) => name.endsWith('.json') && name !== 'chat-session.json' && name !== 'telegram-offset.json')
        .map((name) => loadJson(path.join(stateDir, name), null))
        .filter((item) => item && item.taskId && item.status === 'awaiting_user_confirmation')
    : [];

  if (items.length === 0) {
    return '目前沒有待確認任務。';
  }

  const lines = ['待確認任務：'];
  for (const task of items.slice(0, 10)) {
    lines.push(`- ${task.taskId} | ${task.pendingConfirmation || 'none'} | ${summarizeText(task.userInput, 60)}`);
    lines.push(`  指令：/confirm ${task.taskId}`);
  }
  return lines.join('\n');
}

function summarizeText(text, max = 220) {
  if (!text) return 'n/a';
  const oneLine = String(text).replace(/\s+/g, ' ').trim();
  return oneLine.length > max ? `${oneLine.slice(0, max)}...` : oneLine;
}

function formatTaskReply(rawOutput) {
  try {
    const data = JSON.parse(rawOutput);
    const lines = [
      '已收到你的需求並建立任務。',
      `你的訊息：${summarizeText(data.userInput, 160)}`,
      `taskId：${data.taskId}`,
      `目前狀態：${data.status}`,
      `大腦模型：${data.brain?.provider || 'unknown'} / ${data.brain?.model || 'unknown'}`,
      `分析摘要：${summarizeText(data.analysis?.summary || data.plan?.summary || 'n/a')}`,
      `工作分支：${data.branchName || 'n/a'}`,
      `下一步：${data.pendingConfirmation || 'none'}`
    ];
    if (data.pendingConfirmation) {
      lines.push(`請直接回覆：/confirm ${data.taskId}`);
    }
    return lines.join('\n');
  } catch {
    return rawOutput || '已收到任務。';
  }
}

function formatConfirmReply(rawOutput) {
  try {
    const data = JSON.parse(rawOutput);
    const lines = [
      '任務狀態已更新。',
      `taskId：${data.taskId}`,
      `目前狀態：${data.status}`,
      `進度：${data.progress}%`,
      `下一步：${data.pendingConfirmation || 'none'}`
    ];
    if (data.pendingConfirmation) {
      lines.push(`如要繼續，請輸入：/confirm ${data.taskId}`);
    }
    if (data.status === 'archived') {
      lines.push('這筆任務已完成並歸檔。');
    }
    return lines.join('\n');
  } catch {
    return rawOutput || '確認已處理。';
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
      'Hermes 已上線。直接用自然語言發需求給我即可，我會回覆任務內容、處理狀態與下一步。可使用 /status 查看系統、/pending 查看待確認任務、/confirm <taskId> 繼續下一步。'
    );
    return;
  }

  if (text === '/status') {
    await runScript('heartbeat.ps1');
    await sendTelegramMessage(message.chat.id, formatStatus());
    return;
  }

  if (text === '/pending') {
    await sendTelegramMessage(message.chat.id, listPendingTasks());
    return;
  }

  if (text.startsWith('/confirm')) {
    const parts = text.split(/\s+/).slice(1);
    if (parts.length === 0) {
      await sendTelegramMessage(message.chat.id, '用法：/confirm <taskId> [git push|merge]\n也可直接輸入：/confirm <taskId>');
      return;
    }
    const taskId = parts[0];
    const action = parts.slice(1).join(' ') || 'auto';
    await sendTelegramMessage(message.chat.id, `已收到確認指令，正在處理。\ntaskId：${taskId}\naction：${action}`);
    try {
      const output = await runScript('confirm-task.ps1', ['-TaskId', taskId, '-Action', action]);
      await runScript('heartbeat.ps1');
      await sendTelegramMessage(message.chat.id, formatConfirmReply(output));
    } catch (error) {
      await sendTelegramMessage(message.chat.id, `確認失敗：${error.message}`);
    }
    return;
  }

  try {
    await sendTelegramMessage(message.chat.id, `已收到你的需求，正在交給 Hermes 與 Brain 分析。\n你的訊息：${summarizeText(text, 160)}`);
    const output = await runScript('invoke-task.ps1', ['-UserInput', text]);
    await runScript('heartbeat.ps1');
    await sendTelegramMessage(message.chat.id, formatTaskReply(output));
  } catch (error) {
    await sendTelegramMessage(message.chat.id, `任務處理失敗：${error.message}`);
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
                await sendTelegramMessage(update.message.chat.id, `gateway 錯誤：${error.message}`);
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
