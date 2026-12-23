import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');


/**
 * 客户端能力验证。
 *
 * Tauri 壳没法用 puppeteer 直接驱动，所以分两步：
 * 1. 用 Rust 侧的单元校验 + 命令行确认命令已注册；
 * 2. 在浏览器里注入一个 __TAURI_INTERNALS__ 桩，验证前端分支逻辑走对。
 *
 * 真实原生行为（弹通知、托盘、目录对话框）由构建产物人工确认。
 */

const URL = process.env.CC_URL ?? 'http://127.0.0.1:5173';
const OUT = '/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out';
fs.mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true, args: ['--no-sandbox', '--window-size=1400,950']
});
const failures = [];
const check = (n, ok, d = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? ` — ${d}` : ''}`); if (!ok) failures.push(n); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const newUser = () => execFileSync(`${HELPERS}/new-tester.sh`, { encoding: 'utf8' }).trim();

const user = newUser();
const ctx = await browser.createBrowserContext();
const page = await ctx.newPage();
await page.setViewport({ width: 1400, height: 950 });
const logs = [];
page.on('pageerror', e => logs.push(`[pageerror] ${e.message}`));

console.log('\n== 网页版：客户端 tab 应显示能力对比');
await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('form.login', { timeout: 30000 });
const inputs = await page.$$('form.login input');
await inputs[1].type(user); await inputs[2].type('ChatCraft!2026#dev');
await page.click('form.login button[type=submit]');
await page.waitForSelector('[data-cc-id="sidebar.settings"]', { timeout: 45000 });
await page.click('[data-cc-id="sidebar.settings"]');
await sleep(500);
await page.click('[data-cc-id="settings.tab:client"]');
await sleep(900);
const webState = await page.evaluate(() => {
  const k = window.__chatcraft;
  return {
    isNative: k.services.resolve('notifications').isNative(),
    localAvailable: k.services.resolve('localdata').available,
    hasCompare: Boolean(document.querySelector('.compare')),
    text: document.querySelector('.settings-panel')?.innerText.slice(0, 60) ?? ''
  };
});
check('网页版识别为非客户端', webState.isNative === false);
check('本地目录在网页版不可用', webState.localAvailable === false);
check('显示能力对比表', webState.hasCompare, webState.text);
await page.screenshot({ path: `${OUT}/cl1-web.png` });

console.log('\n== 网页版调用本地目录应明确报错');
const webError = await page.evaluate(async () => {
  try {
    await window.__chatcraft.services.resolve('localdata').request('data');
    return 'no-error';
  } catch (error) {
    return String(error.message ?? error);
  }
});
check('报错文案指向客户端', webError.includes('客户端'), webError);

console.log('\n== 注入 Tauri 桩：验证客户端分支');
await page.evaluate(() => {
  const calls = [];
  const dirs = [];
  window.__probeCalls = calls;
  window.__TAURI_INTERNALS__ = {
    invoke: async (command, args) => {
      calls.push({ command, args });
      switch (command) {
        case 'shell_info':
          return { kind: 'tauri', platform: 'macos', arch: 'aarch64', capabilities: ['nativeNotify', 'badge', 'tray', 'autostart', 'localFiles', 'directoryPicker'] };
        case 'native_notify':
          return null;
        case 'set_badge':
          return null;
        case 'get_minimize_to_tray':
          return true;
        case 'set_minimize_to_tray':
          return args.enabled;
        case 'plugin:autostart|is_enabled':
          return false;
        case 'plugin:autostart|enable':
        case 'plugin:autostart|disable':
          return null;
        case 'local_dirs':
          return dirs;
        case 'pick_directory':
          return '/tmp/chatcraft-probe-dir';
        case 'grant_directory': {
          const entry = { label: args.label, path: args.path, granted_at: Date.now() };
          dirs.push(entry);
          return entry;
        }
        case 'revoke_directory': {
          const index = dirs.findIndex((d) => d.label === args.label);
          if (index >= 0) dirs.splice(index, 1);
          return null;
        }
        case 'local_write':
          if (!dirs.some((d) => d.label === args.label)) throw new Error('该用途尚未授权目录');
          return String(args.contents ?? '').length;
        case 'local_read':
          if (!dirs.some((d) => d.label === args.label)) throw new Error('该用途尚未授权目录');
          return JSON.stringify({ ok: true, at: 'probe' });
        case 'local_list':
          if (!dirs.some((d) => d.label === args.label)) throw new Error('该用途尚未授权目录');
          return ['chatcraft-probe.json'];
        default:
          throw new Error('未实现的命令：' + command);
      }
    }
  };
});
// 重新加载模块让 shell.available() 重新求值：直接调服务方法即可（每次都读 invoker）
const nativeState = await page.evaluate(() => {
  const k = window.__chatcraft;
  return {
    isNative: k.services.resolve('notifications').isNative(),
    localAvailable: k.services.resolve('localdata').available
  };
});
check('注入后识别为客户端', nativeState.isNative === true);
check('本地目录变为可用', nativeState.localAvailable === true);

console.log('\n== 原生通知走 Tauri 而非浏览器');
await page.evaluate(async () => {
  const k = window.__chatcraft;
  const server = k.services.resolve('transport').server;
  await k.services.resolve('notifications').notify(server, '标题', '正文', 'room-1');
});
await sleep(400);
const notifyCall = await page.evaluate(() => window.__probeCalls.find(c => c.command === 'native_notify'));
check('调用了 native_notify', Boolean(notifyCall), JSON.stringify(notifyCall?.args ?? null));

console.log('\n== 角标');
await page.evaluate(async () => {
  const k = window.__chatcraft;
  await k.services.resolve('notifications').syncBadge(k.services.resolve('transport').server);
});
await sleep(400);
const badgeCall = await page.evaluate(() => window.__probeCalls.find(c => c.command === 'set_badge'));
check('调用了 set_badge', Boolean(badgeCall), JSON.stringify(badgeCall?.args ?? null));

console.log('\n== 申请本地目录：必须经用户选择');
const granted = await page.evaluate(async () => {
  const k = window.__chatcraft;
  return k.services.resolve('localdata').request('data', '选择数据目录');
});
await sleep(400);
const pickCall = await page.evaluate(() => window.__probeCalls.find(c => c.command === 'pick_directory'));
const grantCall = await page.evaluate(() => window.__probeCalls.find(c => c.command === 'grant_directory'));
check('弹了系统目录选择框', Boolean(pickCall));
check('用选中的路径记录授权', grantCall?.args?.path === '/tmp/chatcraft-probe-dir', JSON.stringify(grantCall?.args ?? null));
check('返回授权条目', granted?.label === 'data', JSON.stringify(granted));

console.log('\n== 读写与撤销');
const writeResult = await page.evaluate(async () => {
  const k = window.__chatcraft;
  const local = k.services.resolve('localdata');
  const bytes = await local.writeJson('data', 'probe.json', { hello: 1 });
  const back = await local.readJson('data', 'probe.json', {});
  const files = await local.listFiles('data');
  await local.revoke('data');
  const after = await local.list();
  return { bytes, back, files, after };
});
check('写入返回字节数', writeResult.bytes > 0, String(writeResult.bytes));
check('读回 JSON', writeResult.back?.ok === true, JSON.stringify(writeResult.back));
check('列目录有文件', writeResult.files.includes('chatcraft-probe.json'), JSON.stringify(writeResult.files));
check('撤销后列表为空', writeResult.after.length === 0);

console.log('\n== 未授权用途不能读写');
const unauthorized = await page.evaluate(async () => {
  try {
    await window.__chatcraft.services.resolve('localdata').write('never-granted', 'x.txt', 'x');
    return 'no-error';
  } catch (error) {
    return String(error.message ?? error);
  }
});
check('未授权时报错', unauthorized !== 'no-error', unauthorized);

console.log('\n== 控制台');
console.log(logs.length ? logs.slice(0, 8).join('\n') : '(无异常)');

await browser.close();
try { console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`, { encoding: 'utf8' }).trim()); } catch { console.log('cleanup skipped'); }
console.log(failures.length ? `\nRESULT: FAILED (${failures.length})` : '\nRESULT: OK');
process.exitCode = failures.length ? 1 : 0;
