import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';

import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');

const SHOTS = '/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/docs/screenshots';
const URL = 'https://yuntan.tth-test.top/chatcraft/app/';
const PW = 'ChatCraft!2026#dev';
const EP = 'DemoPhrase!2026';

const b = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true, args: ['--no-sandbox']
});
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const newUser = () => execFileSync(`${HELPERS}/new-tester.sh`, { encoding: 'utf8' }).trim();

async function dev(u) {
  const c = await b.createBrowserContext();
  const p = await c.newPage();
  await p.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 });
  await p.goto(URL, { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('form.login');
  const i = await p.$$('form.login input');
  await i[1].type(u); await i[2].type(PW);
  await p.click('form.login button[type=submit]');
  await p.waitForSelector('[data-cc-id="sidebar.settings"]', { timeout: 45000 });
  await p.waitForFunction(() => (window.__chatcraft?.services.resolve('transport').server?.roomList.rooms.length ?? 0) > 0, { timeout: 30000 });
  return p;
}

async function profile(p, name, color) {
  const f = `/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/e2ee-${name}.png`;
  execFileSync('/Users/tongtianhao/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python/bin/python3', ['-c',
    `from PIL import Image, ImageDraw\nim=Image.new('RGB',(240,240),${color})\nd=ImageDraw.Draw(im)\nd.ellipse([60,52,180,172],fill=(255,255,255))\nd.ellipse([88,150,152,232],fill=(255,255,255))\nim.save('${f}')`]);
  await p.evaluate(() => document.querySelector('[data-cc-id="sidebar.settings"]').click());
  await sleep(700);
  await p.evaluate(() => document.querySelector('[data-cc-id="settings.tab:profile"]').click());
  await p.waitForSelector('[data-cc-id="profile.display-name"]', { timeout: 15000 });
  await p.evaluate((n) => { document.querySelector('[data-cc-id="profile.display-name"]').value = n; }, name);
  await p.evaluate(() => document.querySelector('[data-cc-id="profile.save"]').click());
  await sleep(2200);
  const inp = await p.$('.profile-head input[type=file]');
  await inp.uploadFile(f);
  await sleep(3200);
  await p.evaluate(() => document.querySelector('[data-cc-id="settings.close"]').click());
  await sleep(700);
}

async function openE2eeTab(p) {
  await p.evaluate(() => document.querySelector('[data-cc-id="sidebar.settings"]').click());
  await sleep(800);
  await p.evaluate(() => document.querySelector('[data-cc-id="settings.tab:e2ee"]').click());
  await sleep(1400);
}

async function createId(p) {
  await p.evaluate((pw) => {
    for (const id of ['e2ee.create-password', 'e2ee.create-confirm']) {
      const e = document.querySelector(`[data-cc-id="${id}"]`);
      if (e) { e.value = pw; e.dispatchEvent(new Event('input', { bubbles: true })); }
    }
  }, EP);
  await sleep(500);
  await p.evaluate(() => document.querySelector('[data-cc-id="e2ee.create"]').click());
  await p.waitForFunction(() => window.__chatcraft.e2ee.state === 'unlocked', { timeout: 40000 });
  await sleep(1500);
}

async function enableRoom(p, rid) {
  return p.evaluate(async (r) => {
    const k = window.__chatcraft, s = k.services.resolve('transport').server;
    k.e2ee.enableRoom(r);
    const o = k.e2ee.offerPayload();
    const body = '🔐 已开启端到端加密\n\n```chatcraft\n' +
      JSON.stringify({ v: 1, type: 'top.chatcraft.e2ee.offer', payload: o }) + '\n```';
    try { await k.call('messages.send', [s, r, body]); return true; }
    catch (e) { return String(e.message ?? e); }
  }, rid);
}

const ua = newUser(), ub = newUser();
const A = await dev(ua), B = await dev(ub);
await profile(A, '林一', '(92,124,250)');
await profile(B, '周砚', '(232,122,93)');

const idB = await B.evaluate(() => window.__chatcraft.services.resolve('transport').server.viewerId);
const loginB = await B.evaluate(() => window.__chatcraft.services.resolve('transport').server.viewerUser?.login ?? '');

// 互加好友：A 发请求，B 接受。这样私聊标题显示人名而不是登录名。
await A.evaluate(async (login) => {
  const k = window.__chatcraft, s = k.services.resolve('transport').server;
  const found = await k.call('contacts.search', [s, login]).catch(() => []);
  const target = Array.isArray(found) ? found[0] : null;
  if (target) await k.call('contacts.sendRequest', [s, target, '一起对一下合同']).catch(() => {});
}, loginB);
await sleep(2500);
const accepted = await B.evaluate(async () => {
  const k = window.__chatcraft, s = k.services.resolve('transport').server;
  const reqs = k.services.resolve('contacts').state.requests ?? [];
  const incoming = reqs.find(r => r.direction === 'incoming' && r.status === 'pending');
  if (!incoming) return 'no-request';
  try { await k.call('contacts.accept', [s, incoming.id]); return true; }
  catch (e) { return String(e.message ?? e); }
});
console.log('  好友接受:', accepted);
await sleep(3000);
// 通过好友面板设备注：点「备注」→ 填输入框 → 点「保存」。
async function setRemarkVia(page, name) {
  await page.evaluate(() => document.querySelector('[data-cc-id="sidebar.tab:core.tab.friends"]')?.click());
  await sleep(2000);
  const ok = await page.evaluate((n) => {
    const item = document.querySelector('.friend');
    if (!item) return 'no-friend';
    const editBtn = [...item.querySelectorAll('button')].find(b => b.textContent.trim() === '备注');
    if (!editBtn) return 'no-edit-btn';
    editBtn.click();
    return true;
  }, name);
  await sleep(1200);
  const saved = await page.evaluate((n) => {
    const input = document.querySelector('.friend input[placeholder="备注名"]');
    if (!input) return 'no-input';
    input.value = n;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const btn = [...document.querySelectorAll('.friend button')].find(b => b.textContent.trim() === '保存');
    if (!btn) return 'no-save';
    btn.click();
    return true;
  }, name);
  await sleep(1500);
  console.log(`  备注 ${name}:`, ok, saved);
  await page.evaluate(() => document.querySelector('[data-cc-id="sidebar.tab:core.tab.rooms"]')?.click());
  await sleep(1200);
}
await setRemarkVia(A, '周砚');
await setRemarkVia(B, '林一');

const dm = await A.evaluate(async (peer) => {
  const k = window.__chatcraft, s = k.services.resolve('transport').server;
  const r = await k.call('rooms.startDM', [s, [peer]]);
  return r?.id;
}, idB);
await sleep(2000);

await openE2eeTab(A);
await A.screenshot({ path: `${SHOTS}/e2ee-setup.png` });
console.log(' e2ee-setup');
await createId(A);
await A.screenshot({ path: `${SHOTS}/e2ee-unlocked.png` });
console.log(' e2ee-unlocked');
await A.evaluate(() => document.querySelector('[data-cc-id="settings.close"]').click());
await sleep(700);

await openE2eeTab(B);
await createId(B);
await B.evaluate(() => document.querySelector('[data-cc-id="settings.close"]').click());
await sleep(700);

await B.evaluate((rid) => window.__chatcraft.call('rooms.open', [rid]), dm);
await sleep(2500);
await enableRoom(B, dm);
await sleep(3500);
await A.evaluate((rid) => window.__chatcraft.call('rooms.open', [rid]), dm);
await sleep(3500);
await enableRoom(A, dm);
await sleep(3500);

const lines = [
  [A, '这份合同细节只发你，别转群里'],
  [B, '收到，我看完就删'],
  [A, '服务器那边也看不到内容吧？'],
  [B, '对，它只存密文 🔒']
];
for (const [p, t] of lines) {
  await p.evaluate(async ({ rid, text }) => {
    const k = window.__chatcraft, s = k.services.resolve('transport').server;
    await k.call('messages.send', [s, rid, text]);
  }, { rid: dm, text: t });
  await sleep(2200);
}

await A.evaluate(() => { window.__chatcraft.ui.roomSide = true; });
await sleep(2500);
await A.screenshot({ path: `${SHOTS}/e2ee-chat.png` });
console.log(' e2ee-chat');
await B.evaluate(() => { window.__chatcraft.ui.roomSide = true; });
await sleep(2500);
await B.screenshot({ path: `${SHOTS}/e2ee-panel.png` });
console.log(' e2ee-panel');

await b.close();
console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`, { encoding: 'utf8' }).trim());
