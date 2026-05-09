const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const express = require('express');
require('dotenv').config({ path: path.join(__dirname, '..', 'config', '.env') });

const root = path.join(__dirname, '..');
const dashboardPath = path.join(root, 'dashboard', 'status.json');
const sessionPath = path.join(root, 'runtime', 'state', 'chat-session.json');
const offsetPath = path.join(root, 'runtime', 'state', 'telegram-offset.json');
const hermesPromptPath = path.join(root, 'hermes_system_prompt.md');
const powershell = 'powershell.exe';

const HERMES_PROMPT = fs.existsSync(hermesPromptPath)
  ? fs.readFileSync(hermesPromptPath, 'utf8').replace(/^\uFEFF/, '')
  : '';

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

function getSession() {
  return loadJson(sessionPath, { provider: 'telegram', chatId: null, mode: 'pm' });
}

function saveSession(patch) {
  const session = { ...getSession(), ...patch };
  saveJson(sessionPath, session);
  return session;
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

function detectLanguage(text) {
  const source = String(text || '');
  const zhCount = (source.match(/[\u4e00-\u9fff]/g) || []).length;
  const enCount = (source.match(/[A-Za-z]/g) || []).length;
  return zhCount >= enCount ? 'zh' : 'en';
}

function isGreeting(text) {
  return /^(hi|hello|hey|yo|你好|嗨|哈囉|哈喽|在嗎|在吗|早安|午安|晚安)[!！,.，\s]*$/i.test(String(text || '').trim());
}

function isAffirmative(text) {
  return /^(好|好的|可以|開始|開始吧|對|對的|沒錯|是|是的|ok|okay|yes|y|go|開始安排|執行吧|就這樣|這樣對|確認)$/i.test(
    String(text || '').trim()
  );
}

function isNegative(text) {
  return /^(不要|不對|不是|先不要|先等等|等等|no|n|取消|改一下|不行)$/i.test(String(text || '').trim());
}

function wantsRecommendation(text) {
  return /^(照你建議|用你建議的|你決定|你建議就好|你判斷|依你建議|recommend|your call)$/i.test(String(text || '').trim());
}

function pickDraftOptionKey(text) {
  const normalized = String(text || '').trim().toLowerCase();
  if (/^(a|方案a|選a|選方案a|a方案)$/i.test(normalized)) return 'A';
  if (/^(b|方案b|選b|選方案b|b方案)$/i.test(normalized)) return 'B';
  return null;
}

function inferClarifyingQuestion(text) {
  const normalized = String(text || '').trim();
  if (!normalized) {
    return '你現在最想先處理哪件事？';
  }
  if (/研究|分析|競品|market|research/i.test(normalized)) {
    return '你最想先看哪一塊？功能、定價，還是他們怎麼推廣？';
  }
  if (/網站|web|landing|頁面/i.test(normalized)) {
    return '這個網站最主要是給誰看？作品集、公司介紹，還是賣產品用？';
  }
  if (/app|系統|平台|產品/i.test(normalized)) {
    return '這個需求裡，你現在最重視的是哪一件事？功能、速度，還是先做 MVP？';
  }
  return '這件事裡，你現在最想先解決的是哪個重點？';
}

function looksLikeTask(text) {
  const normalized = String(text || '').trim();
  if (!normalized) return false;
  if (isGreeting(normalized)) return false;
  return /幫我|請|做|建立|修|改|研究|分析|規劃|設計|寫|安裝|部署|檢查|優化|處理|建|做一個|help|build|create|fix|plan|design|analyze|install|deploy|review/i.test(
    normalized
  );
}

function isVagueTask(text) {
  const normalized = String(text || '').trim();
  if (!looksLikeTask(normalized)) return false;
  if (normalized.length <= 8) return true;
  return /幫我看看|幫我處理一下|研究一下|做一下|弄一下|看一下|優化一下|處理一下|something|一下$/i.test(normalized);
}

const intakeQuestions = [
  { key: 'goal', title: '目標', question: '這次你最想先做出的結果是什麼？' },
  { key: 'audience', title: '對象', question: '這個東西主要是給誰用、給誰看，或替誰解決問題？' },
  { key: 'priority', title: '優先順序', question: '你現在比較重視哪一個？速度、完整度，還是先做 MVP？' },
  { key: 'constraints', title: '限制條件', question: '有沒有時程、技術、風格、預算或其他限制？沒有就回我「沒有」。' }
];

function createIntakeState(userInput) {
  return {
    originalInput: userInput,
    answers: {},
    stepIndex: 0
  };
}

function buildIntakeQuestion(state) {
  const question = intakeQuestions[state?.stepIndex || 0];
  if (!question) return null;
  return [
    '我先不急著開始做，先幫你把需求整理清楚。',
    `你剛剛想做的是：${summarizeText(state.originalInput, 120)}`,
    '',
    `第 ${(state.stepIndex || 0) + 1}/${intakeQuestions.length} 題`,
    question.question,
    '',
    '你直接像聊天一樣回我就可以。'
  ].join('\n');
}

function buildIntakeKeyboard(state) {
  const isLast = (state?.stepIndex || 0) >= intakeQuestions.length - 1;
  const rows = [[{ text: '這題先跳過', callback_data: 'intake:skip' }]];
  rows.push([{ text: isLast ? '先幫我出規劃' : '先整理目前資訊', callback_data: 'intake:finish' }]);
  return { inline_keyboard: rows };
}

function buildArchitectureHints(source) {
  const lower = String(source || '').toLowerCase();
  if (/網站|web|landing|頁面|frontend|ui|官網|品牌/.test(lower)) {
    return [
      '資訊架構：首頁、核心頁面、內容區塊與 CTA',
      '呈現層：視覺風格、文案方向、互動流程',
      '支援層：表單、後台資料來源、追蹤與部署'
    ];
  }
  if (/api|後端|backend|資料庫|database|auth|server|架構/.test(lower)) {
    return [
      '服務層：API 邊界、權限與主要流程',
      '資料層：資料模型、儲存方式與關聯設計',
      '交付層：測試、部署、監控與後續擴充'
    ];
  }
  if (/研究|分析|競品|market|research|review/.test(lower)) {
    return [
      '分析範圍：比較對象、維度與輸出格式',
      '整理方式：先抓結論，再補證據與細節',
      '交付形式：摘要版、比較表或建議清單'
    ];
  }
  return [
    '需求層：先對齊目標、範圍與優先級',
    '方案層：整理執行順序、主要模組與風險',
    '交付層：確認驗證方式、節點與完成標準'
  ];
}

function compileRequirementInput(draft) {
  if (!draft?.userInput) return '';
  const answers = draft.intakeAnswers || {};
  const lines = [
    draft.userInput,
    '',
    '需求填寫：',
    `- 目標：${answers.goal || '未指定'}`,
    `- 對象：${answers.audience || '未指定'}`,
    `- 優先順序：${answers.priority || '未指定'}`,
    `- 限制條件：${answers.constraints || '未指定'}`
  ];
  if (draft.options && draft.selectedOption) {
    const choice = draft.options.choices.find((item) => item.key === draft.selectedOption);
    if (choice) {
      lines.push(`- 偏好方案：${choice.key}. ${choice.title}`);
      lines.push(`- 方案說明：${choice.summary}`);
    }
  }
  return lines.join('\n');
}

function buildDraftPlan(draft) {
  const text = summarizeText(draft?.userInput, 120);
  const answers = draft?.intakeAnswers || {};
  const source = compileRequirementInput(draft);
  const architectureHints = buildArchitectureHints(source);
  const lines = [
    `📌 任務：${text}`,
    `🎯 目標：${answers.goal || '先把這件事整理成可執行的任務，並推進到下一個閉環節點。'}`,
    '',
    '🧾 我先幫你整理好的需求：',
    `- 主要對象：${answers.audience || '你還沒指定，我會先用通用假設規劃'}`,
    `- 優先順序：${answers.priority || '你還沒指定，我會先用平衡方案規劃'}`,
    `- 限制條件：${answers.constraints || '目前沒有明確限制'}`,
    '',
    '🏗️ 我建議的架構切法：',
    `1. ${architectureHints[0]}`,
    `2. ${architectureHints[1]}`,
    `3. ${architectureHints[2]}`,
    '',
    '⚠️ 我現在還不會開始執行；這一版只是先把需求和架構方向整理給你看。',
  ];

  const options = draft?.options || buildDraftOptions(source);
  if (options) {
    const selected = options.choices.find((item) => item.key === draft?.selectedOption);
    lines.push('');
    lines.push('我先幫你整理成兩種走法：');
    for (const choice of options.choices) {
      const prefix = selected?.key === choice.key ? '✅' : '•';
      lines.push(`${prefix} ${choice.key}. ${choice.title}`);
      lines.push(`  ${choice.summary}`);
    }
    lines.push('');
    lines.push(`我目前比較建議：${options.recommendedKey}. ${options.recommendation}`);
    lines.push('你可以直接按按鈕選 A 或 B；也可以回我「照你建議」。');
  }

  lines.push('');
  lines.push('如果這份需求整理和架構方向對了，你再按「這份規劃可以，開始安排」。');
  return lines.join('\n');
}

function buildDraftOptions(userInput) {
  const source = String(userInput || '').trim().toLowerCase();
  if (!source) return null;

  if (/網站|web|landing|頁面|品牌|官網|首頁|frontend|ui/.test(source)) {
    return {
      recommendedKey: 'A',
      recommendation: '先做速度優先的 MVP，比較快看到成果，也比較適合先驗證方向。',
      choices: [
        { key: 'A', title: '速度優先 MVP', summary: '先把核心頁面與主要訊息做出來，快速上線驗證。' },
        { key: 'B', title: '完整品牌版', summary: '先把整體視覺、內容層次與完整頁面一次規劃好。' }
      ]
    };
  }

  if (/api|後端|backend|資料庫|database|auth|系統架構|architecture|平台/.test(source)) {
    return {
      recommendedKey: 'A',
      recommendation: '先走可快速交付的單體方案，能更快落地；之後再視需要擴充。',
      choices: [
        { key: 'A', title: '快速交付版', summary: '先用較簡潔的單體架構，把主流程與驗證先做穩。' },
        { key: 'B', title: '可擴充架構版', summary: '一開始就把模組邊界、擴充性與長期維護一起納入。' }
      ]
    };
  }

  if (/研究|分析|競品|market|research|review|審查/.test(source)) {
    return {
      recommendedKey: 'A',
      recommendation: '先做快速摘要版，能先抓出方向；如果有需要，再往深度分析展開。',
      choices: [
        { key: 'A', title: '快速摘要版', summary: '先整理關鍵差異、重點結論與可行建議。' },
        { key: 'B', title: '深度比較版', summary: '連同細節拆解、資料整理與多維度比較一起做完整。' }
      ]
    };
  }

  if (/app|mvp|產品|product|功能規劃|roadmap|需求/.test(source)) {
    return {
      recommendedKey: 'A',
      recommendation: '先切 MVP 較符合大多數情境，能先驗證核心價值，再擴到第二階段。',
      choices: [
        { key: 'A', title: '先做 MVP', summary: '先聚焦最小可用版本，把關鍵價值先做出來。' },
        { key: 'B', title: '完整一期版', summary: '直接把第一期需求範圍一次規劃得比較完整。' }
      ]
    };
  }

  return {
    recommendedKey: 'A',
    recommendation: '先用較小、較快的方案往前推，通常比較符合先看結果的需求。',
    choices: [
      { key: 'A', title: '先快後穩', summary: '先把可用版本做出來，再逐步補強與優化。' },
      { key: 'B', title: '先穩後快', summary: '先把規劃與結構想完整，再開始執行。' }
    ]
  };
}

function buildDraftKeyboard(options) {
  const firstRow = [];
  if (options?.choices?.some((item) => item.key === 'A')) {
    firstRow.push({ text: `選 A：${options.choices.find((item) => item.key === 'A').title}`, callback_data: 'draft:option:A' });
  }
  if (options?.choices?.some((item) => item.key === 'B')) {
    firstRow.push({ text: `選 B：${options.choices.find((item) => item.key === 'B').title}`, callback_data: 'draft:option:B' });
  }
  const rows = [];
  if (firstRow.length) {
    rows.push(firstRow);
  }
  rows.push([
    { text: '這份規劃可以，開始安排', callback_data: 'draft:start' },
    { text: '我再補充需求', callback_data: 'draft:revise' }
  ]);
  rows.push([{ text: '跳過規劃，直接執行', callback_data: 'draft:force' }]);
  return { inline_keyboard: rows };
}

function buildDraftPayload(userInput, intakeAnswers = {}, selectedOption = null) {
  const compiledSource = [
    userInput,
    intakeAnswers.goal,
    intakeAnswers.audience,
    intakeAnswers.priority,
    intakeAnswers.constraints
  ]
    .filter(Boolean)
    .join('\n');
  const options = buildDraftOptions(compiledSource || userInput);
  if (options) {
    options.selectedOption = selectedOption;
  }
  return {
    userInput,
    intakeAnswers,
    options,
    selectedOption
  };
}

function finalizeDraftInput(draft) {
  return compileRequirementInput(draft);
}

async function executeTask(chatId, userInput, options = {}) {
  const { introText = null, force = false } = options;
  if (introText) {
    await sendTelegramMessage(chatId, introText);
  }
  const output = await runScript('invoke-task.ps1', ['-UserInput', userInput]);
  await runScript('heartbeat.ps1');
  const task = JSON.parse(output);
  saveSession({ pendingDraft: null, pendingClarification: null, mode: force ? 'do' : getSession().mode });
  await sendTelegramCard(
    chatId,
    task.pendingConfirmation ? formatTaskDecision(task) : formatTaskReply(output),
    buildTaskKeyboard(task, task.pendingConfirmation ? 'decision' : 'default')
  );
}

async function beginIntake(chatId, userInput) {
  const intake = createIntakeState(userInput);
  saveSession({ pendingIntake: intake, pendingDraft: null, pendingClarification: null });
  await sendTelegramCard(chatId, buildIntakeQuestion(intake), buildIntakeKeyboard(intake));
}

async function continueIntake(chatId, intake, answer) {
  const question = intakeQuestions[intake.stepIndex];
  const nextAnswers = { ...intake.answers };
  if (question) {
    nextAnswers[question.key] = answer;
  }
  const nextStep = (intake.stepIndex || 0) + 1;
  if (nextStep < intakeQuestions.length) {
    const nextIntake = { ...intake, answers: nextAnswers, stepIndex: nextStep };
    saveSession({ pendingIntake: nextIntake });
    await sendTelegramCard(chatId, buildIntakeQuestion(nextIntake), buildIntakeKeyboard(nextIntake));
    return;
  }
  const draft = buildDraftPayload(intake.originalInput, nextAnswers);
  saveSession({ pendingIntake: null, pendingDraft: draft });
  await sendTelegramCard(chatId, buildDraftPlan(draft), buildDraftKeyboard(draft.options));
}

async function finishIntakeToDraft(chatId, intake) {
  const draft = buildDraftPayload(intake.originalInput, intake.answers || {});
  saveSession({ pendingIntake: null, pendingDraft: draft });
  await sendTelegramCard(chatId, buildDraftPlan(draft), buildDraftKeyboard(draft.options));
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

function buildPromptAwareStartText() {
  if (HERMES_PROMPT.includes('先聽懂')) {
    return 'Hermes 已上線。你直接像交代助理一樣跟我說就行。我會先確認理解，再安排執行；真的要你決定時，我會直接給你按鈕。';
  }
  return 'Hermes 已上線。你直接把需求丟給我就可以。';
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
  const session = saveSession({ provider: 'telegram', chatId: String(message.chat.id) });

  if (text === '/start') {
    await sendTelegramMessage(message.chat.id, `${buildPromptAwareStartText()}\n你也可以用 /pm、/do <任務>、/status、/pending、/task <taskId>。`);
    return;
  }

  if (text === '/pm') {
    saveSession({ mode: 'pm', pendingDraft: null, pendingClarification: null, pendingIntake: null });
    await sendTelegramMessage(message.chat.id, '好，現在回到專案經理模式。我會先跟你把需求講清楚、整理架構，再安排執行。');
    return;
  }

  if (text === '/stop') {
    saveSession({ pendingDraft: null, pendingClarification: null, pendingIntake: null, mode: 'pm' });
    await sendTelegramMessage(message.chat.id, '好，我先停在這裡。你之後要繼續補需求、重開規劃，或直接開新需求都可以。');
    return;
  }

  if (text === '/recap') {
    await runScript('heartbeat.ps1');
    await sendTelegramMessage(message.chat.id, `${formatStatus()}\n\n如果你要，我也可以直接幫你展開待確認任務。`);
    return;
  }

  if (text.startsWith('/do')) {
    const directInput = text.replace(/^\/do\s*/i, '').trim();
    if (!directInput) {
      await sendTelegramMessage(message.chat.id, '用法：/do <任務>\n這會跳過前面的討論，直接安排執行。');
      return;
    }
    try {
      await executeTask(message.chat.id, directInput, {
        introText: `收到。這次我照你的意思，跳過前面討論，直接開始處理：\n${summarizeText(directInput, 160)}`,
        force: true
      });
    } catch (error) {
      await sendTelegramMessage(message.chat.id, `任務處理失敗：${error.message}`);
    }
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

  if (session.pendingIntake) {
    await continueIntake(message.chat.id, session.pendingIntake, text);
    return;
  }

  const pickedOption = session.pendingDraft ? pickDraftOptionKey(text) : null;
  if (session.pendingDraft && pickedOption) {
    const updatedDraft = {
      ...session.pendingDraft,
      selectedOption: pickedOption
    };
    saveSession({ pendingDraft: updatedDraft });
    await sendTelegramCard(
      message.chat.id,
      buildDraftPlan(updatedDraft),
      buildDraftKeyboard(updatedDraft.options)
    );
    return;
  }

  if (session.pendingDraft && wantsRecommendation(text)) {
    const updatedDraft = { ...session.pendingDraft, selectedOption: session.pendingDraft.options?.recommendedKey || null };
    saveSession({ pendingDraft: updatedDraft });
    await sendTelegramCard(message.chat.id, buildDraftPlan(updatedDraft), buildDraftKeyboard(updatedDraft.options));
    return;
  }

  if (session.pendingDraft && isAffirmative(text)) {
    try {
      await executeTask(message.chat.id, finalizeDraftInput(session.pendingDraft), {
        introText: '好，需求和架構方向我先照這版安排，現在才開始正式建立任務往下跑。'
      });
    } catch (error) {
      await sendTelegramMessage(message.chat.id, `任務處理失敗：${error.message}`);
    }
    return;
  }

  if (session.pendingDraft && isNegative(text)) {
    saveSession({ pendingDraft: null, pendingIntake: createIntakeState(session.pendingDraft.userInput) });
    await sendTelegramCard(
      message.chat.id,
      '好，那我不急著開始。我們回到需求整理，我重新一題一題跟你對齊。',
      buildIntakeKeyboard(getSession().pendingIntake)
    );
    return;
  }

  if (isGreeting(text)) {
    await sendTelegramMessage(message.chat.id, detectLanguage(text) === 'en' ? 'Hey, what are we tackling today?' : '嗨，怎麼了？');
    return;
  }

  if (!looksLikeTask(text)) {
    await sendTelegramMessage(
      message.chat.id,
      detectLanguage(text) === 'en'
        ? 'Got it. If you want me to turn something into a task, just say it directly.'
        : '我有收到。如果你要我開始處理某件事，直接像交代助理一樣講給我就可以。'
    );
    return;
  }

  try {
    if (session.mode === 'do') {
      await executeTask(message.chat.id, text, {
        introText: `收到。我先直接處理這件事：\n${summarizeText(text, 160)}`,
        force: true
      });
      return;
    }
    await beginIntake(message.chat.id, text);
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

  saveSession({ provider: 'telegram', chatId: String(chatId) });

  if (data === 'intake:skip') {
    const session = getSession();
    await answerTelegramCallback(callbackQuery.id, '好，這題先跳過');
    if (!session.pendingIntake) {
      await sendTelegramMessage(chatId, '目前沒有正在整理的需求。你直接再說一次，我重新幫你整理。');
      return;
    }
    await continueIntake(chatId, session.pendingIntake, '未指定');
    return;
  }

  if (data === 'intake:finish') {
    const session = getSession();
    await answerTelegramCallback(callbackQuery.id, '好，我先用目前資訊幫你出規劃');
    if (!session.pendingIntake) {
      await sendTelegramMessage(chatId, '目前沒有正在整理的需求。你直接再說一次，我重新幫你整理。');
      return;
    }
    await finishIntakeToDraft(chatId, session.pendingIntake);
    return;
  }

  if (data === 'draft:start') {
    const session = getSession();
    await answerTelegramCallback(callbackQuery.id, '好，我開始安排');
    if (!session.pendingDraft?.userInput) {
      await sendTelegramMessage(chatId, '目前沒有待確認的需求。你直接再說一次，我會重新整理。');
      return;
    }
    try {
      await executeTask(chatId, finalizeDraftInput(session.pendingDraft), {
        introText: '好，需求和架構方向我先照這版安排，現在才開始正式建立任務往下跑。'
      });
    } catch (error) {
      await sendTelegramMessage(chatId, `任務處理失敗：${error.message}`);
    }
    return;
  }

  if (data === 'draft:revise') {
    await answerTelegramCallback(callbackQuery.id, '好，你直接補充一句就行');
    const session = getSession();
    if (session.pendingDraft?.userInput) {
      const intake = createIntakeState(session.pendingDraft.userInput);
      saveSession({ pendingDraft: null, pendingIntake: intake });
      await sendTelegramCard(chatId, '好，我們先不開始。我回到需求整理，重新幫你把這件事問清楚。', buildIntakeKeyboard(intake));
      await sendTelegramCard(chatId, buildIntakeQuestion(intake), buildIntakeKeyboard(intake));
      return;
    }
    await sendTelegramMessage(chatId, '好，你直接補充一句我就重整。');
    return;
  }

  if (data.startsWith('draft:option:')) {
    const optionKey = data.split(':')[2];
    const session = getSession();
    const pendingDraft = session.pendingDraft;
    await answerTelegramCallback(callbackQuery.id, `好，我先照 ${optionKey} 方案整理`);
    if (!pendingDraft?.userInput) {
      await sendTelegramMessage(chatId, '目前沒有待確認的需求。你直接再說一次，我會重新整理。');
      return;
    }
    const updatedDraft = { ...pendingDraft, selectedOption: optionKey };
    saveSession({ pendingDraft: updatedDraft });
    await sendTelegramCard(
      chatId,
      buildDraftPlan(updatedDraft),
      buildDraftKeyboard(updatedDraft.options)
    );
    return;
  }

  if (data === 'draft:force') {
    const session = getSession();
    await answerTelegramCallback(callbackQuery.id, '收到，我直接開始');
    if (!session.pendingDraft?.userInput) {
      await sendTelegramMessage(chatId, '目前沒有待確認的需求。你直接再說一次，我就幫你開始。');
      return;
    }
    try {
      await executeTask(chatId, finalizeDraftInput(session.pendingDraft), {
        introText: '收到。這次照你的意思，跳過前面討論，直接安排執行。',
        force: true
      });
    } catch (error) {
      await sendTelegramMessage(chatId, `任務處理失敗：${error.message}`);
    }
    return;
  }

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
