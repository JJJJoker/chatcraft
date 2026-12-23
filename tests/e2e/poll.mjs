import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');


const URL = process.env.CC_URL ?? 'http://127.0.0.1:5173';
const OUT = '/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out';
const PASSWORD = 'ChatCraft!2026#dev';
const ID = 'top.chatcraft.poll';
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
  page.on('pageerror', e => logs.push(`[${user}:pageerror] ${e.message}`));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('form.login', { timeout: 30000 });
  const i = await page.$$('form.login input');
  await i[1].type(user); await i[2].type(PASSWORD);
  await page.click('form.login button[type=submit]');
  await page.waitForSelector('[data-cc-id="sidebar.settings"]', { timeout: 45000 });
  await page.waitForFunction(() => (window.__chatcraft?.services.resolve('transport').server?.roomList.rooms.length ?? 0) > 0, { timeout: 30000 });
  return page;
}
async function openGeneral(page) {
  await page.evaluate(() => {
    const k = window.__chatcraft, s = k.services.resolve('transport').server;
    const r = s.roomList.rooms.find(x => x.name === 'general') ?? s.roomList.rooms[0];
    k.call('rooms.open', [r.id]);
  });
  await page.waitForSelector('[data-cc-id="composer.input"]', { timeout: 25000 });
  await sleep(600);
}
async function install(page) {
  await page.click('[data-cc-id="sidebar.settings"]');
  await sleep(600);
  await page.click('[data-cc-id="settings.tab:market"]');
  await sleep(2400);
  await page.click(`[data-cc-id="market.install:${ID}"]`);
  await sleep(3800);
  await page.evaluate(() => document.querySelector('[data-cc-id="settings.close"]')?.click());
  await sleep(700);
}
/** 取最后一条投票卡片的 iframe。 */
async function pollFrame(page) {
  const handles = await page.$$(`[data-module] iframe, .ext iframe`);
  for (const h of handles.reverse()) {
    const f = await h.contentFrame();
    if (!f) continue;
    const has = await f.evaluate(() => Boolean(document.querySelector('.poll'))).catch(() => false);
    if (has) return f;
  }
  return null;
}

const owner = newUser(), voter = newUser(), lurker = newUser();
console.log(`\n== 三个账号：发起 ${owner} / 参与 ${voter} / 未装插件 ${lurker}`);
const a = await device(owner);
const b = await device(voter);
const c = await device(lurker);
await openGeneral(a); await openGeneral(b); await openGeneral(c);

console.log('\n== 只给前两个装插件');
await install(a);
await install(b);
await openGeneral(a); await openGeneral(b);
check('两端插件已启用', await a.evaluate((id) => window.__chatcraft.pluginHost.isRunning(id), ID) && await b.evaluate((id) => window.__chatcraft.pluginHost.isRunning(id), ID));

console.log('\n== 发起单选投票（经协议直接发，等价于面板操作）');
const created = await a.evaluate(async (id) => {
  const k = window.__chatcraft;
  const server = k.services.resolve('transport').server;
  const room = server.roomList.rooms.find(r => r.name === 'general');
  const pollId = 'probe' + Date.now().toString(36);
  const env = { v: 1, type: id + '.create', payload: {
    pollId, question: '周五团建去哪儿？',
    options: ['爬山', '剧本杀', '桌游', '在家躺着'],
    maxChoices: 1, anonymous: false, deadline: 0
  }};
  const fallback = '📊 投票：周五团建去哪儿？\n1. 爬山\n2. 剧本杀\n3. 桌游\n4. 在家躺着';
  const body = fallback + '\n\n```chatcraft\n' + JSON.stringify(env) + '\n```';
  await k.call('messages.send', [server, room.id, body]);
  return { pollId, roomId: room.id };
}, ID);
await sleep(4000);

const frameA = await pollFrame(a);
check('发起端渲染出投票卡片', Boolean(frameA));
if (frameA) {
  await frameA.waitForFunction(() => document.querySelectorAll('.opt').length === 4, { timeout: 25000 });
  const info = await frameA.evaluate(() => ({
    question: document.querySelector('.poll-q')?.textContent,
    options: [...document.querySelectorAll('.opt-text')].map(e => e.textContent.trim()),
    badge: document.querySelector('.badge')?.textContent,
    canClose: [...document.querySelectorAll('button')].some(b => b.textContent.includes('结束投票'))
  }));
  check('题目与选项正确', info.question === '周五团建去哪儿？' && info.options.length === 4, JSON.stringify(info.options));
  check('状态为进行中', info.badge === '进行中', info.badge);
  check('发起人能结束投票', info.canClose);
}
await a.screenshot({ path: `${OUT}/poll1-created.png` });

console.log('\n== 未装插件的人看到 fallback 文本');
const lurkerView = await c.evaluate(() => {
  const text = document.body.innerText;
  return {
    hasFallback: text.includes('📊 投票：周五团建去哪儿？'),
    hasCard: Boolean(document.querySelector('.ext iframe')),
    hasJson: text.includes('top.chatcraft.poll.create')
  };
});
check('看到人类可读 fallback', lurkerView.hasFallback, JSON.stringify(lurkerView));
check('没有可点选卡片', !lurkerView.hasCard);

console.log('\n== 另一人投票');
const frameB = await pollFrame(b);
check('参与端也渲染出卡片', Boolean(frameB));
if (frameB) {
  await frameB.waitForFunction(() => document.querySelectorAll('.opt').length === 4, { timeout: 25000 });
  await frameB.evaluate(() => document.querySelectorAll('.opt')[1].click());
  await sleep(4000);
  const after = await frameB.evaluate(() => ({
    counts: [...document.querySelectorAll('.opt-num')].map(e => e.textContent.trim()),
    mine: [...document.querySelectorAll('.opt.mine')].length,
    voters: document.querySelector('.poll-meta')?.textContent
  }));
  check('自己投的项被标记', after.mine === 1, JSON.stringify(after));
  check('票数计入', after.counts.some(t => t.startsWith('1 票')), JSON.stringify(after.counts));
  check('参与人数更新', String(after.voters).includes('1 人参与'), after.voters);
}
await b.screenshot({ path: `${OUT}/poll2-voted.png` });

console.log('\n== 发起端实时看到票数');
const seen = await frameA.waitForFunction(
  () => [...document.querySelectorAll('.opt-num')].some(e => e.textContent.trim().startsWith('1 票')),
  { timeout: 25000 }
).then(() => true).catch(() => false);
check('发起端票数同步', seen);
await a.screenshot({ path: `${OUT}/poll3-tally.png` });

console.log('\n== 改票：同一人换选项不重复计数');
await frameB.evaluate(() => document.querySelectorAll('.opt')[3].click());
await sleep(4000);
const changed = await frameB.evaluate(() => ({
  counts: [...document.querySelectorAll('.opt-num')].map(e => e.textContent.trim()),
  mineIndex: [...document.querySelectorAll('.opt')].findIndex(e => e.classList.contains('mine')),
  meta: document.querySelector('.poll-meta')?.textContent
}));
check('改票后仍只有 1 人参与', String(changed.meta).includes('1 人参与'), changed.meta);
check('票转移到新选项', changed.mineIndex === 3, JSON.stringify(changed.counts));
check('旧选项归零', changed.counts[1].startsWith('0 票'), changed.counts[1]);

console.log('\n== 发起人结束投票');
await frameA.evaluate(() => {
  [...document.querySelectorAll('button')].find(b => b.textContent.includes('结束投票'))?.click();
});
await sleep(4500);
const ended = await frameA.evaluate(() => ({
  badge: document.querySelector('.badge')?.textContent,
  disabled: [...document.querySelectorAll('.opt')].every(e => e.disabled),
  foot: document.querySelector('.poll-foot')?.textContent
}));
check('状态变为已结束', ended.badge === '已结束', ended.badge);
check('选项不可再点', ended.disabled);
await a.screenshot({ path: `${OUT}/poll4-ended.png` });

console.log('\n== 结束后别人不能再投');
const lateFrame = await pollFrame(b);
if (lateFrame) {
  await sleep(2000);
  const locked = await lateFrame.evaluate(() => ({
    badge: document.querySelector('.badge')?.textContent,
    allDisabled: [...document.querySelectorAll('.opt')].every(e => e.disabled)
  }));
  check('参与端也显示已结束', locked.badge === '已结束', locked.badge);
  check('参与端选项锁定', locked.allDisabled);
}

console.log('\n== 多选投票');
const multi = await a.evaluate(async (id) => {
  const k = window.__chatcraft;
  const server = k.services.resolve('transport').server;
  const room = server.roomList.rooms.find(r => r.name === 'general');
  const pollId = 'multi' + Date.now().toString(36);
  const env = { v: 1, type: id + '.create', payload: {
    pollId, question: '想加哪些功能？（最多选 2 项）',
    options: ['消息编辑', '线程回复', '语音通话', '文件预览'],
    maxChoices: 2, anonymous: true, deadline: 0
  }};
  const body = '📊 投票：想加哪些功能？\n1. 消息编辑\n2. 线程回复\n3. 语音通话\n4. 文件预览\n\n```chatcraft\n' + JSON.stringify(env) + '\n```';
  await k.call('messages.send', [server, room.id, body]);
  return pollId;
}, ID);
await sleep(4200);
const frames = await a.$$('.ext iframe');
let multiFrame = null;
for (const h of frames.reverse()) {
  const f = await h.contentFrame();
  if (!f) continue;
  const isMulti = await f.evaluate(() => document.querySelector('.poll-q')?.textContent.includes('想加哪些功能')).catch(() => false);
  if (isMulti) { multiFrame = f; break; }
}
check('多选卡片渲染', Boolean(multiFrame));
if (multiFrame) {
  await multiFrame.waitForFunction(() => document.querySelectorAll('.opt').length === 4, { timeout: 25000 });
  const meta = await multiFrame.evaluate(() => document.querySelector('.poll-meta')?.textContent);
  check('标注多选与匿名', String(meta).includes('多选') && String(meta).includes('匿名'), meta);
  // 勾两项后提交
  await multiFrame.evaluate(() => { document.querySelectorAll('.opt')[0].click(); });
  await sleep(500);
  await multiFrame.evaluate(() => { document.querySelectorAll('.opt')[2].click(); });
  await sleep(500);
  const draftCount = await multiFrame.evaluate(() => document.querySelectorAll('.opt.mine').length);
  check('可暂存两项', draftCount === 2, String(draftCount));
  await multiFrame.evaluate(() => {
    [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '提交')?.click();
  });
  await sleep(4200);
  const result = await multiFrame.evaluate(() => ({
    counts: [...document.querySelectorAll('.opt-num')].map(e => e.textContent.trim()),
    meta: document.querySelector('.poll-meta')?.textContent
  }));
  check('两票都计入', result.counts[0].startsWith('1 票') && result.counts[2].startsWith('1 票'), JSON.stringify(result.counts));
  check('仍算 1 人参与', String(result.meta).includes('1 人参与'), result.meta);
  await a.screenshot({ path: `${OUT}/poll5-multi.png` });
}

console.log('\n== 控制台');
const noisy = logs.filter(l => !/favicon|permission reset/.test(l));
console.log(noisy.length ? noisy.slice(0, 10).join('\n') : '(无异常)');

await browser.close();
try { console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`, { encoding: 'utf8' }).trim()); } catch { console.log('cleanup skipped'); }
console.log(failures.length ? `\nRESULT: FAILED (${failures.length})` : '\nRESULT: OK');
process.exitCode = failures.length ? 1 : 0;
