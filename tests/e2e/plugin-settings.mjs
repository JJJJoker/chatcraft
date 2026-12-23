import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');
const URL = process.env.CC_URL ?? 'https://yuntan.tth-test.top/chatcraft/app/';
const PW = 'ChatCraft!2026#dev';
const failures = [];
const check = (n, ok, d = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? ` — ${d}` : ''}`); if (!ok) failures.push(n); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const newUser = () => execFileSync(`${HELPERS}/new-tester.sh`, { encoding: 'utf8' }).trim();

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true, args: ['--no-sandbox', '--window-size=1440,950']
});

const ctx = await browser.createBrowserContext();
const page = await ctx.newPage();
await page.setViewport({ width: 1440, height: 950 });
await page.goto(URL, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('form.login');
const i = await page.$$('form.login input');
await i[1].type(newUser()); await i[2].type(PW);
await page.click('form.login button[type=submit]');
await page.waitForSelector('[data-cc-id="sidebar.settings"]', { timeout: 45000 });
await page.waitForFunction(() => (window.__chatcraft?.services.resolve('transport').server?.roomList.rooms.length ?? 0) > 0, { timeout: 30000 });

console.log('\n== 装插件前的侧边栏 tab');
const before = await page.evaluate(() => [...document.querySelectorAll('[data-cc-id^="sidebar.tab:"]')].map(e => e.textContent.trim()));
check('只有会话与好友', before.length === 2, JSON.stringify(before));

async function install(id) {
  await page.evaluate(() => document.querySelector('[data-cc-id="sidebar.settings"]').click());
  await sleep(700);
  await page.evaluate(() => document.querySelector('[data-cc-id="settings.tab:market"]').click());
  await sleep(2600);
  await page.evaluate((pid) => document.querySelector(`[data-cc-id="market.install:${pid}"]`)?.click(), id);
  await sleep(4200);
  await page.evaluate(() => document.querySelector('[data-cc-id="settings.close"]').click());
  await sleep(700);
}

console.log('\n== 装四个插件后侧边栏不应变多');
for (const id of ['top.chatcraft.aurora', 'top.chatcraft.sentinel', 'top.chatcraft.poll', 'top.chatcraft.studio']) {
  await install(id);
}
const after = await page.evaluate(() => [...document.querySelectorAll('[data-cc-id^="sidebar.tab:"]')].map(e => e.textContent.trim()));
check('侧边栏仍只有会话与好友', after.length === 2, JSON.stringify(after));

console.log('\n== 模块挂到了 plugin.settings 槽位');
const slots = await page.evaluate(() => {
  const mods = window.__chatcraft.modules.tree();
  return mods
    .filter(m => m.id.startsWith('top.chatcraft.'))
    .map(m => ({ id: m.id, slot: m.slot }));
});
const settingsPanels = slots.filter(m => m.slot.startsWith('plugin.settings.'));
check('四个面板都在 plugin.settings 下', settingsPanels.length >= 4, JSON.stringify(slots));
check('没有插件占 sidebar.tab', !slots.some(m => m.slot === 'sidebar.tab'), JSON.stringify(slots.filter(m => m.slot === 'sidebar.tab')));

console.log('\n== 设置 → 插件 → 详情里能看到面板');
await page.evaluate(() => document.querySelector('[data-cc-id="sidebar.settings"]').click());
await sleep(800);
await page.evaluate(() => document.querySelector('[data-cc-id="settings.tab:plugins"]').click());
await sleep(2000);
await page.evaluate(() => document.querySelector('[data-cc-id="plugins.detail:top.chatcraft.sentinel"]')?.click());
await sleep(2500);
const inSettings = await page.evaluate(() => ({
  hasSection: Boolean(document.querySelector('.plugin-settings')),
  hasFrame: Boolean(document.querySelector('.plugin-settings iframe')),
  slotName: document.querySelector('.plugin-settings [data-module]')?.getAttribute('data-module') ?? null
}));
check('详情里有插件设置区', inSettings.hasSection, JSON.stringify(inSettings));
check('设置区内有 iframe', inSettings.hasFrame, JSON.stringify(inSettings));
await page.screenshot({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'out', 'plugin-settings-sentinel.png') });

console.log('\n== 面板内容真的渲染出来');
const frameHandle = await page.$('.plugin-settings iframe');
const frame = frameHandle ? await frameHandle.contentFrame() : null;
const panelContent = frame ? await frame.evaluate(() => ({
  title: document.querySelector('h3')?.textContent ?? '',
  hasRules: Boolean(document.getElementById('ruleList')),
  tabs: [...document.querySelectorAll('.tabs button')].map(b => b.textContent.trim())
})) : null;
check('哨兵面板内容正确', panelContent?.title.includes('哨兵') && panelContent.hasRules, JSON.stringify(panelContent));

console.log('\n== 风格插件面板同样在详情里');
await page.evaluate(() => document.querySelector('[data-cc-id="plugins.detail:top.chatcraft.aurora"]')?.click());
await sleep(2500);
const auroraFrame = await (async () => {
  const h = await page.$('.plugin-settings iframe');
  return h ? h.contentFrame() : null;
})();
const auroraContent = auroraFrame ? await auroraFrame.evaluate(() => ({
  heading: document.querySelector('h3')?.textContent ?? document.body.textContent.slice(0, 40),
  swatches: document.querySelectorAll('.palette, .swatch, button').length
})) : null;
check('极光面板可交互', Boolean(auroraContent) && auroraContent.swatches > 0, JSON.stringify(auroraContent));
await page.screenshot({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'out', 'plugin-settings-aurora.png') });

console.log('\n== 显式 topLevel 仍可上侧边栏');
const topOk = await page.evaluate(async () => {
  const host = window.__chatcraft.pluginHost;
  const pid = 'com.probe.toplevel';
  const manifest = { id: pid, name: '顶级探针', version: '1.0.0', permissions: ['ui.modules'] };
  const workerCode = `chatcraft.modules.register({id:'${pid}.tab',slot:'sidebar.tab',title:'探针',topLevel:true});`;
  const digest = await window.__chatcraftMarketDigest({ manifest, workerCode, uiCode: '' });
  host.install({ manifest, workerCode, uiCode: '', source: 'local', digest });
  host.grant(pid, ['ui.modules']);
  host.enable(pid);
  await new Promise(r => setTimeout(r, 1800));
  const mod = window.__chatcraft.modules.tree().find(m => m.id === `${pid}.tab`);
  return { slot: mod?.slot ?? null };
});
check('topLevel:true 保留在 sidebar.tab', topOk.slot === 'sidebar.tab', JSON.stringify(topOk));
await page.evaluate(() => document.querySelector('[data-cc-id="settings.close"]').click());
await sleep(1200);
const withProbe = await page.evaluate(() => [...document.querySelectorAll('[data-cc-id^="sidebar.tab:"]')].map(e => e.textContent.trim()));
check('探针出现在侧边栏', withProbe.some(t => t.includes('探针')), JSON.stringify(withProbe));

console.log('\n== 不声明 topLevel 的旧写法也归位');
const legacy = await page.evaluate(async () => {
  const host = window.__chatcraft.pluginHost;
  const pid = 'com.probe.legacy';
  const manifest = { id: pid, name: '旧写法探针', version: '1.0.0', permissions: ['ui.modules'] };
  const workerCode = `chatcraft.modules.register({id:'${pid}.panel',slot:'sidebar.tab',title:'旧写法'});`;
  const digest = await window.__chatcraftMarketDigest({ manifest, workerCode, uiCode: '' });
  host.install({ manifest, workerCode, uiCode: '', source: 'local', digest });
  host.grant(pid, ['ui.modules']);
  host.enable(pid);
  await new Promise(r => setTimeout(r, 1800));
  const mod = window.__chatcraft.modules.tree().find(m => m.id === `${pid}.panel`);
  return { slot: mod?.slot ?? null };
});
check('旧写法被归到 plugin.settings', String(legacy.slot).startsWith('plugin.settings.'), JSON.stringify(legacy));

await browser.close();
try { console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`, { encoding: 'utf8' }).trim()); } catch {}
console.log(failures.length ? `\nRESULT: FAILED (${failures.length})` : '\nRESULT: OK');
process.exitCode = failures.length ? 1 : 0;
