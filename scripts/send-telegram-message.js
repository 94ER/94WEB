const fs = require('fs');
const path = require('path');

function loadEnv(envPath) {
  if (!fs.existsSync(envPath)) {
    return;
  }
  const lines = fs.readFileSync(envPath, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/);
  for (const line of lines) {
    if (!line || line.trim().startsWith('#')) continue;
    const idx = line.indexOf('=');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

async function main() {
  const root = path.join(__dirname, '..');
  loadEnv(path.join(root, 'config', '.env'));

  const payloadPath = process.argv[2];
  if (!payloadPath) {
    throw new Error('Usage: node scripts/send-telegram-message.js <payload.json>');
  }

  const absolutePayloadPath = path.resolve(payloadPath);
  const payload = JSON.parse(fs.readFileSync(absolutePayloadPath, 'utf8').replace(/^\uFEFF/, ''));
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    throw new Error('TELEGRAM_BOT_TOKEN is missing.');
  }

  const asciiSafeBody = JSON.stringify(payload).replace(/[\u007f-\uffff]/g, (ch) => {
    return `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`;
  });

  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json; charset=utf-8'
    },
    body: asciiSafeBody
  });

  const json = await res.json();
  if (!json.ok) {
    throw new Error(json.description || 'sendMessage failed');
  }

  process.stdout.write(`${JSON.stringify(json)}\n`);
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
});
