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
  headless: true, args: ['--no-sandbox', '--window-size=1400,950']
});
const logs = [], failures = [];
const check = (n, ok, d = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? ` — ${d}` : ''}`); if (!ok) failures.push(n); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const newUser = () => execFileSync(`${HELPERS}/new-tester.sh`, { encoding: 'utf8' }).trim();

async function device(user) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 1400, height: 950 });
  page.on('console', m => { if (['error','warning','warn'].includes(m.type())) logs.push(`[${user}] ${m.text()}`); });
  page.on('response', r => { if (r.status() === 403) logs.push(`[${user}:403] ${r.url().split('/').slice(-2).join('/')}`); });
  page.on('pageerror', e => logs.push(`[${user}:pageerror] ${e.message}`));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('form.login', { timeout: 30000 });
  const i = await page.$$('form.login input');
  await i[1].type(user); await i[2].type(PASSWORD);
  await page.click('form.login button[type=submit]');
  await page.waitForSelector('[data-cc-id="sidebar.settings"]', { timeout: 45000 });
  await page.waitForFunction(() => (window.__chatcraft?.services.resolve('transport').server?.roomList.rooms.length ?? 0) > 0, { timeout: 30000 });
  await expandSystemRooms(page);
  return page;
}
async function openGeneral(page) {
  await page.evaluate(() => {
    const k = window.__chatcraft, s = k.services.resolve('transport').server;
    const r = s.roomList.rooms.find(x => x.name === 'general') ?? s.roomList.rooms[0];
    k.call('rooms.open', [r.id]);
  });
  await page.waitForSelector('[data-cc-id="composer.input"]', { timeout: 25000 });
}

const userA = newUser(), userB = newUser();
console.log(`\n== 登录 ${userA} / ${userB}`);
const a = await device(userA), b = await device(userB);
await openGeneral(a); await openGeneral(b);

console.log('\n== 常驻群聊：进出提醒不渲染');
const joinRows = await a.evaluate(() => document.body.innerText.includes('有人加入了房间') || document.body.innerText.includes('有人离开了房间'));
check('时间线没有进出提醒', !joinRows);
// B 离开再回来，A 侧不应出现提醒
await b.evaluate(async () => {
  const k = window.__chatcraft, s = k.services.resolve('transport').server;
  const r = s.roomList.rooms.find(x => x.name === 'general');
  await k.call('rooms.leave', [s, r.id]);
});
await sleep(2000);
await b.evaluate(async () => {
  const k = window.__chatcraft, s = k.services.resolve('transport').server;
  const dir = await k.services.resolve('rooms').directory(s);
  const r = dir.find(x => x.name === 'general');
  await k.call('rooms.join', [s, r.id]);
});
await sleep(2500);
const afterRejoin = await a.evaluate(() => document.body.innerText.includes('有人加入了房间') || document.body.innerText.includes('有人离开了房间'));
check('成员进出后仍无提醒', !afterRejoin);

console.log('\n== 改昵称与头像');
await a.click('[data-cc-id="sidebar.settings"]');
await sleep(500);
await a.click('[data-cc-id="settings.tab:profile"]');
await a.waitForSelector('[data-cc-id="profile.display-name"]', { timeout: 15000 });
const nick = `阿测${Date.now().toString().slice(-4)}`;
await a.evaluate(() => { const el = document.querySelector('[data-cc-id="profile.display-name"]'); el.value = ''; });
await a.type('[data-cc-id="profile.display-name"]', nick);
await a.click('[data-cc-id="profile.save"]');
await sleep(2500);
const meA = await a.evaluate(() => window.__chatcraft.services.resolve('profile').me(window.__chatcraft.services.resolve('transport').server));
check('昵称已保存到服务端', meA?.displayName === nick, JSON.stringify(meA?.displayName));

const avatarFile = '/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/avatar.png';
execFileSync('/Users/tongtianhao/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python/bin/python3', ['-c',
  "from PIL import Image; im=Image.new('RGB',(200,200),(200,80,120)); im.save('/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/avatar.png')"]);
const input = await a.$('.profile-head input[type=file]');
await input.uploadFile(avatarFile);
await sleep(3500);
const meA2 = await a.evaluate(() => window.__chatcraft.services.resolve('profile').me(window.__chatcraft.services.resolve('transport').server));
check('头像已上传', Boolean(meA2?.avatarUrl), String(meA2?.avatarUrl).slice(0, 60));
await a.screenshot({ path: `${OUT}/pf1-profile.png` });

console.log('\n== 对方看到新昵称与头像');
await a.evaluate(() => { window.__chatcraft.call('settings.close', []); }).catch(() => {});
await a.evaluate(() => { window.__chatcraft.services.resolve('transport'); const ui = window.__chatcraft; });
// 回到会话并发消息
await a.evaluate(() => { const k = window.__chatcraft; k.events.emit('room.opened', { roomId: k.services.resolve('transport').server.roomList.rooms.find(r=>r.name==='general').id }); });
await sleep(800);
const stamp = Date.now().toString().slice(-6);
await a.waitForSelector('[data-cc-id="composer.input"]', { timeout: 20000 });
await a.type('[data-cc-id="composer.input"]', `昵称头像测试 ${stamp}`);
await a.keyboard.press('Enter');
const seen = await b.waitForFunction((t) => document.body.innerText.includes(t), { timeout: 30000 }, `昵称头像测试 ${stamp}`).then(()=>true).catch(()=>false);
check('B 收到消息', seen);
await sleep(2000);
const bView = await b.evaluate((n) => {
  const arts = [...document.querySelectorAll('[data-cc-id^="message.item:"]')];
  const target = arts.reverse().find(el => el.innerText.includes(n));
  const img = target?.querySelector('.avatar img');
  return { hasNick: target?.innerText.includes(n) ?? false, hasAvatar: Boolean(img), src: img?.src?.slice(0,50) ?? null };
}, nick);
check('B 看到 A 的新昵称', bView.hasNick, JSON.stringify(bView));
check('B 看到 A 的头像元素', bView.hasAvatar, bView.src ?? '');
const avatarLoaded = await b.evaluate(() => {
  const imgs = [...document.querySelectorAll('.avatar img')];
  return imgs.some((img) => img.complete && img.naturalWidth > 0);
});
check('头像图片真的加载出来了', avatarLoaded);
await b.screenshot({ path: `${OUT}/pf2-peer-view.png` });

console.log('\n== 群备注 / 群名片 / 群头像（个人视角）');
await a.evaluate(() => {
  const k = window.__chatcraft;
  const s = k.services.resolve('transport').server;
  const r = s.roomList.rooms.find(x => x.name === 'general');
  k.call('rooms.open', [r.id]);
});
await sleep(800);
await a.evaluate(() => { window.__chatcraft.call('room.manage-toggle', []); }).catch(() => {});
// 直接点群管理按钮
await a.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('群管理'));
  btn?.click();
});
await a.waitForSelector('[data-cc-id="room-manage.remark"]', { timeout: 15000 });
const remark = `我的群${Date.now().toString().slice(-3)}`;
await a.type('[data-cc-id="room-manage.remark"]', remark);
await a.type('[data-cc-id="room-manage.my-card"]', '群里的我');
await a.click('[data-cc-id="room-manage.save-prefs"]');
await sleep(1500);
const listLabel = await a.evaluate((r) => [...document.querySelectorAll('.room-name')].some(el => el.textContent.includes(r)), remark);
check('会话列表显示群备注', listLabel);
const titleLabel = await a.evaluate((r) => document.querySelector('.room-title h2')?.textContent?.includes(r) ?? false, remark);
check('房间标题显示群备注', titleLabel);
const roomAvatarInput = await a.$('[data-cc-id="room-manage.avatar-pick"]');
check('群头像入口存在', Boolean(roomAvatarInput));
await a.screenshot({ path: `${OUT}/pf3-room-prefs.png` });

console.log('\n== 群备注跨设备同步');
await a.evaluate(() => window.__chatcraft.sync.push());
await sleep(3500);
const a2 = await device(userA);
await sleep(4500);
const synced = await a2.evaluate((r) => [...document.querySelectorAll('.room-name')].some(el => el.textContent.includes(r)), remark);
check('换设备后群备注还在', synced);
const cardSynced = await a2.evaluate(() => {
  const k = window.__chatcraft;
  const s = k.services.resolve('transport').server;
  const r = s.roomList.rooms.find(x => x.name === 'general');
  return k.modules ? null : null;
});
await a2.screenshot({ path: `${OUT}/pf4-prefs-synced.png` });

console.log('\n== 控制台');
const noisy = logs.filter(l => !/favicon|permission reset/.test(l));
console.log(noisy.length ? noisy.slice(0, 10).join('\n') : '(无异常)');

await browser.close();
try { console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`, { encoding: 'utf8' }).trim()); } catch (e) { console.log('cleanup skipped'); }
console.log(failures.length ? `\nRESULT: FAILED (${failures.length})` : '\nRESULT: OK');
process.exitCode = failures.length ? 1 : 0;
