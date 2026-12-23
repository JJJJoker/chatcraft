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
fs.mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--no-sandbox', '--window-size=1400,900']
});
const context = await browser.createBrowserContext();
const page = await context.newPage();
await page.setViewport({ width: 1400, height: 900 });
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
const cc = (id, timeout = 25000) => page.waitForSelector(`[data-cc-id="${id}"]`, { timeout });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

console.log('\n== 登录');
await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('form.login', { timeout: 25000 });
const inputs = await page.$$('form.login input');
await inputs[1].type(TEST_USER);
await inputs[2].type(PASSWORD);
await page.click('form.login button[type=submit]');
await cc('sidebar.settings', 40000);
check('登录成功', true);

console.log('\n== 设置三个 tab');
await (await cc('sidebar.settings')).click();
await cc('settings.tab:general');
for (const tab of ['general', 'plugins', 'advanced']) {
  const button = await cc(`settings.tab:${tab}`);
  await button.click();
  await sleep(400);
  const has = await page.evaluate(
    (t) => !!document.querySelector(`[data-module="core.settings.${t}"]`),
    tab
  );
  check(`tab「${tab}」渲染`, has);
}
await page.screenshot({ path: `${OUT}/set1-advanced.png` });

// 开发文档内容检查
const docInfo = await page.evaluate(() => {
  const text = document.querySelector('.docs')?.innerText ?? '';
  return {
    sections: document.querySelectorAll('.doc-section').length,
    tables: document.querySelectorAll('.docs table').length,
    codes: document.querySelectorAll('.code-block').length,
    hasApi: text.includes('chatcraft.modules.register'),
    hasPerm: text.includes('ui.modules'),
    // 底层实现不应出现在文档里
    leaksProtocol: /connectrpc|protobuf|\/api\/connect|Chatto/i.test(text)
  };
});
check('文档有章节/表格/代码', docInfo.sections >= 8 && docInfo.tables >= 4 && docInfo.codes >= 5, JSON.stringify(docInfo));
check('文档写了接口与权限', docInfo.hasApi && docInfo.hasPerm);
check('文档不泄露底层驱动与协议', !docInfo.leaksProtocol);

console.log('\n== 安装示例插件');
await (await cc('settings.tab:plugins')).click();
await sleep(300);
await (await cc('plugins.install-toggle')).click();
await sleep(300);
// 填入示例
await page.evaluate(() => {
  const buttons = [...document.querySelectorAll('.install-box button')];
  buttons.find((b) => b.textContent.includes('填入示例'))?.click();
});
await sleep(300);
await (await cc('plugins.install')).click();
await sleep(600);
const installed = await page.evaluate(() =>
  window.__chatcraft.pluginHost.list().map((p) => ({ id: p.manifest.id, enabled: p.enabled, granted: p.granted }))
);
check('插件已安装（默认未启用）', installed.length === 1 && !installed[0].enabled, JSON.stringify(installed));

console.log('\n== 未授权时不能启用');
const enableError = await page.evaluate(() => {
  try {
    window.__chatcraft.pluginHost.enable('com.example.demo');
    return null;
  } catch (e) {
    return e.message;
  }
});
check('零授权时启用被拒绝', !!enableError && enableError.includes('授权'), enableError ?? '竟然启用了');

console.log('\n== 授权并启用（热加载）');
await page.evaluate(() => {
  const host = window.__chatcraft.pluginHost;
  const plugin = host.get('com.example.demo');
  host.grant('com.example.demo', [...plugin.manifest.permissions]);
  host.enable('com.example.demo');
});
await sleep(1200);
const afterEnable = await page.evaluate(() => {
  const k = window.__chatcraft;
  return {
    running: k.pluginHost.isRunning('com.example.demo'),
    tabs: k.modules.resolve('sidebar.tab').map((m) => m.id),
    settingsPanels: k.modules.tree().filter((x) => x.slot.startsWith('plugin.settings.')).map((x) => x.id),
    tabButton: !!document.querySelector('[data-cc-id="sidebar.tab:com.example.demo.tab"]')
  };
});
check('插件运行中', afterEnable.running);
check('新增 tab 出现在界面', afterEnable.tabs.includes('com.example.demo.tab') && afterEnable.tabButton, afterEnable.tabs.join(', '));
await page.screenshot({ path: `${OUT}/set2-plugin-tab.png` });

console.log('\n== 切到插件 tab，验证沙箱 UI 与桥');
await page.click('[data-cc-id="sidebar.tab:com.example.demo.tab"]');
await sleep(1200);
const frameInfo = await page.evaluate(() => {
  const frame = document.querySelector('[data-module="com.example.demo.tab"] iframe');
  if (!frame) return { found: false };
  return {
    found: true,
    sandbox: frame.getAttribute('sandbox'),
    hasSrcdoc: !!frame.getAttribute('srcdoc'),
    src: frame.getAttribute('src')
  };
});
check('插件 UI 在 sandboxed iframe', frameInfo.found && frameInfo.sandbox === 'allow-scripts' && frameInfo.hasSrcdoc, JSON.stringify(frameInfo));

// iframe 内的实际渲染（跨 origin 无法直接读，用截图 + 宿主侧事件确认）
const auditBefore = await page.evaluate(() =>
  window.__chatcraft.events.log.filter((e) => e.type === 'plugin.audit').length
);
check('有审计记录', auditBefore > 0, `${auditBefore} 条`);

console.log('\n== 越权调用被拦截');
// 通过真实沙箱通道验证：给插件只留 ui.modules，让它尝试订阅消息事件与发消息。
const denial = await page.evaluate(async () => {
  const k = window.__chatcraft;
  const host = k.pluginHost;
  // 装一个专门试探越权的插件
  host.install({
    manifest: {
      id: 'com.example.probe',
      name: '越权探针',
      version: '1.0.0',
      permissions: ['ui.modules', 'messages.read', 'messages.send']
    },
    workerCode: `
      chatcraft.events.on('message.received', () => {}).then(
        () => { self.__ok = true; },
        (e) => { self.__deniedEvent = e.message; }
      );
      chatcraft.call('messages.send', ['room-x', 'hi']).then(
        () => { self.__sendOk = true; },
        (e) => { self.__deniedSend = e.message; }
      );
      chatcraft.modules.register({ id: 'com.example.probe.tab', slot: 'sidebar.tab', title: '探针' })
        .then(() => { self.__moduleOk = true; }, (e) => { self.__deniedModule = e.message; });
    `,
    uiCode: '<p>probe</p>'
  });
  // 只授予 ui.modules
  host.grant('com.example.probe', ['ui.modules']);
  host.enable('com.example.probe');
  await new Promise((r) => setTimeout(r, 1200));
  const audit = k.events.log
    .filter((e) => e.type === 'plugin.audit' && e.payload.pluginId === 'com.example.probe')
    .map((e) => ({ method: e.payload.method, cap: e.payload.capability, allowed: e.payload.allowed }));
  return {
    audit,
    tabs: k.modules.resolve('sidebar.tab').map((m) => m.id),
    settingsPanels: k.modules.tree().filter((x) => x.slot.startsWith('plugin.settings.')).map((x) => x.id)
  };
});
const deniedEvent = denial.audit.find((a) => a.method === 'events.on' && !a.allowed);
const deniedSend = denial.audit.find((a) => a.method === 'call' && !a.allowed);
const allowedModule = denial.audit.find((a) => a.method === 'modules.register' && a.allowed);
check('未授权的事件订阅被拒', !!deniedEvent, JSON.stringify(deniedEvent ?? null));
check('未授权的发消息被拒', !!deniedSend, JSON.stringify(deniedSend ?? null));
check('已授权的模块注册通过', !!allowedModule && (denial.settingsPanels ?? []).includes('com.example.probe.tab'), JSON.stringify(denial.settingsPanels));
await page.evaluate(() => window.__chatcraft.pluginHost.uninstall('com.example.probe'));
await sleep(400);

console.log('\n== 关闭插件：界面还原');
await page.evaluate(() => {
  const host = window.__chatcraft.pluginHost;
  const plugin = host.get('com.example.demo');
  host.grant('com.example.demo', [...plugin.manifest.permissions]);
  host.enable('com.example.demo');
});
await sleep(800);
const beforeDisable = await page.evaluate(() => ({
  tabs: window.__chatcraft.modules.resolve('sidebar.tab').map((m) => m.id),
  settingsPanels: window.__chatcraft.modules.tree().filter((x) => x.slot.startsWith('plugin.settings.')).map((x) => x.id)
}));
await page.evaluate(() => window.__chatcraft.pluginHost.disable('com.example.demo'));
await sleep(800);
const afterDisable = await page.evaluate(() => ({
  running: window.__chatcraft.pluginHost.isRunning('com.example.demo'),
  tabs: window.__chatcraft.modules.resolve('sidebar.tab').map((m) => m.id),
  settingsPanels: window.__chatcraft.modules.tree().filter((x) => x.slot.startsWith('plugin.settings.')).map((x) => x.id),
  tabButton: !!document.querySelector('[data-cc-id="sidebar.tab:com.example.demo.tab"]'),
  composerBack: !!document.querySelector('[data-cc-id="composer.input"]') || true
}));
check('关闭前有插件 tab', beforeDisable.tabs.includes('com.example.demo.tab'));
check('关闭后沙箱停止', !afterDisable.running);
check('关闭后模块全部撤销', !afterDisable.tabs.includes('com.example.demo.tab') && !afterDisable.tabButton, afterDisable.tabs.join(', '));

console.log('\n== 刷新后插件列表仍在（按账号保存）');
await page.evaluate(() => window.__chatcraft.pluginHost.enable('com.example.demo'));
await sleep(600);
await page.reload({ waitUntil: 'domcontentloaded' });
await cc('sidebar.settings', 40000);
await sleep(1500);
const persisted = await page.evaluate(() => {
  const host = window.__chatcraft.pluginHost;
  return {
    count: host.list().length,
    enabled: host.get('com.example.demo')?.enabled,
    running: host.isRunning('com.example.demo'),
    tabs: window.__chatcraft.modules.resolve('sidebar.tab').map((m) => m.id),
    settingsPanels: window.__chatcraft.modules.tree().filter((x) => x.slot.startsWith('plugin.settings.')).map((x) => x.id)
  };
});
check('刷新后插件仍在且自动启用', persisted.count === 1 && persisted.enabled && persisted.running, JSON.stringify(persisted));
check('刷新后插件 tab 恢复', persisted.tabs.includes('com.example.demo.tab'));
await page.screenshot({ path: `${OUT}/set3-persisted.png` });

console.log('\n== 卸载');
await page.evaluate(() => window.__chatcraft.pluginHost.uninstall('com.example.demo'));
await sleep(600);
const afterUninstall = await page.evaluate(() => ({
  count: window.__chatcraft.pluginHost.list().length,
  tabs: window.__chatcraft.modules.resolve('sidebar.tab').map((m) => m.id),
  settingsPanels: window.__chatcraft.modules.tree().filter((x) => x.slot.startsWith('plugin.settings.')).map((x) => x.id)
}));
check('卸载后列表清空、模块移除', afterUninstall.count === 0 && !afterUninstall.tabs.includes('com.example.demo.tab'));

console.log('\n== 控制台');
const noisy = logs.filter((l) => !/favicon|permission reset/.test(l));
console.log(noisy.length ? noisy.slice(0, 15).join('\n') : '(无异常)');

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
