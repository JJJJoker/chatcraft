/**
 * 采集 README 展示用截图。
 *
 * 用固定的演示账号与真实对话内容，让每套风格都在同一份数据上呈现，
 * 便于对比。截图统一 1440x900，2x 缩放保证清晰度。
 */

import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';

import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');

const URL = process.env.CC_URL ?? 'https://yuntan.tth-test.top/chatcraft/app/';
const SHOTS = '/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/docs/screenshots';
const PASSWORD = 'ChatCraft!2026#dev';
fs.mkdirSync(SHOTS, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--no-sandbox', '--window-size=1440,900', '--force-device-scale-factor=2']
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const newUser = () => execFileSync(`${HELPERS}/new-tester.sh`, { encoding: 'utf8' }).trim();

async function device(user, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ ...viewport, deviceScaleFactor: 2 });
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('form.login', { timeout: 30000 });
  const inputs = await page.$$('form.login input');
  await inputs[1].type(user);
  await inputs[2].type(PASSWORD);
  await page.click('form.login button[type=submit]');
  await page.waitForSelector('[data-cc-id="sidebar.settings"]', { timeout: 45000 });
  await page.waitForFunction(
    () => (window.__chatcraft?.services.resolve('transport').server?.roomList.rooms.length ?? 0) > 0,
    { timeout: 30000 }
  );
  return page;
}

/** 关掉设置页回到会话主区。 */
async function closeSettings(page) {
  const open = await page.evaluate(() => Boolean(document.querySelector('[data-cc-id="settings.close"]')));
  if (open) {
    await page.click('[data-cc-id="settings.close"]');
    await sleep(700);
  }
}

async function openRoom(page, name = 'general') {
  await page.evaluate((roomName) => {
    const k = window.__chatcraft;
    const server = k.services.resolve('transport').server;
    const room = server.roomList.rooms.find((r) => r.name === roomName) ?? server.roomList.rooms[0];
    k.call('rooms.open', [room.id]);
  }, name);
  // 装插件后主区停在设置页，截图前要回到会话
  await closeSettings(page);
  await page.waitForSelector('[data-cc-id="composer.input"]', { timeout: 25000 });
  await sleep(700);
}

async function say(page, text) {
  await page.type('[data-cc-id="composer.input"]', text);
  await page.keyboard.press('Enter');
  await sleep(900);
}

async function install(page, id) {
  await page.click('[data-cc-id="sidebar.settings"]');
  await sleep(600);
  await page.click('[data-cc-id="settings.tab:market"]');
  await sleep(2400);
  await page.click(`[data-cc-id="market.install:${id}"]`);
  await sleep(3800);
}

async function shot(page, name) {
  await sleep(900);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
  const size = fs.statSync(`${SHOTS}/${name}.png`).size;
  console.log(`  ${name}.png  ${(size / 1024).toFixed(0)} KB`);
}

// ---------- 准备演示数据 ----------
const lin = newUser();
const zhou = newUser();
console.log(`演示账号：${lin} / ${zhou}`);

const a = await device(lin);
const b = await device(zhou);

// 设置昵称与头像，让截图里有真实人物感
const avatarA = '/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/avatar-lin.png';
const avatarB = '/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/avatar-zhou.png';
execFileSync('/Users/tongtianhao/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python/bin/python3', ['-c', `
from PIL import Image, ImageDraw
for path, color in [('${avatarA}', (92, 124, 250)), ('${avatarB}', (232, 122, 93))]:
    im = Image.new('RGB', (240, 240), color)
    d = ImageDraw.Draw(im)
    d.ellipse([60, 52, 180, 172], fill=(255, 255, 255, 255))
    d.ellipse([88, 150, 152, 232], fill=(255, 255, 255, 255))
    im.save(path)
`]);

async function setProfile(page, name, file) {
  await page.click('[data-cc-id="sidebar.settings"]');
  await sleep(600);
  await page.click('[data-cc-id="settings.tab:profile"]');
  await page.waitForSelector('[data-cc-id="profile.display-name"]', { timeout: 15000 });
  await page.evaluate(() => { document.querySelector('[data-cc-id="profile.display-name"]').value = ''; });
  await page.type('[data-cc-id="profile.display-name"]', name);
  await page.click('[data-cc-id="profile.save"]');
  await sleep(2200);
  const input = await page.$('.profile-head input[type=file]');
  await input.uploadFile(file);
  await sleep(3200);
}

await setProfile(a, '林一', avatarA);
await setProfile(b, '周砚', avatarB);

await openRoom(a);
await openRoom(b);

// 一段像真实工作讨论的对话
console.log('写入演示对话…');
await say(a, '早，昨晚的构建过了吗？');
await say(b, '过了，不过 macOS 包体积涨到 12 MB 了');
await say(a, '加了托盘和通知插件，正常');
await say(b, '那就好。今天下午发版？');
await say(a, '等我把关键词监听那块测完 🙌');
await say(b, '辛苦！我先把 release note 写了');

// 表情回应：给最后一条加两个
await a.evaluate(() => {
  const arts = [...document.querySelectorAll('[data-cc-id^="message.item:"]')];
  const target = arts.reverse().find((el) => el.innerText.includes('release note'));
  target?.querySelector('[data-cc-id^="reaction.add:"]')?.click();
});
await sleep(700);
await a.evaluate(() => {
  const arts = [...document.querySelectorAll('[data-cc-id^="message.item:"]')];
  const target = arts.reverse().find((el) => el.innerText.includes('release note'));
  const picks = [...(target?.querySelectorAll('.picker-row .reaction') ?? [])];
  picks[0]?.click();
});
await sleep(1600);

// 发一张图当附件
const demoImage = '/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/demo-chart.png';
execFileSync('/Users/tongtianhao/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python/bin/python3', ['-c', `
from PIL import Image, ImageDraw
im = Image.new('RGB', (560, 300), (24, 27, 33))
d = ImageDraw.Draw(im)
vals = [96, 132, 118, 168, 152, 204, 232]
for i, v in enumerate(vals):
    x = 48 + i * 70
    d.rectangle([x, 260 - v, x + 44, 260], fill=(76, 141, 255))
d.line([32, 262, 528, 262], fill=(90, 96, 108), width=2)
im.save('${demoImage}')
`]);
const fileInput = await b.$('.composer input[type=file]');
await fileInput.uploadFile(demoImage);
await b.waitForFunction(() => document.querySelectorAll('.pending .chip-file').length > 0, { timeout: 30000 });
await say(b, '这是最近七天的构建时长，趋势还行');
await sleep(2200);

// ---------- 市场 ----------
console.log('采集：市场');
await a.click('[data-cc-id="sidebar.settings"]');
await sleep(600);
await a.click('[data-cc-id="settings.tab:market"]');
await sleep(2600);
await shot(a, 'market');

// ---------- 四套风格 ----------
const STYLES = [
  ['top.chatcraft.aurora', 'style-aurora'],
  ['top.chatcraft.wechat', 'style-wechat'],
  ['top.chatcraft.zen', 'style-zen'],
  ['top.chatcraft.terminal', 'style-terminal']
];

for (const [id, name] of STYLES) {
  console.log(`采集：${name}`);
  await install(a, id);
  await openRoom(a);
  await sleep(1400);
  await shot(a, name);
  // 关掉，回到原样再装下一套
  await a.evaluate((pluginId) => window.__chatcraft.pluginHost.disable(pluginId), id);
  await sleep(1400);
}

// ---------- 哨兵 ----------
console.log('采集：关键词哨兵');
await install(a, 'top.chatcraft.sentinel');
await closeSettings(a);
await a.click('[data-cc-id="sidebar.tab:top.chatcraft.sentinel.panel"]');
await sleep(2600);
const frame = await (await a.$('[data-module="top.chatcraft.sentinel.panel"] iframe')).contentFrame();
await frame.waitForSelector('.rule', { timeout: 20000 });
// 加一条演示规则并触发命中
await frame.evaluate(() => {
  document.getElementById('rName').value = '发版提醒';
  document.getElementById('rPattern').value = '发版|上线|release';
  document.getElementById('rMode').value = 'regex';
  document.getElementById('rReply').value = '收到，我盯着流水线 👀';
  document.getElementById('saveRule').click();
});
await sleep(2400);
await openRoom(b);
await say(b, '准备发版了，大家看一下');
await sleep(4200);
await closeSettings(a);
await a.click('[data-cc-id="sidebar.tab:top.chatcraft.sentinel.panel"]');
await sleep(2400);
const frame2 = await (await a.$('[data-module="top.chatcraft.sentinel.panel"] iframe')).contentFrame();
await frame2.waitForSelector('.rule', { timeout: 20000 });
await shot(a, 'sentinel-rules');
await frame2.evaluate(() => document.querySelector('.tabs button[data-view="hits"]').click());
await sleep(1800);
await shot(a, 'sentinel-hits');
await a.evaluate(() => window.__chatcraft.pluginHost.disable('top.chatcraft.sentinel'));
await sleep(1200);

// ---------- 插件列表 ----------
console.log('采集：插件列表');
await a.click('[data-cc-id="sidebar.settings"]');
await sleep(600);
await a.click('[data-cc-id="settings.tab:plugins"]');
await sleep(1600);
await shot(a, 'plugin-list');

// ---------- 客户端能力对比（网页视角） ----------
console.log('采集：客户端能力');
await a.click('[data-cc-id="settings.tab:client"]');
await sleep(1400);
await shot(a, 'client-web');

// ---------- 移动端 ----------
console.log('采集：移动端');
const m = await device(newUser(), { width: 390, height: 844 });
await openRoom(m);
await sleep(1600);
await shot(m, 'mobile-chat');
await m.click('[data-cc-id="room.back"]');
await sleep(1400);
await shot(m, 'mobile-list');

// ---------- 资料页 ----------
console.log('采集：个人资料');
await a.click('[data-cc-id="settings.tab:profile"]');
await sleep(1600);
await shot(a, 'profile');

await browser.close();
try { console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`, { encoding: 'utf8' }).trim()); } catch { console.log('cleanup skipped'); }
console.log('\n截图目录：' + SHOTS);
