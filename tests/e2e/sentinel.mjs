import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');


const URL = process.env.CC_URL ?? 'http://127.0.0.1:5173';
const OUT = '/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out';
const PASSWORD = 'ChatCraft!2026#dev';
const ID = 'top.chatcraft.sentinel';

/** 打开某插件的设置面板：设置 → 插件 → 点开该插件详情。 */
async function openPluginSettings(page, pluginId) {
  await page.evaluate(() => document.querySelector('[data-cc-id="sidebar.settings"]')?.click());
  await new Promise(r => setTimeout(r, 800));
  await page.evaluate(() => document.querySelector('[data-cc-id="settings.tab:plugins"]')?.click());
  await new Promise(r => setTimeout(r, 1800));
  await page.evaluate((pid) => document.querySelector(`[data-cc-id="plugins.detail:${pid}"]`)?.click(), pluginId);
  await new Promise(r => setTimeout(r, 2200));
}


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
}

const watcher = newUser(), sender = newUser();
console.log(`\n== 监听方 ${watcher} / 发送方 ${sender}`);
const a = await device(watcher);
const b = await device(sender);
await openGeneral(a); await openGeneral(b);

console.log('\n== 安装哨兵');
await a.click('[data-cc-id="sidebar.settings"]');
await sleep(500);
await a.click('[data-cc-id="settings.tab:market"]');
await sleep(2200);
await a.click(`[data-cc-id="market.install:${ID}"]`);
await sleep(3500);
const installed = await a.evaluate((id) => {
  const k = window.__chatcraft;
  const p = k.pluginHost.get(id);
  return {
    running: k.pluginHost.isRunning(id),
    granted: [...(p?.granted ?? [])],
    tabs: k.modules.resolve('sidebar.tab').map(m => m.id),
    settingsPanels: k.modules.tree().filter(m => m.slot.startsWith('plugin.settings.')).map(m => m.id)
  };
}, ID);
check('插件已启用', installed.running);
check('六项能力已授予', installed.granted.length === 6, JSON.stringify(installed.granted));
check('面板归到插件设置里（不占侧边栏）', installed.settingsPanels?.includes(`${ID}.panel`) && !installed.tabs.includes(`${ID}.panel`), JSON.stringify(installed.settingsPanels));

console.log('\n== 打开面板，确认示例规则');
await openPluginSettings(a, ID);
await sleep(2200);
const frame = await (await a.$(`[data-module="${ID}.panel"] iframe`)).contentFrame();
await frame.waitForSelector('.rule', { timeout: 20000 });
const ruleCount = await frame.evaluate(() => document.querySelectorAll('.rule').length);
check('自带两条示例规则', ruleCount === 2, String(ruleCount));
await a.screenshot({ path: `${OUT}/kb1-panel.png` });

console.log('\n== 新增一条自定义规则（含自动回复）');
await frame.evaluate(() => {
  document.getElementById('rName').value = '测试关键词';
  document.getElementById('rPattern').value = '芝麻开门';
  document.getElementById('rMode').value = 'contains';
  document.getElementById('rReply').value = '哨兵已收到';
  document.getElementById('saveRule').click();
});
await sleep(2500);
const afterAdd = await frame.evaluate(() => document.querySelectorAll('.rule').length);
check('规则已保存', afterAdd === 3, String(afterAdd));

console.log('\n== 别人发含关键词的消息 → 命中');
const stamp = Date.now().toString().slice(-5);
await b.type('[data-cc-id="composer.input"]', `芝麻开门 ${stamp}`);
await b.keyboard.press('Enter');
await sleep(4000);
const hits = await frame.evaluate(async () => {
  const list = await chatcraft.storage.get('hits', []);
  const stats = await chatcraft.storage.get('stats', { total: 0 });
  return { count: list.length, first: list[0] ?? null, total: stats.total };
});
check('命中被记录', hits.count > 0, JSON.stringify(hits.first?.body ?? null));
check('统计累加', hits.total > 0, String(hits.total));
check('命中的是关键词消息', String(hits.first?.body ?? '').includes('芝麻开门'));

console.log('\n== 自动回复');
const replied = await b.waitForFunction(
  () => document.body.innerText.includes('哨兵已收到'),
  { timeout: 25000 }
).then(() => true).catch(() => false);
check('对方收到自动回复', replied);
const hitReplied = await frame.evaluate(async () => {
  const list = await chatcraft.storage.get('hits', []);
  return list.some(h => h.replied);
});
check('命中记录标了已回复', hitReplied);

console.log('\n== 忽略自己的消息');
// 先切回会话 tab，确保输入框可见
await a.click('[data-cc-id="sidebar.tab:core.tab.rooms"]');
await sleep(800);
await openGeneral(a);
await a.type('[data-cc-id="composer.input"]', `芝麻开门 自己发的 ${stamp}`);
await a.keyboard.press('Enter');
await sleep(3500);
// 发完自己的消息后再切回哨兵 tab（切 tab 会销毁 iframe，必须重取）
await openPluginSettings(a, ID);
await sleep(2200);
const frame2 = await (await a.$(`[data-module="${ID}.panel"] iframe`)).contentFrame();
await frame2.waitForSelector('.rule', { timeout: 20000 });
const afterMine = await frame2.evaluate(async () => {
  const list = await chatcraft.storage.get('hits', []);
  return { count: list.length, hasMine: list.some(h => String(h.body).includes('自己发的')) };
});
check('自己的消息不触发', !afterMine.hasMine, JSON.stringify(afterMine));

console.log('\n== 命中页展示');
await frame2.evaluate(() => document.querySelector('.tabs button[data-view="hits"]').click());
await sleep(1500);
const hitRows = await frame2.evaluate(() => document.querySelectorAll('.hit').length);
check('命中列表有内容', hitRows > 0, String(hitRows));
await a.screenshot({ path: `${OUT}/kb2-hits.png` });

console.log('\n== 停用总开关后不再命中');
await frame2.evaluate(() => {
  const box = document.getElementById('master');
  box.checked = false;
  box.dispatchEvent(new Event('change'));
});
await sleep(2000);
const before = await frame2.evaluate(async () => (await chatcraft.storage.get('hits', [])).length);
await b.type('[data-cc-id="composer.input"]', `芝麻开门 关闭后 ${stamp}`);
await b.keyboard.press('Enter');
await sleep(3500);
const after = await frame2.evaluate(async () => (await chatcraft.storage.get('hits', [])).length);
check('总开关关闭后停止监听', after === before, `${before} → ${after}`);

console.log('\n== 关闭插件后彻底停止');
await frame2.evaluate(() => {
  const box = document.getElementById('master');
  box.checked = true;
  box.dispatchEvent(new Event('change'));
});
await sleep(1500);
await a.evaluate((id) => window.__chatcraft.pluginHost.disable(id), ID);
await sleep(2000);
const disabledState = await a.evaluate((id) => ({
  running: window.__chatcraft.pluginHost.isRunning(id),
  tabs: window.__chatcraft.modules.resolve('sidebar.tab').map(m => m.id)
}), ID);
check('插件已停止', !disabledState.running);
check('tab 一并移除', !disabledState.tabs.includes(`${ID}.panel`));

console.log('\n== 控制台');
const noisy = logs.filter(l => !/favicon|permission reset|Notification permission/.test(l));
console.log(noisy.length ? noisy.slice(0, 10).join('\n') : '(无异常)');

await browser.close();
try { console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`, { encoding: 'utf8' }).trim()); } catch { console.log('cleanup skipped'); }
console.log(failures.length ? `\nRESULT: FAILED (${failures.length})` : '\nRESULT: OK');
process.exitCode = failures.length ? 1 : 0;
