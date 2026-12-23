import fs from 'node:fs';
import puppeteer from 'puppeteer-core';

/** 每次跑用一个全新账号：账号同步按账号隔离，这样不受历史残留影响。 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');

const TEST_USER = process.env.CC_TEST_USER ?? execFileSync(`${HELPERS}/new-tester.sh`, { encoding: 'utf8' }).trim();


const URL = process.env.CC_URL ?? 'http://127.0.0.1:5173';
const OUT = '/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out';
const PASSWORD = 'ChatCraft!2026#dev';
const PLUGIN_ID = 'top.chatcraft.studio';
fs.mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--no-sandbox', '--window-size=1400,950']
});
const context = await browser.createBrowserContext();
const page = await context.newPage();
await page.setViewport({ width: 1400, height: 950 });
const logs = [];
page.on('console', (m) => {
  if (['error', 'warning', 'warn'].includes(m.type())) logs.push(`[${m.type()}] ${m.text()}`);
});
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));

const failures = [];
const check = (name, ok, detail = '') => {
  

console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(name);
};
const cc = (id, timeout = 30000) => page.waitForSelector(`[data-cc-id="${id}"]`, { timeout });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const click = async (id) => (await cc(id)).click();

/** 读列表里某个插件行的状态与可见操作。 */
async function rowInfo(id) {
  return page.evaluate((pluginId) => {
    const rows = [...document.querySelectorAll('.plugin-list .plugin')];
    const row = rows.find((r) => r.innerText.includes(pluginId));
    if (!row) return null;
    return {
      badge: row.querySelector('.status-badge')?.textContent?.trim() ?? null,
      source: [...row.querySelectorAll('.tag')].map((t) => t.textContent.trim()),
      meta: row.querySelector('.plugin-meta')?.innerText.replace(/\s+/g, ' ').trim() ?? '',
      buttons: [...row.querySelectorAll('button')].map((b) => b.textContent.trim()),
      disabledEnable: [...row.querySelectorAll('button')].find((b) => b.textContent.trim() === '启用')?.disabled ?? null
    };
  }, id);
}

console.log('\n== 登录 → 设置 → 插件（空列表）');
await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('form.login', { timeout: 30000 });
const inputs = await page.$$('form.login input');
await inputs[1].type(TEST_USER);
await inputs[2].type(PASSWORD);
await page.click('form.login button[type=submit]');
await cc('sidebar.settings', 45000);
await click('sidebar.settings');
await click('settings.tab:plugins');
await sleep(600);
const emptyText = await page.evaluate(() => document.querySelector('.plugin-list')?.innerText ?? '');
check('空列表有引导文案', emptyText.includes('还没有插件'), emptyText.slice(0, 60));
await page.screenshot({ path: `${OUT}/pl1-empty.png` });

console.log('\n== 从市场安装（来源应标记为市场）');
await click('settings.tab:market');
await sleep(1800);
await click(`market.install:${PLUGIN_ID}`);
await sleep(2500);
await click('settings.tab:plugins');
await sleep(800);
let row = await rowInfo(PLUGIN_ID);
check('列表出现该插件', !!row);
check('状态为运行中', row?.badge === '运行中', row?.badge ?? '');
check('来源标记为市场', !!row?.source.includes('市场'), JSON.stringify(row?.source));
check('显示授权进度与安装时间', /授权/.test(row?.meta ?? '') && /安装于/.test(row?.meta ?? ''), row?.meta ?? '');
check('运行中的操作是 关闭/重新加载/授权/卸载',
  ['关闭', '重新加载', '授权', '卸载'].every((label) => row?.buttons.includes(label)),
  JSON.stringify(row?.buttons));
await page.screenshot({ path: `${OUT}/pl2-running.png` });

console.log('\n== 关闭 → 状态与操作切换');
await click(`plugins.disable:${PLUGIN_ID}`);
await sleep(900);
row = await rowInfo(PLUGIN_ID);
check('状态变为已关闭', row?.badge === '已关闭', row?.badge ?? '');
check('操作变为 启用/授权/卸载',
  row?.buttons.includes('启用') && !row?.buttons.includes('关闭'),
  JSON.stringify(row?.buttons));

console.log('\n== 筛选');
const chipCounts = await page.evaluate(() =>
  [...document.querySelectorAll('.filters .chip')].map((c) => c.textContent.trim())
);
console.log('  筛选计数:', chipCounts.join(' | '));
await page.evaluate(() => {
  [...document.querySelectorAll('.filters .chip')].find((c) => c.textContent.includes('运行中'))?.click();
});
await sleep(500);
const runningVisible = await page.evaluate(() => document.querySelectorAll('.plugin-list .plugin').length);
check('筛选「运行中」后不显示已关闭的插件', runningVisible === 0, `${runningVisible} 行`);
await page.evaluate(() => {
  [...document.querySelectorAll('.filters .chip')].find((c) => c.textContent.includes('全部'))?.click();
});
await sleep(500);

console.log('\n== 撤销全部授权 → 待授权状态');
await click(`plugins.detail:${PLUGIN_ID}`);
await sleep(500);
// 逐个取消勾选
await page.evaluate(() => {
  document.querySelectorAll('.grants .grant input[type=checkbox]').forEach((box) => {
    if (box.checked) box.click();
  });
});
await sleep(1200);
row = await rowInfo(PLUGIN_ID);
check('状态变为待授权', row?.badge === '待授权', row?.badge ?? '');
check('待授权时启用按钮禁用', row?.disabledEnable === true, String(row?.disabledEnable));
await page.screenshot({ path: `${OUT}/pl3-unauthorized.png` });

console.log('\n== 全部授予 → 可启用');
// 记录授权与同步事件，定位是谁把 granted 清空的
await page.evaluate(() => {
  window.__trace = [];
  const k = window.__chatcraft;
  k.events.on('*', (e) => {
    if (['plugin.audit','plugin.started','plugin.stopped'].includes(e.type)) return;
    window.__trace.push(e.type);
  });
});
await page.evaluate(() => {
  [...document.querySelectorAll('.grants button')].find((b) => b.textContent.includes('全部授予'))?.click();
});
await page.waitForFunction(
  (id) => {
    const rows = [...document.querySelectorAll('.plugin-list .plugin')];
    const row = rows.find((r) => r.innerText.includes(id));
    const button = [...(row?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === '启用');
    return button && !button.disabled;
  },
  { timeout: 15000 },
  PLUGIN_ID
).catch(() => {});
row = await rowInfo(PLUGIN_ID);
check('授权后启用按钮可用', row?.disabledEnable === false, String(row?.disabledEnable));
await click(`plugins.enable:${PLUGIN_ID}`);
await page.waitForFunction(
  (id) => window.__chatcraft.pluginHost.isRunning(id),
  { timeout: 15000 },
  PLUGIN_ID
).catch(() => {});
await sleep(600);
row = await rowInfo(PLUGIN_ID);
if (row?.badge !== '运行中') {
  console.log('  trace:', await page.evaluate(() => window.__trace));
  console.log('  sync:', await page.evaluate(() => ({ ...window.__chatcraft.sync.state })));
  console.log('  diag:', JSON.stringify(await page.evaluate((id) => {
    const k = window.__chatcraft;
    const p = k.pluginHost.get(id);
    return { enabled: p?.enabled, granted: [...(p?.granted ?? [])], need: p?.manifest.permissions, running: k.pluginHost.isRunning(id), notice: document.querySelector('.notice')?.textContent, error: document.querySelector('.settings-panel .error')?.textContent };
  }, PLUGIN_ID)));
}
check('启用后回到运行中', row?.badge === '运行中', row?.badge ?? '');

console.log('\n== 卸载需二次确认');
await click(`plugins.uninstall:${PLUGIN_ID}`);
await sleep(500);
row = await rowInfo(PLUGIN_ID);
check('出现确认与取消', row?.buttons.includes('确认卸载') && row?.buttons.includes('取消'), JSON.stringify(row?.buttons));
const stillThere = await page.evaluate((id) => window.__chatcraft.pluginHost.list().some((p) => p.manifest.id === id), PLUGIN_ID);
check('未确认前不会真的卸载', stillThere);
// 取消
await page.evaluate(() => {
  [...document.querySelectorAll('.plugin-list button')].find((b) => b.textContent.trim() === '取消')?.click();
});
await sleep(400);
// 再卸载并确认
await click(`plugins.uninstall:${PLUGIN_ID}`);
await sleep(400);
await click(`plugins.uninstall-confirm:${PLUGIN_ID}`);
await sleep(900);
const afterUninstall = await page.evaluate((id) => ({
  installed: window.__chatcraft.pluginHost.list().map((p) => p.manifest.id),
  tabs: window.__chatcraft.modules.resolve('sidebar.tab').map((m) => m.id)
}), PLUGIN_ID);
check('确认后真的卸载', !afterUninstall.installed.includes(PLUGIN_ID), JSON.stringify(afterUninstall.installed));
check('模块一并移除', !afterUninstall.tabs.includes(`${PLUGIN_ID}.panel`));

console.log('\n== 本地粘贴安装（来源应标记为本地）');
await click('plugins.install-toggle');
await sleep(400);
await page.evaluate(() => {
  [...document.querySelectorAll('.install-box button')].find((b) => b.textContent.includes('填入示例'))?.click();
});
await sleep(400);
await click('plugins.install');
await sleep(900);
row = await rowInfo('com.example.demo');
check('本地安装的来源标记为本地', !!row?.source.includes('本地'), JSON.stringify(row?.source));
check('新装插件默认待授权', row?.badge === '待授权', row?.badge ?? '');
await page.screenshot({ path: `${OUT}/pl4-local.png` });
await page.evaluate(() => window.__chatcraft.pluginHost.uninstall('com.example.demo'));

console.log('\n== 控制台');
const noisy = logs.filter((l) => !/favicon|permission reset/.test(l));
console.log(noisy.length ? noisy.slice(0, 12).join('\n') : '(无异常)');

await browser.close();
// 测完即清：删掉本轮创建的测试账号，只留 alice/bob。
try {
  const { execFileSync } = await import('node:child_process');
  console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`, { encoding: 'utf8' }).trim());
} catch (error) {
  console.log('cleanup skipped:', error.message);
}
console.log(failures.length ? `\nRESULT: FAILED (${failures.length})` : '\nRESULT: OK');
process.exitCode = failures.length ? 1 : 0;
