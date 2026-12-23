import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');


const URL = process.env.CC_URL ?? 'http://127.0.0.1:5173';
const OUT = '/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out';
const PASSWORD = 'ChatCraft!2026#dev';
fs.mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--no-sandbox', '--window-size=1400,950']
});
const logs = [];
const failures = [];
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(name);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const newUser = () => execFileSync(`${HELPERS}/new-tester.sh`, { encoding: 'utf8' }).trim();

async function device(user) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport({ width: 1400, height: 950 });
  page.on('console', (m) => {
    if (['error', 'warning', 'warn'].includes(m.type())) logs.push(`[${user}:${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => logs.push(`[${user}:pageerror] ${e.message}`));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('form.login', { timeout: 30000 });
  const inputs = await page.$$('form.login input');
  await inputs[1].type(user);
  await inputs[2].type(PASSWORD);
  await page.click('form.login button[type=submit]');
  await page.waitForSelector('[data-cc-id="sidebar.settings"]', { timeout: 45000 });
  await page.waitForFunction(
    () => (window.__chatcraft?.services.resolve('transport').server?.roomList.rooms.length ?? 0) > 0,
    { timeout: 30000 }
  );
  return page;
}

const userA = newUser();
const userB = newUser();
console.log(`\n== 设备 A：${userA} 加好友 ${userB}`);
const a = await device(userA);

// A 搜到 B 并发请求
const sent = await a.evaluate(async (target) => {
  const k = window.__chatcraft;
  const server = k.services.resolve('transport').server;
  const service = k.services.resolve('contacts');
  const found = await service.search(server, target);
  if (found.length === 0) return 'not-found';
  await service.sendRequest(server, found[0], '跨设备好友测试');
  return 'sent';
}, userB);
check('A 发出好友请求', sent === 'sent', sent);

console.log('\n== 设备 B：接受请求');
const b = await device(userB);
await sleep(2500);
const accepted = await b.evaluate(async () => {
  const k = window.__chatcraft;
  const server = k.services.resolve('transport').server;
  const service = k.services.resolve('contacts');
  const incoming = service.state.requests.filter((r) => r.direction === 'incoming' && r.status === 'pending');
  if (incoming.length === 0) return 'no-request';
  await service.accept(server, incoming[0].id);
  return 'accepted';
});
check('B 接受好友请求', accepted === 'accepted', accepted);
await sleep(3000);

const friendsA = await a.evaluate(() => window.__chatcraft.services.resolve('contacts').state.friends.map((f) => f.login));
const friendsB = await b.evaluate(() => window.__chatcraft.services.resolve('contacts').state.friends.map((f) => f.login));
check('A 的好友库有 B', friendsA.includes(userB), JSON.stringify(friendsA));
check('B 的好友库有 A', friendsB.includes(userA), JSON.stringify(friendsB));

// 确保写进服务端
await a.evaluate(() => window.__chatcraft.sync.push());
await sleep(3500);
const syncA = await a.evaluate(() => ({ ...window.__chatcraft.sync.state }));
check('A 同步成功', syncA.status === 'synced', JSON.stringify(syncA));

console.log('\n== 设备 A2：同账号全新上下文（模拟换设备）');
const a2 = await device(userA);
await sleep(5000);
const friendsA2 = await a2.evaluate(() => window.__chatcraft.services.resolve('contacts').state.friends.map((f) => f.login));
const syncA2 = await a2.evaluate(() => ({ ...window.__chatcraft.sync.state }));
check('换设备后好友库自动恢复', friendsA2.includes(userB), JSON.stringify(friendsA2));
check('新设备同步状态正常', syncA2.status === 'synced', JSON.stringify(syncA2));
await a2.screenshot({ path: `${OUT}/cf1-friends-synced.png` });

console.log('\n== 换设备后能直接私聊');
const dmOk = await a2.evaluate(async (target) => {
  const k = window.__chatcraft;
  const friend = k.services.resolve('contacts').state.friends.find((f) => f.login === target);
  if (!friend) return 'no-friend';
  if (!friend.dmRoomId) return 'no-dm-room';
  k.call('rooms.open', [friend.dmRoomId]);
  return 'opened';
}, userB);
check('好友记录带私聊房间 id', dmOk === 'opened', dmOk);
if (dmOk === 'opened') {
  await a2.waitForSelector('[data-cc-id="composer.input"]', { timeout: 20000 });
  const stamp = Date.now().toString().slice(-6);
  await a2.type('[data-cc-id="composer.input"]', `换设备私聊 ${stamp}`);
  await a2.keyboard.press('Enter');
  const got = await b
    .waitForFunction((t) => document.body.innerText.includes(t), { timeout: 30000 }, `换设备私聊 ${stamp}`)
    .then(() => true)
    .catch(async () => {
      await b.evaluate((target) => {
        const k = window.__chatcraft;
        const friend = k.services.resolve('contacts').state.friends.find((f) => f.login === target);
        if (friend?.dmRoomId) k.call('rooms.open', [friend.dmRoomId]);
      }, userA);
      return b
        .waitForFunction((t) => document.body.innerText.includes(t), { timeout: 25000 }, `换设备私聊 ${stamp}`)
        .then(() => true)
        .catch(() => false);
    });
  check('换设备后私聊消息对方能收到', got);
}

console.log('\n== 控制台');
const noisy = logs.filter((l) => !/favicon|permission reset/.test(l));
console.log(noisy.length ? noisy.slice(0, 10).join('\n') : '(无异常)');

await browser.close();
try {
  console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`, { encoding: 'utf8' }).trim());
} catch (error) {
  console.log('cleanup skipped:', error.message);
}
console.log(failures.length ? `\nRESULT: FAILED (${failures.length})` : '\nRESULT: OK');
process.exitCode = failures.length ? 1 : 0;
