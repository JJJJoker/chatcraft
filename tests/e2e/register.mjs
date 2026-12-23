import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');


const URL = process.env.CC_URL ?? 'https://yuntan.tth-test.top/chatcraft/app/';
const OUT = '/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out';
const PASSWORD = 'ChatCraft!2026#dev';
const EMAIL = '136327424@qq.com';
fs.mkdirSync(OUT, { recursive: true });

const stamp = Date.now().toString().slice(-6);
const USERS = [`same${stamp}a`, `same${stamp}b`];

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--no-sandbox', '--window-size=1280,950']
});
const logs = [];
const failures = [];
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(name);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function registerViaUi(user) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport({ width: 1280, height: 950 });
  page.on('console', (m) => {
    if (['error', 'warning', 'warn'].includes(m.type())) logs.push(`[${user}:${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => logs.push(`[${user}:pageerror] ${e.message}`));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-cc-id="auth.go-register"]', { timeout: 30000 });
  await page.click('[data-cc-id="auth.go-register"]');
  await page.waitForSelector('[data-cc-id="register.login"]', { timeout: 15000 });
  await page.type('[data-cc-id="register.login"]', user);
  const passwords = await page.$$('form.login input[type=password]');
  await passwords[0].type(PASSWORD);
  await passwords[1].type(PASSWORD);
  await page.type('[data-cc-id="register.email"]', EMAIL);
  await page.screenshot({ path: `${OUT}/reg-${user}.png` });
  await page.click('[data-cc-id="register.complete"]');
  const ok = await page
    .waitForSelector('[data-cc-id="sidebar.settings"]', { timeout: 45000 })
    .then(() => true)
    .catch(() => false);
  const err = await page.evaluate(() => document.querySelector('.login .error')?.textContent ?? null);
  return { page, ok, err };
}

console.log(`\n== 同一邮箱注册两个账号：${USERS.join(' / ')}`);
const a = await registerViaUi(USERS[0]);
check(`账号 ${USERS[0]} 注册并登录成功`, a.ok, a.err ?? '');
const b = await registerViaUi(USERS[1]);
check(`账号 ${USERS[1]} 用同一邮箱也注册成功`, b.ok, b.err ?? '');

if (a.ok && b.ok) {
  console.log('\n== 两个账号各自独立');
  // 房间列表经 realtime 投影到达，稍等它就绪
  for (const page of [a.page, b.page]) {
    await page.waitForFunction(
      () => (window.__chatcraft?.services.resolve('transport').server?.roomList.rooms.length ?? 0) > 0,
      { timeout: 30000 }
    ).catch(() => {});
  }
  const infoA = await a.page.evaluate(() => ({
    login: window.__chatcraft.services.resolve('transport').server?.viewerUser?.login,
    rooms: window.__chatcraft.services.resolve('transport').server?.roomList.rooms.length
  }));
  const infoB = await b.page.evaluate(() => ({
    login: window.__chatcraft.services.resolve('transport').server?.viewerUser?.login,
    rooms: window.__chatcraft.services.resolve('transport').server?.roomList.rooms.length
  }));
  check('两个账号身份不同', infoA.login !== infoB.login, `${infoA.login} vs ${infoB.login}`);
  check('新账号已加入默认房间', (infoA.rooms ?? 0) > 0 && (infoB.rooms ?? 0) > 0, `${infoA.rooms} / ${infoB.rooms}`);

  console.log('\n== 互发消息');
  const send = async (page, text) => {
    await page.evaluate(() => {
      const k = window.__chatcraft;
      const server = k.services.resolve('transport').server;
      const room = server.roomList.rooms.find((r) => r.name === 'general') ?? server.roomList.rooms[0];
      k.call('rooms.open', [room.id]);
    });
    await page.waitForSelector('[data-cc-id="composer.input"]', { timeout: 20000 });
    await page.type('[data-cc-id="composer.input"]', text);
    await page.keyboard.press('Enter');
  };
  const msg = `同邮箱多账号测试 ${stamp}`;
  await send(a.page, msg);
  const received = await b.page
    .waitForFunction((t) => document.body.innerText.includes(t), { timeout: 40000 }, msg)
    .then(() => true)
    .catch(async () => {
      // B 可能还没打开房间，打开后再等
      await b.page.evaluate(() => {
        const k = window.__chatcraft;
        const server = k.services.resolve('transport').server;
        const room = server.roomList.rooms.find((r) => r.name === 'general') ?? server.roomList.rooms[0];
        k.call('rooms.open', [room.id]);
      });
      return b.page
        .waitForFunction((t) => document.body.innerText.includes(t), { timeout: 25000 }, msg)
        .then(() => true)
        .catch(() => false);
    });
  check('两个账号能互相收发消息', received);
  await a.page.screenshot({ path: `${OUT}/reg-chat.png` });
}

console.log('\n== 控制台');
const noisy = logs.filter((l) => !/favicon|permission reset/.test(l));
console.log(noisy.length ? noisy.slice(0, 10).join('\n') : '(无异常)');

await browser.close();
// 测完即清：删掉本轮创建的测试账号，只留 alice/bob。
try {
  const { execFileSync } = await import('node:child_process');
  console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`, { encoding: 'utf8' }).trim());
} catch (error) {
  console.log('cleanup skipped:', error.message);
}
console.log(`\n测试账号（稍后清理）：${USERS.join(' ')}`);
fs.writeFileSync('/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/reg-users.txt', USERS.join('\n'));
console.log(failures.length ? `\nRESULT: FAILED (${failures.length})` : '\nRESULT: OK');
process.exitCode = failures.length ? 1 : 0;
