import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');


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
const logs = [];
const failures = [];
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(name);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 一台「设备」= 独立浏览器上下文（独立 localStorage）。 */
async function device(label) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport({ width: 1400, height: 950 });
  page.on('console', (m) => {
    if (['error', 'warning', 'warn'].includes(m.type())) logs.push(`[${label}:${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => logs.push(`[${label}:pageerror] ${e.message}`));
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('form.login', { timeout: 30000 });
  const inputs = await page.$$('form.login input');
  await inputs[1].type('alice');
  await inputs[2].type(PASSWORD);
  await page.click('form.login button[type=submit]');
  await page.waitForSelector('[data-cc-id="sidebar.settings"]', { timeout: 45000 });
  return page;
}

const state = (page) =>
  page.evaluate((id) => {
    const k = window.__chatcraft;
    return {
      installed: k.pluginHost.list().map((p) => p.manifest.id),
      running: k.pluginHost.isRunning(id),
      granted: k.pluginHost.get(id)?.granted?.length ?? 0,
      tabs: k.modules.resolve('sidebar.tab').map((m) => m.id),
      settingsPanels: k.modules.tree().filter((m) => m.slot.startsWith('plugin.settings.')).map((m) => m.id),
      accent: getComputedStyle(document.documentElement).getPropertyValue('--cc-accent').trim(),
      sync: { status: k.sync ? undefined : undefined }
    };
  }, PLUGIN_ID);

const syncInfo = (page) => page.evaluate(() => ({ ...window.__chatcraft.sync.state }));

console.log('\n== 设备 A：安装插件 + 改主题');
const a = await device('A');
await a.click('[data-cc-id="sidebar.settings"]');
await sleep(400);
await a.click('[data-cc-id="settings.tab:market"]');
await sleep(2000);
await a.click(`[data-cc-id="market.install:${PLUGIN_ID}"]`);
await sleep(3000);
// 改一个主题色（设置层覆盖，会同步）
await a.evaluate(() => window.__chatcraft.theme.set('--cc-accent', '#ff8800'));
await sleep(500);
// 立即同步，确保写进服务端
await a.click('[data-cc-id="settings.tab:general"]');
await sleep(600);
await a.click('[data-cc-id="settings.sync-now"]');
await sleep(3500);
const aState = await state(a);
const aSync = await syncInfo(a);
console.log('  A:', JSON.stringify(aState));
console.log('  A sync:', JSON.stringify(aSync));
check('A 已安装并运行', aState.installed.includes(PLUGIN_ID) && aState.running);
check('A 主题已改', aState.accent === '#ff8800', aState.accent);
check('A 同步成功', aSync?.status === 'synced' && aSync.revision > 0, JSON.stringify(aSync));
await a.screenshot({ path: `${OUT}/sy1-deviceA.png` });

console.log('\n== 设备 B：全新上下文、同账号登录（应自动恢复）');
const b = await device('B');
await sleep(4000);
const bState = await state(b);
const bSync = await syncInfo(b);
console.log('  B:', JSON.stringify(bState));
console.log('  B sync:', JSON.stringify(bSync));
check('B 自动恢复插件安装记录', bState.installed.includes(PLUGIN_ID), JSON.stringify(bState.installed));
check('B 插件自动启用', bState.running);
check('B 授权一并恢复', bState.granted === 4, String(bState.granted));
check('B 面板归到插件设置里', bState.settingsPanels?.includes(`${PLUGIN_ID}.panel`), JSON.stringify(bState.settingsPanels));
check('B 主题设置跟随账号', bState.accent === '#ff8800', bState.accent);
await b.screenshot({ path: `${OUT}/sy2-deviceB.png` });

console.log('\n== 设备 B 改动 → 设备 A 跟进');
await b.evaluate(() => window.__chatcraft.theme.set('--cc-accent', '#3fbf7f'));
await sleep(600);
await b.click('[data-cc-id="sidebar.settings"]');
await sleep(400);
await b.click('[data-cc-id="settings.tab:general"]');
await sleep(500);
await b.click('[data-cc-id="settings.sync-now"]');
await sleep(3500);
// A 拉取
await a.evaluate(() => {
  [...document.querySelectorAll('.settings-panel button')].find((x) => x.textContent.includes('拉取远端'))?.click();
});
await sleep(3000);
const aAfter = await state(a);
console.log('  A after pull:', JSON.stringify({ accent: aAfter.accent }));
check('A 收到 B 的主题改动', aAfter.accent === '#3fbf7f', aAfter.accent);

console.log('\n== 卸载同步：B 卸载 → A 拉取后也消失');
await b.evaluate((id) => window.__chatcraft.pluginHost.uninstall(id), PLUGIN_ID);
await sleep(2500);
await b.click('[data-cc-id="settings.sync-now"]');
await sleep(3500);
await a.evaluate(() => {
  [...document.querySelectorAll('.settings-panel button')].find((x) => x.textContent.includes('拉取远端'))?.click();
});
await sleep(3000);
const aFinal = await state(a);
console.log('  A final:', JSON.stringify({ installed: aFinal.installed, tabs: aFinal.tabs }));
check('A 同步到卸载结果', !aFinal.installed.includes(PLUGIN_ID), JSON.stringify(aFinal.installed));
check('A 的插件模块一并移除', !aFinal.tabs.includes(`${PLUGIN_ID}.panel`));

console.log('\n== 控制台');
const noisy = logs.filter((l) => !/favicon|permission reset/.test(l));
console.log(noisy.length ? noisy.slice(0, 14).join('\n') : '(无异常)');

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
