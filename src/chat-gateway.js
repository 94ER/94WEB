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
  fs.writeFileSync(filePath, `\uFEFF${JSON.stringify(data, null, 2)}`);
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

function summarizeText(text, max = 220) {
  if (!text) return 'n/a';
  const oneLine = String(text).replace(/\s+/g, ' ').trim();
  return oneLine.length > max ? `${oneLine.slice(0, max)}...` : oneLine;
}

function getNowIso() {
  return new Date().toISOString();
}

function getTaskStateDir() {
  return path.join(root, 'runtime', 'state');
}

function getAllTaskStates() {
  const stateDir = getTaskStateDir();
  return fs.existsSync(stateDir)
    ? fs.readdirSync(stateDir)
        .filter((name) => name.endsWith('.json') && name !== 'chat-session.json' && name !== 'telegram-offset.json')
        .map((name) => loadJson(path.join(stateDir, name), null))
        .filter((item) => item && item.taskId)
    : [];
}

function hasFutureReminder(task) {
  if (!task?.remindAt) {
    return false;
  }
  const remindAtMs = Date.parse(task.remindAt);
  return Number.isFinite(remindAtMs) && remindAtMs > Date.now();
}

function getPendingTasks(options = {}) {
  const { includeDeferred = false } = options;
  return getAllTaskStates().filter((item) => {
    if (!item || item.status !== 'awaiting_user_confirmation') {
      return false;
    }
    if (includeDeferred) {
      return true;
    }
    return !hasFutureReminder(item);
  });
}

function updateTaskState(taskId, updater) {
  const filePath = path.join(getTaskStateDir(), `${taskId}.json`);
  const task = loadJson(filePath, null);
  if (!task) {
    return null;
  }
  updater(task);
  if (!task.updatedAt) {
    task.updatedAt = getNowIso();
  }
  saveJson(filePath, task);
  return task;
}

function clearTaskReminder(taskId) {
  return updateTaskState(taskId, (task) => {
    delete task.remindAt;
    delete task.remindMinutes;
    delete task.lastReminderAt;
    task.updatedAt = getNowIso();
  });
}

function deferTask(taskId, minutes = 30) {
  return updateTaskState(taskId, (task) => {
    task.remindAt = new Date(Date.now() + minutes * 60 * 1000).toISOString();
    task.remindMinutes = minutes;
    task.updatedAt = getNowIso();
  });
}

function cancelTask(taskId) {
  return updateTaskState(taskId, (task) => {
    task.status = 'archived';
    task.pendingConfirmation = null;
    task.cancelledAt = getNowIso();
    task.cancellationReason = 'cancelled by user from telegram';
    delete task.remindAt;
    delete task.remindMinutes;
    delete task.lastReminderAt;
    if (task.review) {
      task.review.decision = 'cancelled';
      task.review.summary = 'task cancelled by user from telegram before delivery';
    } else {
      task.review = {
        decision: 'cancelled',
        summary: 'task cancelled by user from telegram before delivery'
      };
    }
    task.updatedAt = getNowIso();
  });
}

function translateStatus(status) {
  const map = {
    queued: '已排入佇列',
    analyzing: '正在分析需求',
    planning: '正在規劃方案',
    executing: 'TRAE 正在執行',
    reviewing: '大腦正在審核',
    awaiting_user_confirmation: '等待你的安全確認',
    retrying: '正在重試',
    degraded_mode: '已切換降級模式',
    paused_with_user_notified: '已暫停並通知你',
    completed: '已完成',
    archived: '已歸檔'
  };
  return map[status] || status || 'unknown';
}

function explainConfirmation(action) {
  if (action === 'git push') {
    return '系統已完成本地分析與執行，現在只差你批准把任務分支推送到 GitHub。';
  }
  if (action === 'merge') {
    return '任務分支已推送完成，現在只差你批准合併到主分支。';
  }
  return '系統正在等待下一步安全確認。';
}

function extractAnalysisSummary(analysis) {
  if (!analysis) return '尚未產出分析摘要。';
  const raw = analysis.summary;
  if (!raw) return '尚未產出分析摘要。';
  if (typeof raw !== 'string') return summarizeText(raw);
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{')) return summarizeText(trimmed, 180);
  try {
    const parsed = JSON.parse(trimmed);
    return summarizeText(parsed.summary || parsed.architecture || trimmed, 180);
  } catch {
    return summarizeText(trimmed, 180);
  }
}

function buildExecutionSteps(data) {
  const steps = [];
  steps.push('1. 已載入 GitNexus 專案記憶');
  if (data.brain?.provider || data.brain?.model) {
    steps.push(`2. 已選擇大腦模型：${data.brain?.provider || 'unknown'} / ${data.brain?.model || 'unknown'}`);
  } else {
    steps.push('2. 已選擇大腦模型');
  }
  steps.push('3. 已完成 RecursiveMAS 規劃');
  steps.push('4. 已透過 MCP 將任務交給 TRAE 執行');
  if (data.status === 'reviewing' || data.pendingConfirmation === 'merge' || data.review?.decision === 'approved') {
    steps.push('5. 已完成 Brain 審核');
  }
  return steps;
}

function buildCurrentWork(data) {
  if (data.review?.decision === 'cancelled' || data.cancellationReason) {
    return '這筆任務已先依你的要求取消，系統不會再往下執行。';
  }
  if (data.status === 'awaiting_user_confirmation') {
    return explainConfirmation(data.pendingConfirmation);
  }
  if (data.status === 'reviewing') {
    return '系統正在做最後審核，確認結果是否可以進入交付。';
  }
  if (data.status === 'archived') {
    return '這筆任務已完成交付、學習回寫與歸檔。';
  }
  if (data.status === 'executing') {
    return 'TRAE 已在本地執行任務，正在等待下一個閉環節點。';
  }
  return `系統目前處於「${translateStatus(data.status)}」階段。`;
}

function buildNextCommand(taskId, pendingConfirmation) {
  if (!pendingConfirmation) return null;
  return `/confirm ${taskId}`;
}

function buildConfirmButtonLabel(action) {
  if (action === 'git push') {
    return '立即推送到 GitHub';
  }
  if (action === 'merge') {
    return '立即合併到主分支';
  }
  return '立即執行下一步';
}

function buildDecisionHint(action) {
  if (action === 'git push') {
    return '這一步需要你決定要不要把結果送上 GitHub。';
  }
  if (action === 'merge') {
    return '這一步需要你決定要不要把結果正式合併進主分支。';
  }
  return '這一步需要你做最後決定。';
}

function buildWaitingButtonLabel(action) {
  if (action === 'git push') {
    return '晚點提醒我';
  }
  if (action === 'merge') {
    return '晚點提醒我';
  }
  return '晚點提醒我';
}

function buildReminderText(task) {
  if (!task?.remindAt) {
    return null;
  }
  return `我會在稍後再提醒你，預計提醒時間：${task.remindAt}`;
}

function buildTaskKeyboard(task, mode = 'default') {
  const rows = [];
  if (task?.taskId && task.pendingConfirmation) {
    rows.push([
      { text: buildConfirmButtonLabel(task.pendingConfirmation), callback_data: `confirm:${task.taskId}:auto` },
      { text: buildWaitingButtonLabel(task.pendingConfirmation), callback_data: `defer:${task.taskId}` }
    ]);
    rows.push([
      { text: '取消這筆任務', callback_data: `cancel:${task.taskId}` },
      { text: '看完整說明', callback_data: `task:${task.taskId}` }
    ]);
    if (mode !== 'decision') {
      rows.push([{ text: '查看待確認清單', callback_data: 'pending' }]);
    }
    return { inline_keyboard: rows };
  }

  if (task?.taskId) {
    rows.push([{ text: '看完整說明', callback_data: `task:${task.taskId}` }]);
  }
  rows.push([{ text: '查看待確認清單', callback_data: 'pending' }]);
  return { inline_keyboard: rows };
}

function formatTaskDecision(task) {
  if (!task.pendingConfirmation) {
    return formatTaskExplain(task);
  }
  const lines = [
    '這一步我先幫你整理成最好判斷的樣子。',
    `任務編號：${task.taskId}`,
    `你交代我的事：${summarizeText(task.userInput, 120)}`,
    '',
    `現在卡在哪：${buildCurrentWork(task)}`,
    `為什麼要你決定：${buildDecisionHint(task.pendingConfirmation)}`,
    `我建議你現在按：${buildConfirmButtonLabel(task.pendingConfirmation)}`,
    '如果你還想先看清楚，再按「看完整說明」就可以。'
  ];
  if (task.remindAt) {
    lines.push(buildReminderText(task));
  }
  return lines.join('\n');
}

function formatTaskReply(rawOutput) {
  try {
    const data = JSON.parse(rawOutput);
    const lines = [
      '我已經接手這個需求了。',
      `任務編號：${data.taskId}`,
      `你剛剛要我做的事：${summarizeText(data.userInput, 160)}`,
      `目前進度：${translateStatus(data.status)} (${data.progress}%)`,
      '',
      '我已經先完成：',
      ...buildExecutionSteps(data),
      '',
      `我現在在處理：${buildCurrentWork(data)}`,
      `先給你一句重點：${extractAnalysisSummary(data.analysis)}`
    ];
    if (data.pendingConfirmation) {
      lines.push(`接下來你可以直接按下方按鈕，不用自己再打指令。`);
    }
    return lines.join('\n');
  } catch {
    return rawOutput || '已收到任務。';
  }
}

function formatTaskExplain(task) {
  const lines = [
    '這是我幫你整理的完整說明。',
    `任務編號：${task.taskId}`,
    `你交代我的事：${summarizeText(task.userInput, 160)}`,
    `目前進度：${translateStatus(task.status)} (${task.progress}%)`,
    '',
    '我已經做到：',
    ...buildExecutionSteps(task),
    '',
    `我現在在處理：${buildCurrentWork(task)}`
  ];
  if (task.pendingConfirmation) {
    lines.push(`這一步需要你決定：${explainConfirmation(task.pendingConfirmation)}`);
    lines.push(`我建議你可以直接按：${buildConfirmButtonLabel(task.pendingConfirmation)}`);
  }
  if (task.remindAt) {
    lines.push(buildReminderText(task));
  }
  if (task.analysis) {
    lines.push(`分析重點：${extractAnalysisSummary(task.analysis)}`);
  }
  return lines.join('\n');
}

function getTaskById(taskId) {
  const filePath = path.join(root, 'runtime', 'state', `${taskId}.json`);
  return loadJson(filePath, null);
}

function formatStatus() {
  const dashboard = loadJson(dashboardPath, { system: 'idle', activeTasks: [], lastHeartbeat: null });
  const lines = [
    `目前系統：${dashboard.system === 'running' ? '執行中' : '待命中'}`,
    `活躍任務：${dashboard.activeTasks.length}`,
    `最後心跳：${dashboard.lastHeartbeat || 'n/a'}`
  ];
  for (const task of dashboard.activeTasks.slice(0, 5)) {
    lines.push(`- ${task.taskId} | ${translateStatus(task.status)} | ${task.progress}%`);
    lines.push(`  目前在做什麼：${buildCurrentWork(task)}`);
    if (task.pendingConfirmation) {
      lines.push(`  你現在可輸入：/confirm ${task.taskId}`);
    }
  }
  return lines.join('\n');
}

function listPendingTasks() {
  const items = getPendingTasks();
  const deferredCount = getPendingTasks({ includeDeferred: true }).filter(hasFutureReminder).length;

  if (items.length === 0) {
    if (deferredCount > 0) {
      return `目前沒有需要你現在決定的任務。有 ${deferredCount} 筆任務我會晚點再提醒你。`;
    }
    return '目前沒有需要你決定的任務，你可以直接丟新需求給我。';
  }

  const lines = ['我先幫你整理出目前需要你決定的任務：'];
  for (const task of items.slice(0, 10)) {
    lines.push(`- ${task.taskId} | ${summarizeText(task.userInput, 60)}`);
    lines.push(`  現在卡在哪：${buildCurrentWork(task)}`);
    lines.push(`  建議動作：${buildConfirmButtonLabel(task.pendingConfirmation)}`);
  }
  if (deferredCount > 0) {
    lines.push(`另外有 ${deferredCount} 筆任務已設定晚點提醒。`);
  }
  return lines.join('\n');
}

function formatConfirmReply(rawOutput) {
  try {
    const data = JSON.parse(rawOutput);
    const lines = [
      '我已收到你的決定，現在繼續往下處理。',
      `任務編號：${data.taskId}`,
      `目前進度：${translateStatus(data.status)} (${data.progress}%)`,
      `我現在在處理：${buildCurrentWork(data)}`
    ];
    if (data.pendingConfirmation) {
      lines.push(`如果還有下一個決策點，我會再直接用按鈕讓你選。`);
    }
    if (data.status === 'archived') {
      lines.push('這筆任務已經收尾完成，系統也已幫你歸檔。');
    }
    return lines.join('\n');
  } catch {
    return rawOutput || '確認已處理。';
  }
}

function buildTestCard() {
  return {
    text: [
      '這是一張 bot 內建的測試卡片。',
      '',
      '你現在看到的內容應該會是正常換行、正常中文。',
      '',
      '你可以先點：',
      '1. 看需要我處理的任務',
      '2. 看完整說明',
      '3. 取消這筆任務（測試）',
      '',
      '如果按鈕有反應，就代表 callback 已恢復正常。'
    ].join('\n'),
    replyMarkup: {
      inline_keyboard: [
        [
          { text: '看需要我處理的任務', callback_data: 'pending' },
          { text: '看完整說明', callback_data: 'task:20260507-023235543' }
        ],
        [{ text: '取消這筆任務（測試）', callback_data: 'cancel:20260507-023235543' }]
      ]
    }
  };
}

async function telegramApi(method, params = {}, usePost = false) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const url = `https://api.telegram.org/bot${token}/${method}`;

  if (usePost) {
    const body = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null) {
        body.append(key, typeof value === 'object' ? JSON.stringify(value) : String(value));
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

async function sendTelegramCard(chatId, text, replyMarkup) {
  return telegramApi('sendMessage', { chat_id: chatId, text, reply_markup: replyMarkup }, true);
}

async function answerTelegramCallback(callbackQueryId, text = '已收到') {
  return telegramApi('answerCallbackQuery', { callback_query_id: callbackQueryId, text }, true);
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
      'Hermes 已上線。你直接像交代助理一樣把需求丟給我就可以。我會只在關鍵節點跟你回報，真的需要你決定時，也會直接給你按鈕選。你也可以用 /status、/pending、/task <taskId> 查看目前狀況。'
    );
    return;
  }

  if (text === '/status') {
    await runScript('heartbeat.ps1');
    await sendTelegramCard(message.chat.id, formatStatus(), {
      inline_keyboard: [[{ text: '看需要我處理的任務', callback_data: 'pending' }]]
    });
    return;
  }

  if (text === '/testcard') {
    const card = buildTestCard();
    await sendTelegramCard(message.chat.id, card.text, card.replyMarkup);
    return;
  }

  if (text === '/pending') {
    const pendingText = listPendingTasks();
    await sendTelegramMessage(message.chat.id, pendingText);
    const items = getPendingTasks();
    for (const task of items.slice(0, 10)) {
      await sendTelegramCard(message.chat.id, formatTaskDecision(task), buildTaskKeyboard(task, 'decision'));
    }
    return;
  }

  if (text.startsWith('/task')) {
    const parts = text.split(/\s+/).slice(1);
    if (parts.length === 0) {
      await sendTelegramMessage(message.chat.id, '用法：/task <taskId>');
      return;
    }
    const task = getTaskById(parts[0]);
    if (!task) {
      await sendTelegramMessage(message.chat.id, `找不到任務：${parts[0]}`);
      return;
    }
    await sendTelegramCard(message.chat.id, formatTaskExplain(task), buildTaskKeyboard(task));
    return;
  }

  if (text.startsWith('/confirm')) {
    const parts = text.split(/\s+/).slice(1);
    if (parts.length === 0) {
      await sendTelegramMessage(message.chat.id, '用法：/confirm <taskId> [git push|merge]\n不過平常你直接按按鈕就可以，不太需要手動輸入。');
      return;
    }
    const taskId = parts[0];
    const action = parts.slice(1).join(' ') || 'auto';
    await sendTelegramMessage(message.chat.id, `收到，我現在就幫你往下處理。\n任務：${taskId}`);
    try {
      clearTaskReminder(taskId);
      const output = await runScript('confirm-task.ps1', ['-TaskId', taskId, '-Action', action]);
      await runScript('heartbeat.ps1');
      const task = JSON.parse(output);
      await sendTelegramCard(message.chat.id, formatConfirmReply(output), buildTaskKeyboard(task));
    } catch (error) {
      await sendTelegramMessage(message.chat.id, `確認失敗：${error.message}`);
    }
    return;
  }

  try {
    await sendTelegramMessage(message.chat.id, `收到，我先幫你接手這件事。\n你剛剛交代的是：${summarizeText(text, 160)}`);
    const output = await runScript('invoke-task.ps1', ['-UserInput', text]);
    await runScript('heartbeat.ps1');
    const task = JSON.parse(output);
    await sendTelegramCard(
      message.chat.id,
      task.pendingConfirmation ? formatTaskDecision(task) : formatTaskReply(output),
      buildTaskKeyboard(task, task.pendingConfirmation ? 'decision' : 'default')
    );
  } catch (error) {
    await sendTelegramMessage(message.chat.id, `任務處理失敗：${error.message}`);
  }
}

async function handleTelegramCallbackQuery(callbackQuery) {
  const data = callbackQuery.data || '';
  const chatId = callbackQuery.message?.chat?.id;
  if (!chatId) {
    await answerTelegramCallback(callbackQuery.id, '找不到聊天視窗');
    return;
  }

  saveJson(sessionPath, { provider: 'telegram', chatId: String(chatId) });

  if (data === 'pending') {
    await answerTelegramCallback(callbackQuery.id, '我幫你整理中');
    const pendingText = listPendingTasks();
    await sendTelegramMessage(chatId, pendingText);
    const items = getPendingTasks();
    for (const task of items.slice(0, 10)) {
      await sendTelegramCard(chatId, formatTaskDecision(task), buildTaskKeyboard(task, 'decision'));
    }
    return;
  }

  if (data.startsWith('task:')) {
    const taskId = data.split(':')[1];
    const task = getTaskById(taskId);
    await answerTelegramCallback(callbackQuery.id, task ? '我幫你打開完整說明' : '找不到任務');
    if (!task) {
      await sendTelegramMessage(chatId, `找不到任務：${taskId}`);
      return;
    }
    await sendTelegramCard(chatId, formatTaskExplain(task), buildTaskKeyboard(task));
    return;
  }

  if (data.startsWith('defer:')) {
    const taskId = data.split(':')[1];
    const task = deferTask(taskId, 30);
    await answerTelegramCallback(callbackQuery.id, '好，我先幫你保留這一步');
    if (!task) {
      await sendTelegramMessage(chatId, `找不到任務：${taskId}`);
      return;
    }
    await sendTelegramCard(
      chatId,
      `沒問題，我先幫你把這筆任務延後 30 分鐘。\n\n任務：${task.taskId}\n目前不會往下執行。\n時間到了我會再主動提醒你一次。\n${buildReminderText(task)}`,
      buildTaskKeyboard(task, 'decision')
    );
    return;
  }

  if (data.startsWith('cancel:')) {
    const taskId = data.split(':')[1];
    const task = cancelTask(taskId);
    await answerTelegramCallback(callbackQuery.id, '好，我幫你取消這筆任務');
    if (!task) {
      await sendTelegramMessage(chatId, `找不到任務：${taskId}`);
      return;
    }
    try {
      await runScript('heartbeat.ps1');
    } catch (error) {
      console.error('heartbeat after cancel failed', error.message);
    }
    await sendTelegramCard(
      chatId,
      `這筆任務我已經替你取消。\n\n任務：${task.taskId}\n之後系統不會再往下執行，也不會再要求你確認。`,
      buildTaskKeyboard(task)
    );
    return;
  }

  if (data.startsWith('confirm:')) {
    const [, taskId, action = 'auto'] = data.split(':');
    const task = getTaskById(taskId);
    const actionLabel = buildConfirmButtonLabel(action === 'auto' ? task?.pendingConfirmation : action);
    await answerTelegramCallback(callbackQuery.id, `收到，我正在幫你${actionLabel}`);
    await sendTelegramMessage(chatId, `收到，我現在就幫你${actionLabel}。\n任務：${taskId}`);
    try {
      clearTaskReminder(taskId);
      const output = await runScript('confirm-task.ps1', ['-TaskId', taskId, '-Action', action]);
      await runScript('heartbeat.ps1');
      const updatedTask = JSON.parse(output);
      await sendTelegramCard(chatId, formatConfirmReply(output), buildTaskKeyboard(updatedTask));
    } catch (error) {
      await sendTelegramMessage(chatId, `確認失敗：${error.message}`);
    }
    return;
  }

  await answerTelegramCallback(callbackQuery.id, '未支援的操作');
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
        if (update.callback_query) {
          try {
            await handleTelegramCallbackQuery(update.callback_query);
          } catch (error) {
            console.error('handle callback error', error.message);
            const chatId = update.callback_query.message?.chat?.id;
            if (chatId) {
              try {
                await sendTelegramMessage(chatId, `按鈕操作失敗：${error.message}`);
              } catch (sendError) {
                console.error('send callback error failed', sendError.message);
              }
            }
          }
          continue;
        }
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
  try {
    await runScript('heartbeat.ps1');
    const session = loadJson(sessionPath, null);
    if (!session?.chatId) {
      return;
    }
    const dueTasks = getPendingTasks({ includeDeferred: true }).filter((task) => task.remindAt && !hasFutureReminder(task));
    for (const task of dueTasks) {
      const updatedTask = updateTaskState(task.taskId, (state) => {
        state.lastReminderAt = getNowIso();
        delete state.remindAt;
        delete state.remindMinutes;
        state.updatedAt = getNowIso();
      });
      if (!updatedTask) {
        continue;
      }
      await sendTelegramCard(
        session.chatId,
        `我來提醒你一下，這筆任務之前請我晚點再提醒。\n\n任務：${updatedTask.taskId}\n現在如果你要繼續，我已經把按鈕準備好了。`,
        buildTaskKeyboard(updatedTask, 'decision')
      );
    }
  } catch (error) {
    console.error('heartbeat refresh failed', error.message);
  }
}, intervalMs);

pollTelegram().catch((error) => {
  console.error('telegram gateway fatal', error.message);
  process.exit(1);
});
