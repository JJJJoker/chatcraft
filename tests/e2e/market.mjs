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

/** 打开某插件的设置面板：设置 → 插件 → 点开该插件详情。 */
async function openPluginSettings(page, pluginId) {
  await page.evaluate(() => document.querySelector('[data-cc-id="sidebar.settings"]')?.click());
  await new Promise(r => setTimeout(r, 800));
  await page.evaluate(() => document.querySelector('[data-cc-id="settings.tab:plugins"]')?.click());
  await new Promise(r => setTimeout(r, 1800));
  await page.evaluate((pid) => document.querySelector(`[data-cc-id="plugins.detail:${pid}"]`)?.click(), pluginId);
  await new Promise(r => setTimeout(r, 2200));
}

const failures = [];
const check = (name, ok, detail = '') => {
  

console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(name);
};
const cc = (id, timeout = 30000) => page.waitForSelector(`[data-cc-id="${id}"]`, { timeout });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 插件 UI 在跨源 iframe 里，用 CDP 拿到它的执行上下文再操作。 */
async function pluginFrame() {
  const handle = await page.$(`[data-module="${PLUGIN_ID}.panel"] iframe`);
  if (!handle) return null;
  return await handle.contentFrame();
}

/** 跨源 iframe 内用 DOM click：坐标点击受滚动容器影响不可靠。 */
async function frameClick(frame, selector) {
  await frame.waitForSelector(selector, { timeout: 15000 });
  await frame.$eval(selector, (el) => el.click());
}

console.log('\n== 登录并进入市场');
await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('form.login', { timeout: 30000 });
const inputs = await page.$$('form.login input');
await inputs[1].type(TEST_USER);
await inputs[2].type(PASSWORD);
await page.click('form.login button[type=submit]');
await cc('sidebar.settings', 45000);
await (await cc('sidebar.settings')).click();
await (await cc('settings.tab:market')).click();
await sleep(1500);

const marketInfo = await page.evaluate(() => ({
  cards: document.querySelectorAll('.plugin-list .plugin').length,
  text: document.querySelector('[data-module="core.settings.market"]')?.innerText?.slice(0, 200) ?? ''
}));
check('市场列出官方插件', marketInfo.cards >= 1, JSON.stringify(marketInfo).slice(0, 200));
await page.screenshot({ path: `${OUT}/mk1-market.png` });

console.log('\n== 下载安装并热加载');
await (await cc(`market.install:${PLUGIN_ID}`)).click();
await sleep(2500);
const installed = await page.evaluate((id) => {
  const host = window.__chatcraft.pluginHost;
  const plugin = host.get(id);
  return {
    exists: !!plugin,
    enabled: plugin?.enabled,
    running: host.isRunning(id),
    granted: plugin ? [...plugin.granted] : [],
    tabs: window.__chatcraft.modules.resolve('sidebar.tab').map((m) => m.id),
    settingsPanels: window.__chatcraft.modules.tree().filter((m) => m.slot.startsWith('plugin.settings.')).map((m) => m.id)
  };
}, PLUGIN_ID);
check('已安装并启用', installed.exists && installed.enabled && installed.running, JSON.stringify(installed));
check('权限已授予', installed.granted.includes('ui.layout') && installed.granted.includes('ui.theme'));
check('面板归到插件设置里（不占侧边栏）', installed.settingsPanels?.includes(`${PLUGIN_ID}.panel`) && !installed.tabs.includes(`${PLUGIN_ID}.panel`), JSON.stringify(installed.settingsPanels));

console.log('\n== 打开插件面板');
await openPluginSettings(page, PLUGIN_ID);
let frame = await pluginFrame();
check('插件面板 iframe 存在', !!frame);
if (frame) {
  await frame.waitForSelector('#target option', { timeout: 15000 });
  const options = await frame.$$eval('#target option', (nodes) => nodes.map((n) => n.value));
  check('面板读到模块列表', options.length > 5, `${options.length} 个模块`);
  await page.screenshot({ path: `${OUT}/mk2-panel.png` });

  console.log('\n== 改配色（预设）');
  await frameClick(frame, '[data-preset="forest"]');
  await sleep(900);
  const accent = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--cc-accent').trim()
  );
  check('主题强调色已变', accent === '#3fbf7f', accent);

  console.log('\n== 改模块尺寸');
  // 选侧边栏模块，设宽度
  const targetId = 'core.sidebar';
  await frame.select('#target', targetId);
  await frame.$eval('#width', (el) => { el.value = ''; });
  await frame.type('#width', '340px');
  await frameClick(frame, '#apply');
  await page.waitForFunction(
    (id) => /width:\s*340px/.test(document.querySelector(`[data-module="${id}"]`)?.getAttribute('style') ?? ''),
    { timeout: 15000 }, targetId
  ).catch(() => {});
  await sleep(400);
  const sized = await page.evaluate((id) => {
    const host = document.querySelector(`[data-module="${id}"]`);
    if (!host) return null;
    return { style: host.getAttribute('style'), width: getComputedStyle(host).width, display: getComputedStyle(host).display };
  }, targetId);
  check('模块宽度已应用', !!sized && /width:\s*340px/.test(sized.style ?? '') && sized.width === '340px', JSON.stringify(sized));

  console.log('\n== 保存为方案');
  await frameClick(frame, '.tabs button[data-view="schemes"]');
  await sleep(500);
  await frame.type('#schemeName', '我的方案');
  await frameClick(frame, '#save');
  await frame.waitForFunction(
    () => [...document.querySelectorAll('#schemeList li')].some((li) => li.innerText.includes('我的方案')),
    { timeout: 15000 }
  ).catch(() => {});
  const schemes = await frame.$$eval('#schemeList li', (nodes) => nodes.map((n) => n.innerText.replace(/\s+/g, ' ').trim()));
  const errText = await frame.$eval('#err', (el) => (el.hidden ? '' : el.textContent));
  check('方案已保存', schemes.some((s) => s.includes('我的方案')), JSON.stringify(schemes) + (errText ? ` err=${errText}` : ''));
  await page.screenshot({ path: `${OUT}/mk3-scheme.png` });
}

console.log('\n== 全部还原');
if (frame) {
  await frameClick(frame, '#resetAll');
  await page.waitForFunction(
    () => getComputedStyle(document.documentElement).getPropertyValue('--cc-accent').trim() === '#3b6fe0',
    { timeout: 15000 }
  ).catch(() => {});
  await page.waitForFunction(
    () => !/width:\s*340px/.test(document.querySelector('[data-module="core.sidebar"]')?.getAttribute('style') ?? ''),
    { timeout: 15000 }
  ).catch(() => {});
  await sleep(400);
  const restored = await page.evaluate(() => ({
    accent: getComputedStyle(document.documentElement).getPropertyValue('--cc-accent').trim(),
    sidebarStyle: document.querySelector('[data-module="core.sidebar"]')?.getAttribute('style') ?? ''
  }));
  check('配色还原', restored.accent === '#3b6fe0', restored.accent);
  check('尺寸还原', !/width:\s*340px/.test(restored.sidebarStyle), restored.sidebarStyle || '(空)');
}

console.log('\n== 重新应用方案');
if (frame) {
  const applied = await frame.evaluate(() => {
    const items = [...document.querySelectorAll('#schemeList li')];
    const target = items.find((li) => li.innerText.includes('我的方案'));
    const button = [...(target?.querySelectorAll('button') ?? [])].find((b) => b.textContent === '应用');
    button?.click();
    return !!button;
  });
  await page.waitForFunction(
    () => getComputedStyle(document.documentElement).getPropertyValue('--cc-accent').trim() === '#3fbf7f',
    { timeout: 15000 }
  ).catch(() => {});
  await sleep(800);
  const reapplied = await page.evaluate(() => ({
    accent: getComputedStyle(document.documentElement).getPropertyValue('--cc-accent').trim(),
    sidebarStyle: document.querySelector('[data-module="core.sidebar"]')?.getAttribute('style') ?? ''
  }));
  check('方案可重新应用', applied && reapplied.accent === '#3fbf7f' && /width:\s*340px/.test(reapplied.sidebarStyle), JSON.stringify(reapplied));
}

console.log('\n== 刷新后自动恢复方案');
await page.reload({ waitUntil: 'domcontentloaded' });
await cc('sidebar.settings', 45000);
await page.waitForFunction(
  () => getComputedStyle(document.documentElement).getPropertyValue('--cc-accent').trim() === '#3fbf7f',
  { timeout: 25000 }
).catch(() => {});
await sleep(1200);
const afterReload = await page.evaluate((id) => ({
  running: window.__chatcraft.pluginHost.isRunning(id),
  accent: getComputedStyle(document.documentElement).getPropertyValue('--cc-accent').trim(),
  sidebarStyle: document.querySelector('[data-module="core.sidebar"]')?.getAttribute('style') ?? '',
  tabs: window.__chatcraft.modules.resolve('sidebar.tab').map((m) => m.id),
    settingsPanels: window.__chatcraft.modules.tree().filter((m) => m.slot.startsWith('plugin.settings.')).map((m) => m.id)
}), PLUGIN_ID);
check('插件自动启用', afterReload.running && afterReload.settingsPanels?.includes(`${PLUGIN_ID}.panel`), JSON.stringify(afterReload.settingsPanels));
check('方案自动恢复', afterReload.accent === '#3fbf7f' && /width:\s*340px/.test(afterReload.sidebarStyle), JSON.stringify(afterReload));
await page.screenshot({ path: `${OUT}/mk4-restored.png` });

console.log('\n== 关闭插件：界面完全还原');
await page.evaluate((id) => window.__chatcraft.pluginHost.disable(id), PLUGIN_ID);
await sleep(1200);
const afterDisable = await page.evaluate((id) => ({
  running: window.__chatcraft.pluginHost.isRunning(id),
  accent: getComputedStyle(document.documentElement).getPropertyValue('--cc-accent').trim(),
  sidebarStyle: document.querySelector('[data-module="core.sidebar"]')?.getAttribute('style') ?? '',
  tabs: window.__chatcraft.modules.resolve('sidebar.tab').map((m) => m.id),
    settingsPanels: window.__chatcraft.modules.tree().filter((m) => m.slot.startsWith('plugin.settings.')).map((m) => m.id)
}), PLUGIN_ID);
check('沙箱停止', !afterDisable.running);
check('配色与尺寸都还原', afterDisable.accent === '#3b6fe0' && !/width:\s*340px/.test(afterDisable.sidebarStyle), JSON.stringify(afterDisable));
check('插件 tab 移除', !afterDisable.tabs.includes(`${PLUGIN_ID}.panel`));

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
