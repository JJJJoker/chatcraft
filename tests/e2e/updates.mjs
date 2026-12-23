import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');

const URL = process.env.CC_URL ?? 'http://127.0.0.1:5173';
const u = execFileSync(`${HELPERS}/new-tester.sh`,{encoding:'utf8'}).trim();
const browser = await puppeteer.launch({ executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless:true, args:['--no-sandbox'] });
const ctx = await browser.createBrowserContext(); const page = await ctx.newPage();
await page.setViewport({width:1300,height:900});
const failures=[]; const check=(n,ok,d='')=>{console.log(`${ok?'PASS':'FAIL'}  ${n}${d?` — ${d}`:''}`); if(!ok)failures.push(n);};
await page.goto(URL,{waitUntil:'domcontentloaded'});
await page.waitForSelector('form.login');
const i = await page.$$('form.login input'); await i[1].type(u); await i[2].type('ChatCraft!2026#dev');
await page.click('form.login button[type=submit]');
await page.waitForSelector('[data-cc-id="sidebar.settings"]',{timeout:45000});
await page.click('[data-cc-id="sidebar.settings"]');
await new Promise(r=>setTimeout(r,600));
await page.click('[data-cc-id="settings.tab:general"]');
await page.waitForSelector('[data-cc-id="settings.check-update"]',{timeout:15000});
const info = await page.evaluate(() => {
  const s = window.__chatcraft.services.resolve('updates');
  return { version: s.version, platform: s.platform(), status: s.state.status };
});
// 期望值取自 package.json —— 硬编码版本号会掩盖「升版本漏改」这类 bug。
const expectedVersion = JSON.parse(
  fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'app', 'package.json'), 'utf8')
).version;
check('界面版本与 package.json 一致', info.version === expectedVersion, `${info.version} vs ${expectedVersion}`);
// 在浏览器里跑就该是 web/pwa。之前 UA 含 Macintosh 会被误判成 macOS 客户端。
check('浏览器里判为网页而非客户端', ['web', 'pwa'].includes(info.platform), info.platform);
await page.click('[data-cc-id="settings.check-update"]');
await new Promise(r=>setTimeout(r,5000));
const after = await page.evaluate(() => {
  const s = window.__chatcraft.services.resolve('updates');
  return { status: s.state.status, latest: s.state.latest?.version ?? null, msg: s.state.message, asset: s.assetForPlatform()?.name ?? null };
});
// GitHub API 在部分网络下不可达；这时应给出友好提示而不是崩掉。
const okResult = after.status !== 'error' || /GitHub|稍后/.test(String(after.msg ?? ''));
check('检查更新有结果或给出友好提示', okResult, JSON.stringify(after));
// 版本比较单测
const cmp = await page.evaluate(async () => {
  const m = await import('/src/plugins/updates.svelte.ts').catch(()=>null);
  if (!m) return 'skip';
  return [m.compareVersions('0.2.0','0.1.0')>0, m.compareVersions('v1.0.0','1.0.0')===0, m.compareVersions('0.1.0','0.10.0')<0];
});
if (cmp !== 'skip') check('版本比较正确', cmp.every(Boolean), JSON.stringify(cmp));
await page.screenshot({path:'/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/up1-update.png'});
await browser.close();
console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`,{encoding:'utf8'}).trim());
console.log(failures.length?`\nRESULT: FAILED (${failures.length})`:'\nRESULT: OK');
process.exitCode = failures.length?1:0;
