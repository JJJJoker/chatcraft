import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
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

async function device(user, viewport = { width: 1400, height: 950 }) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport(viewport);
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
  await expandSystemRooms(page);
  return page;
}

async function openGeneral(page) {
  await page.waitForFunction(
    () => (window.__chatcraft?.services.resolve('transport').server?.roomList.rooms.length ?? 0) > 0,
    { timeout: 30000 }
  );
  await page.evaluate(() => {
    const k = window.__chatcraft;
    const server = k.services.resolve('transport').server;
    const room = server.roomList.rooms.find((r) => r.name === 'general') ?? server.roomList.rooms[0];
    k.call('rooms.open', [room.id]);
  });
  await page.waitForSelector('[data-cc-id="composer.input"]', { timeout: 25000 });
}

const userA = newUser();
const userB = newUser();
console.log(`\n== 登录两个账号：${userA} / ${userB}`);
const a = await device(userA);
const b = await device(userB);
await openGeneral(a);
// B 先打开一次建立时间线，随后离开房间；否则「打开即已读」不会有未读。
await openGeneral(b);
check('两端都进入会话', true);

console.log('\n== 附件：上传图片并发送');
// 造一张小图
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAWklEQVR42u3PMQEAAAgDoJnc6BpjDyQgd1XsRQQIECBAgAABAgQIECBAgAABAgQIECBAgAABAgQIECBAgAABAgQIECBAgAABAgQIECBAgAABAgQIvBhSIAH/RtKzAAAAAElFTkSuQmCC',
  'base64'
);
fs.writeFileSync('/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/real.png', png);
const fileInput = await a.$('.composer input[type=file]');
await fileInput.uploadFile('/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/real.png');
await a.waitForFunction(() => document.querySelectorAll('.pending .chip-file').length > 0, { timeout: 30000 });
check('附件已进入待发送区', true);
const stamp = Date.now().toString().slice(-6);
await a.type('[data-cc-id="composer.input"]', `带图消息 ${stamp}`);
await a.click('[data-cc-id="composer.send"]');
await sleep(2500);
const sentHasImage = await a.evaluate(() => document.querySelectorAll('.attachment img').length > 0);
check('发送后本地显示图片', sentHasImage);
const received = await b
  .waitForFunction((t) => document.body.innerText.includes(t), { timeout: 30000 }, `带图消息 ${stamp}`)
  .then(() => true)
  .catch(() => false);
check('对端收到该消息', received);
const peerImage = await b.evaluate(() => document.querySelectorAll('.attachment img').length > 0);
check('对端也渲染出图片', peerImage);
await a.screenshot({ path: `${OUT}/bf1-attachment.png` });

console.log('\n== 表情回应');
const reacted = await b.evaluate(async (t) => {
  const articles = [...document.querySelectorAll('[data-cc-id^="message.item:"]')];
  const target = articles.reverse().find((el) => el.innerText.includes(t));
  if (!target) return 'no-message';
  const add = target.querySelector('[data-cc-id^="reaction.add:"]');
  if (!add) return 'no-add-button';
  add.click();
  await new Promise((r) => setTimeout(r, 400));
  const picker = [...target.querySelectorAll('.picker-row .reaction')];
  if (picker.length === 0) return 'no-picker';
  picker[0].click();
  return 'clicked';
}, `带图消息 ${stamp}`);
check('对端点了表情', reacted === 'clicked', reacted);
const reactionVisible = await a
  .waitForFunction(
    () => [...document.querySelectorAll('.reaction')].some((el) => /\d/.test(el.textContent)),
    { timeout: 25000 }
  )
  .then(() => true)
  .catch(() => false);
check('发起端看到回应计数', reactionVisible);
const emojiShown = await a.evaluate(() =>
  [...document.querySelectorAll('.reaction')].map((el) => el.textContent.trim()).filter((t) => /\d/.test(t))
);
check('回应显示为 emoji 而非反应名', emojiShown.some((t) => /[^\x00-\x7F]/.test(t)), JSON.stringify(emojiShown));
await b.screenshot({ path: `${OUT}/bf2-reaction.png` });

console.log('\n== 消息搜索');
await a.click('[data-cc-id="room.search-toggle"]');
await a.waitForSelector('[data-cc-id="search.input"]', { timeout: 15000 });
await a.type('[data-cc-id="search.input"]', `带图消息 ${stamp}`);
await a.click('[data-cc-id="search.submit"]');
const found = await a
  .waitForFunction((t) => [...document.querySelectorAll('.result-body')].some((el) => el.textContent.includes(t)), { timeout: 30000 }, `带图消息 ${stamp}`)
  .then(() => true)
  .catch(() => false);
check('搜索命中刚发的消息', found);
if (found) {
  await a.evaluate(() => document.querySelector('.result')?.click());
  await sleep(1500);
  const closed = await a.evaluate(() => !document.querySelector('[data-cc-id="search.panel"]'));
  check('点结果跳回会话并关闭面板', closed);
}
await a.screenshot({ path: `${OUT}/bf3-search.png` });

console.log('\n== 未读徽标');
// B 回到列表（不停留在房间里），A 再连发几条
await b.evaluate(() => {
  const k = window.__chatcraft;
  k.services.resolve('transport').server.rooms.messages; // 保持引用
  window.__chatcraft.call('rooms.open', ['__none__']);
});
await sleep(800);
for (let i = 0; i < 3; i++) {
  await a.type('[data-cc-id="composer.input"]', `未读测试 ${stamp}-${i}`);
  await a.keyboard.press('Enter');
  await sleep(700);
}
const badgeSeen = await b
  .waitForFunction(() => document.querySelectorAll('.room-item .badge').length > 0, { timeout: 30000 })
  .then(() => true)
  .catch(() => false);
check('会话列表出现未读徽标', badgeSeen);
await b.screenshot({ path: `${OUT}/bf4-unread.png` });

console.log('\n== 通知能力');
const notifyState = await a.evaluate(() => {
  const k = window.__chatcraft;
  const n = k.services.resolve('notifications');
  const server = k.services.resolve('transport').server;
  return {
    desktop: n.desktopState(),
    vapid: Boolean(server.serverInfo.vapidPublicKey),
    summary: n.summary(server),
    searchReady: null
  };
});
check('服务端已下发 VAPID 公钥', notifyState.vapid, JSON.stringify(notifyState.summary));
check('桌面通知 API 可用', notifyState.desktop !== 'unsupported', notifyState.desktop);
const swOk = await a.evaluate(async () => {
  if (!('serviceWorker' in navigator)) return false;
  try {
    const swUrl = new URL('sw.js', document.baseURI);
    const scope = new URL('./', document.baseURI).pathname;
    const reg = await navigator.serviceWorker.register(swUrl.pathname, { scope });
    return Boolean(reg);
  } catch (error) {
    return 'ERR ' + error.message;
  }
});
check('Service Worker 可注册', swOk === true, String(swOk));

console.log('\n== 响应式：窄屏一次一栏');
const mobile = await device(newUser(), { width: 390, height: 844 });
await sleep(1500);
const listOnly = await mobile.evaluate(() => {
  const sidebar = document.querySelector('.sidebar');
  const room = document.querySelector('.room');
  return {
    pane: document.querySelector('.main')?.dataset.pane,
    sidebarVisible: sidebar ? getComputedStyle(sidebar).display !== 'none' : false,
    roomVisible: room ? getComputedStyle(room).display !== 'none' : false
  };
});
check('窄屏初始只显示会话列表', listOnly.sidebarVisible && !listOnly.roomVisible, JSON.stringify(listOnly));
await mobile.screenshot({ path: `${OUT}/bf5-mobile-list.png` });
await mobile.evaluate(() => {
  const k = window.__chatcraft;
  const server = k.services.resolve('transport').server;
  const room = server.roomList.rooms.find((r) => r.name === 'general') ?? server.roomList.rooms[0];
  k.call('rooms.open', [room.id]);
});
await sleep(1800);
const chatOnly = await mobile.evaluate(() => {
  const sidebar = document.querySelector('.sidebar');
  const room = document.querySelector('.room');
  const back = document.querySelector('[data-cc-id="room.back"]');
  return {
    pane: document.querySelector('.main')?.dataset.pane,
    sidebarVisible: sidebar ? getComputedStyle(sidebar).display !== 'none' : false,
    roomVisible: room ? getComputedStyle(room).display !== 'none' : false,
    backVisible: back ? getComputedStyle(back).display !== 'none' : false,
    overflowX: document.documentElement.scrollWidth <= window.innerWidth + 1
  };
});
check('打开会话后只显示聊天栏', !chatOnly.sidebarVisible && chatOnly.roomVisible, JSON.stringify(chatOnly));
check('窄屏出现返回按钮', chatOnly.backVisible);
check('窄屏无横向溢出', chatOnly.overflowX);
await mobile.screenshot({ path: `${OUT}/bf6-mobile-chat.png` });
await mobile.click('[data-cc-id="room.back"]');
await sleep(900);
const backToList = await mobile.evaluate(() => document.querySelector('.main')?.dataset.pane);
check('返回按钮回到列表', backToList === 'list', backToList);

console.log('\n== PWA');
const pwa = await a.evaluate(async () => {
  const manifest = document.querySelector('link[rel=manifest]')?.getAttribute('href');
  const response = manifest ? await fetch(manifest) : null;
  const data = response?.ok ? await response.json() : null;
  return { manifest, name: data?.name, display: data?.display, icons: data?.icons?.length ?? 0 };
});
check('manifest 可加载且配置正确', pwa.name === 'ChatCraft' && pwa.display === 'standalone' && pwa.icons >= 2, JSON.stringify(pwa));

console.log('\n== 控制台');
const noisy = logs.filter((l) => !/favicon|permission reset|Notification permission/.test(l));
console.log(noisy.length ? noisy.slice(0, 12).join('\n') : '(无异常)');

await browser.close();
try {
  console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`, { encoding: 'utf8' }).trim());
} catch (error) {
  console.log('cleanup skipped:', error.message);
}
console.log(failures.length ? `\nRESULT: FAILED (${failures.length})` : '\nRESULT: OK');
process.exitCode = failures.length ? 1 : 0;
