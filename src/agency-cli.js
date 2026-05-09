const fs = require('fs');
const path = require('path');
const readline = require('readline');

const root = path.join(__dirname, '..');
const repoRoot = path.join(root, 'third_party', 'agency-agents');
const i18nPath = path.join(repoRoot, 'scripts', 'i18n', 'agent-names-zh.json');
const outputDir = path.join(root, 'runtime', 'agency');

const categoryNames = {
  academic: '學術研究',
  design: '設計',
  engineering: '工程開發',
  finance: '財務',
  'game-development': '遊戲開發',
  marketing: '行銷',
  'paid-media': '付費廣告',
  product: '產品',
  'project-management': '專案管理',
  sales: '銷售',
  specialized: '專業場景',
  'spatial-computing': '空間運算',
  support: '支援',
  testing: '測試'
};

const popularAgents = [
  'Frontend Developer',
  'Backend Architect',
  'Software Architect',
  'AI Engineer',
  'Code Reviewer',
  'DevOps Automator',
  'Product Manager',
  'Agents Orchestrator'
];

const nexusModes = {
  full: {
    title: 'NEXUS-Full',
    summary: '從零到完整產品',
    prompt: [
      'Activate Agents Orchestrator in NEXUS-Full mode.',
      '',
      'Project: [請填專案名稱]',
      'Specification: [請填需求描述或規格連結]',
      '',
      'Execute the complete NEXUS pipeline with quality gates between every phase.',
      'Maximum 3 retries per task before escalation.'
    ].join('\n')
  },
  sprint: {
    title: 'NEXUS-Sprint',
    summary: '做一個功能或 MVP',
    prompt: [
      'Activate Agents Orchestrator in NEXUS-Sprint mode.',
      '',
      'Feature/MVP: [請填你要做的功能或 MVP]',
      'Timeline: [請填時程]',
      'Skip Phase 0 if market is already validated.',
      '',
      'Begin at Phase 1 with architecture and sprint planning.',
      'Run Dev↔QA loops for all implementation tasks.'
    ].join('\n')
  },
  micro: {
    title: 'NEXUS-Micro',
    summary: '處理單一任務',
    prompt: [
      'Activate Agents Orchestrator in NEXUS-Micro mode.',
      '',
      'Task: [請填單一任務，例如修 bug、做審計、規劃架構]',
      'Goal: [請填希望的產出]',
      '',
      'Choose the smallest effective team and require evidence-based validation.'
    ].join('\n')
  }
};

const keywordBoosts = [
  { pattern: /(網站|前端|ui|頁面|react|vue|component)/i, agent: 'Frontend Developer', score: 12 },
  { pattern: /(後端|api|資料庫|database|server|微服務|auth)/i, agent: 'Backend Architect', score: 12 },
  { pattern: /(架構|system design|ddd|architecture)/i, agent: 'Software Architect', score: 12 },
  { pattern: /(ai|模型|llm|agent|rag|向量)/i, agent: 'AI Engineer', score: 12 },
  { pattern: /(部署|ci\/cd|devops|docker|k8s|監控)/i, agent: 'DevOps Automator', score: 12 },
  { pattern: /(審查|review|code review|風險)/i, agent: 'Code Reviewer', score: 12 },
  { pattern: /(產品|roadmap|prd|優先級)/i, agent: 'Product Manager', score: 12 },
  { pattern: /(測試|qa|bug|驗證|效能)/i, agent: 'API Tester', score: 10 },
  { pattern: /(多代理|多 agent|協作|編排|pipeline)/i, agent: 'Agents Orchestrator', score: 15 },
  { pattern: /(行銷|社群|seo|內容|廣告)/i, agent: 'Growth Hacker', score: 10 }
];

function ensureInstalled() {
  if (!fs.existsSync(repoRoot)) {
    throw new Error('agency-agents 尚未安裝。');
  }
  fs.mkdirSync(outputDir, { recursive: true });
}

function loadI18nMap() {
  if (!fs.existsSync(i18nPath)) return {};
  return JSON.parse(fs.readFileSync(i18nPath, 'utf8').replace(/^\uFEFF/, ''));
}

function parseFrontmatter(content) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return {};
  const result = {};
  for (const line of match[1].split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    result[key] = value;
  }
  return result;
}

function collectAgentFiles(dir, acc = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (['.git', '.github', 'examples', 'integrations', 'scripts', 'strategy'].includes(entry.name)) continue;
      collectAgentFiles(fullPath, acc);
      continue;
    }
    if (entry.isFile() && entry.name.endsWith('.md')) {
      acc.push(fullPath);
    }
  }
  return acc;
}

function buildAgentCatalog() {
  const i18n = loadI18nMap();
  return collectAgentFiles(repoRoot).map((filePath) => {
    const content = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    const meta = parseFrontmatter(content);
    const relativePath = path.relative(repoRoot, filePath);
    const categoryKey = relativePath.split(path.sep)[0];
    const fallbackName = path.basename(filePath, '.md');
    const englishName = meta.name || fallbackName;
    const zh = i18n[englishName] || null;
    return {
      englishName,
      localizedName: zh?.name || englishName,
      localizedDescription: zh?.description || meta.description || '',
      description: meta.description || '',
      emoji: meta.emoji || '',
      vibe: meta.vibe || '',
      categoryKey,
      categoryName: categoryNames[categoryKey] || categoryKey,
      relativePath,
      filePath,
      searchText: [englishName, zh?.name, zh?.description, meta.description, relativePath, content.slice(0, 3000)]
        .filter(Boolean)
        .join('\n')
        .toLowerCase()
    };
  });
}

function printAgent(agent, index = null) {
  const prefix = index === null ? '-' : `${index}.`;
  console.log(`${prefix} ${agent.emoji ? `${agent.emoji} ` : ''}${agent.localizedName} (${agent.englishName})`);
  console.log(`   分類：${agent.categoryName}`);
  if (agent.localizedDescription) {
    console.log(`   說明：${agent.localizedDescription}`);
  }
  console.log(`   檔案：${agent.relativePath}`);
}

function savePromptFile(fileName, content) {
  const target = path.join(outputDir, fileName);
  fs.writeFileSync(target, `\uFEFF${content}`, 'utf8');
  return target;
}

function buildActivationPrompt(agent, userTask) {
  const lines = [
    `Activate ${agent.englishName}.`,
    '',
    `Primary goal: ${userTask || '[請填你的需求]'}`,
    '',
    'Use the agent persona, workflow, deliverables, and quality bar defined in the attached agent file.',
    `Reference file: ${agent.relativePath}`
  ];
  return lines.join('\n');
}

function searchAgents(catalog, query) {
  const normalized = query.trim().toLowerCase();
  return catalog
    .map((agent) => {
      let score = 0;
      for (const token of normalized.split(/\s+/).filter(Boolean)) {
        if (agent.searchText.includes(token)) score += 3;
        if (agent.localizedName.toLowerCase().includes(token)) score += 5;
        if (agent.englishName.toLowerCase().includes(token)) score += 5;
      }
      return { agent, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);
}

function recommendAgents(catalog, requirement) {
  const base = searchAgents(catalog, requirement);
  const scoreMap = new Map(base.map(({ agent, score }) => [agent.englishName, score]));
  for (const rule of keywordBoosts) {
    if (rule.pattern.test(requirement)) {
      scoreMap.set(rule.agent, (scoreMap.get(rule.agent) || 0) + rule.score);
    }
  }
  return catalog
    .map((agent) => ({ agent, score: scoreMap.get(agent.englishName) || 0 }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
}

function listByCategory(catalog) {
  const groups = new Map();
  for (const agent of catalog) {
    const list = groups.get(agent.categoryName) || [];
    list.push(agent);
    groups.set(agent.categoryName, list);
  }
  for (const [category, agents] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0], 'zh-Hant'))) {
    console.log(`\n## ${category}`);
    agents.sort((a, b) => a.localizedName.localeCompare(b.localizedName, 'zh-Hant')).forEach((agent) => printAgent(agent));
  }
}

function showPopular(catalog) {
  console.log('熱門 agents：');
  popularAgents
    .map((name) => catalog.find((agent) => agent.englishName === name))
    .filter(Boolean)
    .forEach((agent, index) => printAgent(agent, index + 1));
}

function showNexusModes() {
  console.log('NEXUS 三種模式：');
  for (const [key, value] of Object.entries(nexusModes)) {
    console.log(`- ${value.title} (${key})：${value.summary}`);
  }
}

function printHelp() {
  console.log([
    'Agency 助手用法：',
    '  agency                     開啟互動選單',
    '  agency list                列出全部 agents',
    '  agency popular             看熱門 agents',
    '  agency search <關鍵字>      搜尋 agents',
    '  agency recommend <需求>    推薦最適合的 agents',
    '  agency prompt <名稱> <需求> 產生可複製提示',
    '  agency nexus               顯示 NEXUS 模式',
    '',
    '範例：',
    '  agency recommend 幫我做一個企業形象網站',
    '  agency prompt Backend Architect 幫我規劃 API 與資料庫'
  ].join('\n'));
}

async function ask(rl, question) {
  return new Promise((resolve) => rl.question(question, resolve));
}

async function startInteractive(catalog) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log('Agency 中文助手');
    console.log('1. 看熱門 agents');
    console.log('2. 依分類瀏覽');
    console.log('3. 搜尋 agent');
    console.log('4. 讓我根據需求推薦');
    console.log('5. 產生可複製啟動提示');
    console.log('6. 看 NEXUS 模式');
    const answer = (await ask(rl, '\n請輸入 1-6：')).trim();
    console.log('');

    if (answer === '1') return showPopular(catalog);
    if (answer === '2') return listByCategory(catalog);
    if (answer === '3') {
      const q = await ask(rl, '請輸入關鍵字：');
      const results = searchAgents(catalog, q).slice(0, 8);
      if (!results.length) return console.log('找不到符合的 agents。');
      results.forEach(({ agent }, index) => printAgent(agent, index + 1));
      return;
    }
    if (answer === '4') {
      const q = await ask(rl, '請直接描述你的需求：');
      const results = recommendAgents(catalog, q);
      if (!results.length) return console.log('目前沒有足夠相符的推薦，建議先用 Software Architect 或 Agents Orchestrator。');
      console.log('我建議你優先看這幾個：');
      results.forEach(({ agent }, index) => printAgent(agent, index + 1));
      return;
    }
    if (answer === '5') {
      const name = await ask(rl, '請輸入 agent 英文名稱，例如 Backend Architect：');
      const task = await ask(rl, '請輸入你的需求：');
      const agent = catalog.find((item) => item.englishName.toLowerCase() === name.trim().toLowerCase());
      if (!agent) return console.log('找不到這個 agent。');
      const prompt = buildActivationPrompt(agent, task);
      const filePath = savePromptFile('last-agency-prompt.txt', prompt);
      console.log('\n可複製提示：\n');
      console.log(prompt);
      console.log(`\n已保存到：${filePath}`);
      return;
    }
    if (answer === '6') {
      showNexusModes();
      return;
    }
    console.log('無效選項。');
  } finally {
    rl.close();
  }
}

function findAgentByName(catalog, rawName) {
  const normalized = rawName.trim().toLowerCase();
  return catalog.find((agent) =>
    agent.englishName.toLowerCase() === normalized ||
    agent.localizedName.toLowerCase() === normalized
  );
}

async function main() {
  ensureInstalled();
  const catalog = buildAgentCatalog();
  const [command, ...rest] = process.argv.slice(2);

  if (!command) {
    await startInteractive(catalog);
    return;
  }

  if (command === 'list') return listByCategory(catalog);
  if (command === 'popular') return showPopular(catalog);
  if (command === 'nexus') return showNexusModes();
  if (command === 'search') {
    const query = rest.join(' ').trim();
    if (!query) return printHelp();
    const results = searchAgents(catalog, query).slice(0, 10);
    if (!results.length) return console.log('找不到符合的 agents。');
    results.forEach(({ agent }, index) => printAgent(agent, index + 1));
    return;
  }
  if (command === 'recommend') {
    const requirement = rest.join(' ').trim();
    if (!requirement) return printHelp();
    const results = recommendAgents(catalog, requirement);
    if (!results.length) {
      console.log('目前沒有足夠相符的推薦，建議先看 Software Architect 或 Agents Orchestrator。');
      return;
    }
    console.log(`針對你的需求：${requirement}`);
    console.log('我建議你優先用：');
    results.forEach(({ agent }, index) => printAgent(agent, index + 1));
    return;
  }
  if (command === 'prompt') {
    const [name, ...taskParts] = rest;
    if (!name) return printHelp();
    const task = taskParts.join(' ').trim();
    const agent = findAgentByName(catalog, name);
    if (!agent) {
      console.log('找不到這個 agent。');
      return;
    }
    const prompt = buildActivationPrompt(agent, task || '[請填你的需求]');
    const filePath = savePromptFile('last-agency-prompt.txt', prompt);
    console.log(prompt);
    console.log(`\n已保存到：${filePath}`);
    return;
  }

  printHelp();
}

main().catch((error) => {
  console.error(`Agency 助手執行失敗：${error.message}`);
  process.exit(1);
});
