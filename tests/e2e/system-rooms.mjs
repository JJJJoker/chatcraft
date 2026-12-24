import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'out');
const TARGET = process.env.CC_URL ?? 'https://yuntan.tth-test.top/chatcraft/app/';
const PW = 'ChatCraft!2026#dev';
const failures = [];
const check = (n, ok, d = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? ` — ${d}` : ''}`); if (!ok) failures.push(n); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const newUser = () => execFileSync(`${HELPERS}/new-tester.sh`, { encoding: 'utf8' }).trim();

fs.mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true, args: ['--no-sandbox', '--window-size=1440,950']
});

async function device(user) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 1440, height: 950 });
  await page.goto(TARGET, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('form.login');
  const i = await page.$$('form.login input');
  await i[1].type(user); await i[2].type(PW);
  await page.click('form.login button[type=submit]');
  await page.waitForSelector('[data-cc-id="sidebar.settings"]', { timeout: 45000 });
  await page.waitForFunction(() => (window.__chatcraft?.services.resolve('transport').server?.roomList.rooms.length ?? 0) > 0, { timeout: 30000 });
  await sleep(1500);
  return { page, ctx };
}

/** 读列表分区实况。 */
async function listState(page) {
  return page.evaluate(() => {
    const titles = [...document.querySelectorAll('.list-title')].map(e => e.textContent.replace(/\s+/g, ' ').trim());
    const groups = {};
    for (const ul of document.querySelectorAll('ul.rooms')) {
      const prev = ul.previousElementSibling;
      const key = prev?.textContent.replace(/\s+/g, ' ').trim() ?? '?';
      groups[key] = [...ul.querySelectorAll('.room-name')].map(e => e.textContent.trim());
    }
    return {
      titles,
      groups,
      systemOpen: Boolean(document.querySelector('ul.system-rooms')),
      toggleExists: Boolean(document.querySelector('[data-cc-id="rooms.system-toggle"]')),
      expandedAttr: document.querySelector('[data-cc-id="rooms.system-toggle"]')?.getAttribute('aria-expanded')
    };
  });
}

console.log('\n== 新用户：系统会话默认收起');
const U = await device(newUser());
const initial = await listState(U.page);
check('有系统分区开关', initial.toggleExists, JSON.stringify(initial.titles));
check('默认收起（无系统列表）', !initial.systemOpen, JSON.stringify(initial));
check('aria-expanded 为 false', initial.expandedAttr === 'false', String(initial.expandedAttr));
const groupNames = Object.entries(initial.groups).find(([k]) => k.includes('群聊'))?.[1] ?? [];
check('群聊分区里没有 announcements/general', !groupNames.some(n => /announcements|general/i.test(n)), JSON.stringify(groupNames));
await U.page.screenshot({ path: path.join(OUT, 'system-collapsed.png') });

console.log('\n== 展开后能看到两个系统会话');
await U.page.evaluate(() => document.querySelector('[data-cc-id="rooms.system-toggle"]').click());
await sleep(1200);
const opened = await listState(U.page);
check('展开后出现系统列表', opened.systemOpen, JSON.stringify(opened.titles));
const sysNames = Object.entries(opened.groups).find(([k]) => k.includes('系统'))?.[1] ?? [];
check('系统区含公告与大厅', sysNames.length >= 2, JSON.stringify(sysNames));
check('带类别标签', await U.page.evaluate(() => [...document.querySelectorAll('.system-rooms .tag')].map(e => e.textContent.trim()).length >= 2));
await U.page.screenshot({ path: path.join(OUT, 'system-expanded.png') });

console.log('\n== 再点收起');
await U.page.evaluate(() => document.querySelector('[data-cc-id="rooms.system-toggle"]').click());
await sleep(1000);
const reclosed = await listState(U.page);
check('可再次收起', !reclosed.systemOpen);

console.log('\n== 折叠状态跨刷新保留');
await U.page.evaluate(() => document.querySelector('[data-cc-id="rooms.system-toggle"]').click());
await sleep(1000);
await U.page.reload({ waitUntil: 'domcontentloaded' });
await U.page.waitForSelector('[data-cc-id="sidebar.settings"]', { timeout: 45000 });
await sleep(2500);
const afterReload = await listState(U.page);
check('刷新后仍保持展开', afterReload.systemOpen, JSON.stringify(afterReload.titles));

console.log('\n== 自己建的群进「群聊」而非系统区');
const created = await U.page.evaluate(async () => {
  const k = window.__chatcraft, s = k.services.resolve('transport').server;
  const r = await k.call('rooms.create', [s, { name: '我自己的群' + Date.now().toString().slice(-4) }]);
  return r.id;
});
await sleep(3500);
const withOwn = await listState(U.page);
const ownGroups = Object.entries(withOwn.groups).find(([k]) => k.includes('群聊'))?.[1] ?? [];
const sysAfter = Object.entries(withOwn.groups).find(([k]) => k.includes('系统'))?.[1] ?? [];
check('自建群在群聊分区', ownGroups.some(n => n.includes('我自己的群')), JSON.stringify(ownGroups));
check('自建群不在系统分区', !sysAfter.some(n => n.includes('我自己的群')), JSON.stringify(sysAfter));

console.log('\n== 打开系统会话仍可正常用');
await U.page.evaluate(() => {
  const btn = [...document.querySelectorAll('.system-rooms .room-item')][0];
  btn?.click();
});
await sleep(2500);
const canOpen = await U.page.evaluate(() => ({
  hasComposer: Boolean(document.querySelector('[data-cc-id="composer.input"]')),
  roomId: window.__chatcraft.ui.currentRoomId
}));
check('系统会话能打开', Boolean(canOpen.roomId), JSON.stringify(canOpen));

await browser.close();
try { console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`, { encoding: 'utf8' }).trim()); } catch {}
try { execFileSync(`${HELPERS}/cleanup-rooms.sh`, { encoding: 'utf8' }); } catch {}
console.log(failures.length ? `\nRESULT: FAILED (${failures.length})` : '\nRESULT: OK');
process.exitCode = failures.length ? 1 : 0;
