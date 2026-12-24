import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 系统会话（公告/大厅）默认折叠，测试要用它们时先展开。
 * 开关要等房间投影到达才渲染，所以先等它出现再点。
 */
async function expandSystemRooms(page) {
  await page.waitForSelector('[data-cc-id="rooms.system-toggle"]', { timeout: 30000 }).catch(() => {});
  await page.evaluate(() => {
    const toggle = document.querySelector('[data-cc-id="rooms.system-toggle"]');
    if (toggle && toggle.getAttribute('aria-expanded') === 'false') toggle.click();
  });
  await new Promise(r => setTimeout(r, 1200));
}
const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');


const URL = process.env.CC_URL ?? 'http://127.0.0.1:5173';
const OUT = '/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out';
fs.mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--no-sandbox', '--window-size=1280,800']
});

const logs = [];
async function newPage(label, context = browser) {
  const page = await context.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  page.on('console', (m) => logs.push(`[${label}:${m.type()}] ${m.text()}`));
  page.on('pageerror', (e) => logs.push(`[${label}:pageerror] ${e.message}`));
  return page;
}
const step = (name) => console.log(`\n== ${name}`);
const fail = (message) => {
  console.error(`FAIL: ${message}`);
  process.exitCode = 1;
};

const page = await newPage('alice');

step('open + login');
await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('form.login', { timeout: 20000 });
await page.screenshot({ path: `${OUT}/1-login.png` });
const inputs = await page.$$('form.login input');
await inputs[1].type('alice');
await inputs[2].type('ChatCraft!2026#dev');
await page.click('form.login button[type=submit]');

await expandSystemRooms(page);
await page
  .waitForSelector('.room-item', { timeout: 30000 })
  .catch(() => fail('room list did not appear'));
await page.screenshot({ path: `${OUT}/2-rooms.png` });
const rooms = await page.$$eval('.room-item', (nodes) =>
  nodes.map((n) => (n.querySelector('.room-name') ?? n).textContent.trim())
);
console.log('rooms:', rooms.join(' | '));

step('open general');
const generalIndex = rooms.findIndex((name) => name === 'general');
if (generalIndex < 0) fail('no general room');
const roomButtons = await page.$$('.room-item');
await roomButtons[Math.max(generalIndex, 0)].click();
await page.waitForSelector('.messages', { timeout: 15000 });

step('send via UI');
await page.type('.composer textarea', 'hello from chatcraft UI');
await page.keyboard.press('Enter');
await page
  .waitForFunction(() => document.body.innerText.includes('hello from chatcraft UI'), { timeout: 15000 })
  .catch(() => fail('UI message not shown'));

step('send via automation (AI-native path)');
await page.evaluate(async () => {
  const k = window.__chatcraft;
  await k.automation.invoke('composer.input', 'set', { value: 'sent by automation invoke' });
  await k.automation.invoke('composer.send', 'press');
});
await page
  .waitForFunction(() => document.body.innerText.includes('sent by automation invoke'), { timeout: 25000 })
  .catch(() => fail('automation message not shown'));

step('send CEP envelope message');
const envelope = [
  '午饭投票（fallback 文本）',
  '',
  '```chatcraft',
  JSON.stringify({
    v: 1,
    type: 'com.example.poll',
    payload: { question: '午饭吃什么', options: ['面', '饭', '随便'] }
  }),
  '```'
].join('\n');
await page.evaluate(async (value) => {
  const k = window.__chatcraft;
  await k.automation.invoke('composer.input', 'set', { value });
  await k.automation.invoke('composer.send', 'press');
}, envelope);
await page
  .waitForFunction(() => document.body.innerText.includes('com.example.poll'), { timeout: 15000 })
  .catch(() => fail('CEP envelope not rendered'));
await page.screenshot({ path: `${OUT}/3-messages.png` });

step('automation tree + kernel state');
const summary = await page.evaluate(() => {
  const k = window.__chatcraft;
  const counts = {};
  for (const event of k.events.log) counts[event.type] = (counts[event.type] ?? 0) + 1;
  return {
    plugins: k.plugins.list().map((p) => `${p.id}@${p.version}`),
    services: k.services.providers().map((p) => `${p.serviceId}←${p.pluginId}`),
    nodes: k.automation.tree().map((n) => `${n.id} [${n.role}] ${n.label}`),
    renderers: k.renderers.list().map((r) => `${r.id} (${Array.isArray(r.types) ? r.types.join(',') : r.types})`),
    events: counts,
    messages: [...document.querySelectorAll('.message .text, .message .ext-type')].map((n) => n.textContent.trim())
  };
});
console.log(JSON.stringify(summary, null, 2));

step('realtime from a second account (bob)');
// 每个账号一个独立浏览器上下文：@chatto/client 的 device storage 假定一个设备只有一个会话。
const bobContext = await browser.createBrowserContext();
const bob = await newPage('bob', bobContext);
await bob.goto(URL, { waitUntil: 'domcontentloaded' });
await bob.waitForSelector('form.login', { timeout: 20000 });
const bobInputs = await bob.$$('form.login input');
await bobInputs[1].type('bob');
await bobInputs[2].type('ChatCraft!2026#dev');
await bob.click('form.login button[type=submit]');
await expandSystemRooms(bob);
const bobReady = await bob
  .waitForSelector('.room-item', { timeout: 30000 })
  .then(() => true)
  .catch(() => false);
if (!bobReady) {
  fail('bob could not sign in');
} else {
  const bobRooms = await bob.$$eval('.room-item', (nodes) =>
    nodes.map((n) => (n.querySelector('.room-name') ?? n).textContent.trim())
  );
  console.log('bob rooms:', bobRooms.join(' | '));
  const bobGeneral = bobRooms.indexOf('general');
  if (bobGeneral < 0) {
    fail('bob cannot see general');
  } else {
    const bobButtons = await bob.$$('.room-item');
    await bobButtons[bobGeneral].click();
    await bob.waitForSelector('.composer textarea', { timeout: 15000 });
    await bob.type('.composer textarea', 'hello from bob, realtime');
    await bob.keyboard.press('Enter');
    await page
      .waitForFunction(() => document.body.innerText.includes('hello from bob, realtime'), { timeout: 20000 })
      .then(() => console.log('alice received bob message in realtime'))
      .catch(() => fail('alice did not receive bob message in realtime'));
    await page.screenshot({ path: `${OUT}/4-realtime.png` });
  }
}

step('console output');
const noisy = logs.filter((line) => /error|warn|pageerror/i.test(line));
console.log(noisy.length ? noisy.join('\n') : '(no warnings or errors)');

await browser.close();
// 测完即清：删掉本轮创建的测试账号，只留 alice/bob。
try {
  const { execFileSync } = await import('node:child_process');
  console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`, { encoding: 'utf8' }).trim());
} catch (error) {
  console.log('cleanup skipped:', error.message);
}
console.log(process.exitCode ? '\nRESULT: FAILED' : '\nRESULT: OK');
