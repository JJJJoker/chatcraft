import fs from 'node:fs';
import puppeteer from 'puppeteer-core';

/** 每次跑用一个全新账号：账号同步按账号隔离，这样不受历史残留影响。 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');

const TEST_USER = process.env.CC_TEST_USER ?? execFileSync(`${HELPERS}/new-tester.sh`, { encoding: 'utf8' }).trim();


const URL = 'http://127.0.0.1:5173';
const OUT = '/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out';
const PASSWORD = 'ChatCraft!2026#dev';
fs.mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--no-sandbox', '--window-size=1280,800']
});
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 800 });
const logs = [];
page.on('console', (m) => {
  if (['error', 'warn', 'warning'].includes(m.type())) logs.push(`[${m.type()}] ${m.text()}`);
});
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));

const failures = [];
const check = (name, ok, detail = '') => {
  

console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(name);
};

await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('form.login', { timeout: 20000 });
const inputs = await page.$$('form.login input');
await inputs[1].type(TEST_USER);
await inputs[2].type(PASSWORD);
await page.click('form.login button[type=submit]');
await page.waitForSelector('[data-cc-id="sidebar.add-friend"]', { timeout: 30000 });

// 等房间列表经 realtime 到达
await page.waitForFunction(
  () => (window.__chatcraft?.services.resolve('transport').server?.roomList.rooms.length ?? 0) > 0,
  { timeout: 30000 }
);

// 打开一个房间，让消息区与输入框渲染出来。
await page.evaluate(() => {
  const k = window.__chatcraft;
  const server = k.services.resolve('transport').server;
  const room = server.roomList.rooms.find((r) => r.name === 'general') ?? server.roomList.rooms[0];
  k.call('rooms.open', [room.id]);
});
await page.waitForSelector('[data-cc-id="composer.input"]', { timeout: 15000 });

console.log('\n== baseline');
const baseline = await page.evaluate(() => {
  const k = window.__chatcraft;
  return {
    tabs: k.modules.resolve('sidebar.tab').map((m) => m.id),
    slots: k.modules.slots(),
    modules: k.modules.tree().length,
    composer: !!document.querySelector('[data-cc-id="composer.input"]')
  };
});
console.log(JSON.stringify(baseline));

console.log('\n== plugin-style changes through the module registry');
await page.evaluate(() => {
  const k = window.__chatcraft;
  // 1. 新增一个 tab（html 模块，shadow DOM）
  k.modules.register({
    id: 'com.example.notes',
    slot: 'sidebar.tab',
    title: '笔记',
    order: 20,
    render: { kind: 'html', html: '<p id="note">我的笔记</p>' }
  });
  // 2. 覆盖内置输入框
  k.modules.register({
    id: 'com.example.composer',
    slot: 'room.body',
    order: 10,
    replaces: ['core.composer'],
    render: { kind: 'html', html: '<p>插件输入框</p>' }
  });
  // 3. 装饰消息区：class、局部 token、作用域 CSS
  k.modules.decorate('core.message-list', {
    class: 'boxed',
    tokens: { '--cc-accent': '#ff0000' },
    css: '.message { outline: 1px solid rgb(255, 0, 0); }'
  });
  // 4. 把品牌挪到页脚
  k.modules.move('core.brand', 'sidebar.footer');
  // 5. 隐藏「新建群」
  k.modules.hide('core.action.new-group');
  // 6. 主题 token
  k.theme.set('--cc-accent', '#00ff00');
});
await new Promise((r) => setTimeout(r, 800));

const after = await page.evaluate(() => {
  const k = window.__chatcraft;
  const host = document.querySelector('[data-module="core.message-list"]');
  const brand = document.querySelector('[data-module="core.brand"]');
  const sidebar = document.querySelector('.sidebar');
  return {
    tabs: k.modules.resolve('sidebar.tab').map((m) => m.id),
    noteTabButton: !!document.querySelector('[data-cc-id="sidebar.tab:com.example.notes"]'),
    composerGone: !document.querySelector('[data-cc-id="composer.input"]'),
    pluginComposer:
      document.querySelector('[data-module="com.example.composer"] .module-html')?.shadowRoot?.textContent?.includes('插件输入框') ??
      false,
    hostClass: host?.className ?? null,
    hostToken: host?.style.getPropertyValue('--cc-accent') ?? null,
    outline: document.querySelector('.message') ? getComputedStyle(document.querySelector('.message')).outlineColor : null,
    brandIsLast: sidebar?.lastElementChild?.contains(brand) ?? false,
    newGroupGone: !document.querySelector('[data-cc-id="sidebar.new-group"]'),
    themeAccent: getComputedStyle(document.documentElement).getPropertyValue('--cc-accent').trim(),
    moduleNode: !!k.automation.get('module:core.message-list')
  };
});
check('new tab appears', after.tabs.includes('com.example.notes') && after.noteTabButton, after.tabs.join(', '));
check('replaces removes the built-in composer', after.composerGone && after.pluginComposer);
check('decorate adds class', (after.hostClass ?? '').includes('boxed'), after.hostClass ?? '');
check('decorate applies module token', after.hostToken === '#ff0000', after.hostToken ?? '');
check('decorate injects scoped css', after.outline === 'rgb(255, 0, 0)', after.outline ?? 'no message');
check('move relocates the brand', after.brandIsLast);
check('hide removes the button', after.newGroupGone);
check('theme token applied', after.themeAccent === '#00ff00', after.themeAccent);
check('module is exposed to automation', after.moduleNode);

console.log('\n== switch to the new tab');
await page.click('[data-cc-id="sidebar.tab:com.example.notes"]');
await new Promise((r) => setTimeout(r, 400));
const tabText = await page.evaluate(() => {
  const host = document.querySelector('.tab-body [data-module="com.example.notes"] .module-html');
  return host?.shadowRoot?.textContent?.trim() ?? null;
});
check('html module renders in shadow DOM', tabText === '我的笔记', tabText ?? 'nothing');
await page.screenshot({ path: `${OUT}/m1-plugin-tab.png` });

console.log('\n== automation can hide and show a module');
console.log('module nodes:', await page.evaluate(() => window.__chatcraft.automation.tree().filter((n) => n.id.startsWith('module:')).map((n) => n.id)));
const toggled = await page.evaluate(async () => {
  const k = window.__chatcraft;
  await k.automation.invoke('module:com.example.notes', 'hide');
  await new Promise((r) => setTimeout(r, 300));
  const hidden = !document.querySelector('[data-module="com.example.notes"]');
  await k.automation.invoke('module:com.example.notes', 'show');
  await new Promise((r) => setTimeout(r, 300));
  const shown = !!document.querySelector('[data-module="com.example.notes"]');
  return { hidden, shown };
});
check('automation hide/show', toggled.hidden && toggled.shown, JSON.stringify(toggled));

console.log('\n== undo everything');
await page.evaluate(() => {
  const k = window.__chatcraft;
  k.theme.reset();
});
const accent = await page.evaluate(() =>
  getComputedStyle(document.documentElement).getPropertyValue('--cc-accent').trim()
);
check('theme reset restores the base token', accent === '#3b6fe0', accent);

console.log('\n== console output');
console.log(logs.length ? logs.join('\n') : '(no warnings or errors)');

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
