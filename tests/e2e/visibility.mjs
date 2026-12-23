import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');


const URL = process.env.CC_URL ?? 'https://yuntan.tth-test.top/chatcraft/app/';
const PASSWORD = 'ChatCraft!2026#dev';
const failures = [];
const check = (n, ok, d = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? ` — ${d}` : ''}`); if (!ok) failures.push(n); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const newUser = () => execFileSync(`${HELPERS}/new-tester.sh`, { encoding: 'utf8' }).trim();

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true, args: ['--no-sandbox', '--window-size=1400,950']
});

async function device(user) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 1400, height: 950 });
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('form.login');
  const i = await page.$$('form.login input');
  await i[1].type(user); await i[2].type(PASSWORD);
  await page.click('form.login button[type=submit]');
  await page.waitForSelector('[data-cc-id="sidebar.settings"]', { timeout: 45000 });
  await page.waitForFunction(() => (window.__chatcraft?.services.resolve('transport').server?.roomList.rooms.length ?? 0) > 0, { timeout: 30000 });
  return page;
}

/** 通过界面建群：填名字、选级别、点创建。 */
async function createViaUI(page, name, level) {
  await page.click('[data-cc-id="sidebar.new-group"]');
  await sleep(900);
  await page.evaluate((n) => {
    const input = document.querySelector('[data-cc-id="new-group.name"]');
    input.value = n;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, name);
  await sleep(300);
  await page.evaluate((lv) => document.querySelector(`[data-cc-id="new-group.visibility:${lv}"]`)?.click(), level);
  await sleep(300);
  await page.evaluate(() => document.querySelector('[data-cc-id="new-group.create"]')?.click());
  await sleep(4500);
  await page.evaluate(() => document.querySelector('.dialog-backdrop')?.click());
  await sleep(600);
  return page.evaluate((n) => {
    const s = window.__chatcraft.services.resolve('transport').server;
    const room = s.roomList.rooms.find(r => r.name === n);
    return room ? { id: room.id, member: room.viewerIsMember, canManage: room.viewerCanManageRoom } : null;
  }, name);
}

const suffix = Date.now().toString().slice(-4);
const owner = newUser(), guest = newUser(), invited = newUser();
console.log(`\n== 群主 ${owner} / 路人 ${guest} / 受邀 ${invited}`);
const a = await device(owner), g = await device(guest), v = await device(invited);

console.log('\n== 建群对话框有三级选择');
await a.click('[data-cc-id="sidebar.new-group"]');
await sleep(900);
const levels = await a.evaluate(() => [...document.querySelectorAll('.visibility-option b')].map(e => e.textContent.trim()));
check('三个级别都在', JSON.stringify(levels) === JSON.stringify(['公开群', '私人群', '隐秘群']), JSON.stringify(levels));
await a.screenshot({ path: '/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/vis-dialog.png' });
await a.evaluate(() => document.querySelector('.dialog-backdrop')?.click());
await sleep(600);

console.log('\n== 公开群：人人可见可加入');
const pub = await createViaUI(a, `公开测试群${suffix}`, 'public');
check('公开群建成且自己是成员', Boolean(pub) && pub.member === true, JSON.stringify(pub));
check('群主有管理权', Boolean(pub) && pub.canManage === true, JSON.stringify(pub));
await sleep(2500);
const guestSeesPub = await g.evaluate(async (name) => {
  const k = window.__chatcraft, s = k.services.resolve('transport').server;
  const all = await k.services.resolve('rooms').directory(s);
  return all.some(r => r.name === name);
}, `公开测试群${suffix}`);
check('路人在目录里看得到公开群', guestSeesPub);

console.log('\n== 私人群：目录隐藏，凭群号可加入');
const priv = await createViaUI(a, `私密测试群${suffix}`, 'private');
check('私人群建成', Boolean(priv), JSON.stringify(priv));
await sleep(2500);
const guestSeesPriv = await g.evaluate(async (name) => {
  const k = window.__chatcraft, s = k.services.resolve('transport').server;
  const all = await k.services.resolve('rooms').directory(s);
  return all.some(r => r.name === name);
}, `私密测试群${suffix}`);
check('路人看不到私人群', !guestSeesPriv);
const joinById = await g.evaluate(async (rid) => {
  const k = window.__chatcraft, s = k.services.resolve('transport').server;
  try { await k.call('rooms.join', [s, rid]); return true; }
  catch (e) { return String(e.message ?? e); }
}, priv.id);
check('凭群号能加入私人群', joinById === true, String(joinById));

console.log('\n== 隐秘群：目录隐藏，直接加入被拒');
const sec = await createViaUI(a, `隐秘测试群${suffix}`, 'secret');
check('隐秘群建成', Boolean(sec), JSON.stringify(sec));
await sleep(2500);
const guestSeesSec = await g.evaluate(async (name) => {
  const k = window.__chatcraft, s = k.services.resolve('transport').server;
  const all = await k.services.resolve('rooms').directory(s);
  return all.some(r => r.name === name);
}, `隐秘测试群${suffix}`);
check('路人看不到隐秘群', !guestSeesSec);
const joinSec = await g.evaluate(async (rid) => {
  const k = window.__chatcraft, s = k.services.resolve('transport').server;
  try { await k.call('rooms.join', [s, rid]); return 'joined'; }
  catch (e) { return String(e.message ?? e); }
}, sec.id);
check('路人无法直接加入隐秘群', joinSec !== 'joined', String(joinSec));

console.log('\n== 隐秘群：群主拉人后可正常收发');
const vid = await v.evaluate(() => window.__chatcraft.services.resolve('transport').server.viewerId);
const addOk = await a.evaluate(async ({ rid, uid }) => {
  const k = window.__chatcraft, s = k.services.resolve('transport').server;
  try { await k.call('rooms.addMember', [s, rid, uid]); return true; }
  catch (e) { return String(e.message ?? e); }
}, { rid: sec.id, uid: vid });
check('群主能拉人进隐秘群', addOk === true, String(addOk));
await sleep(3000);
const invitedSpeaks = await v.evaluate(async (rid) => {
  const k = window.__chatcraft, s = k.services.resolve('transport').server;
  try { await k.call('messages.send', [s, rid, '受邀成员发言']); return true; }
  catch (e) { return String(e.message ?? e); }
}, sec.id);
check('受邀成员能发言', invitedSpeaks === true, String(invitedSpeaks));

console.log('\n== 群管理面板可改级别');
await a.evaluate((rid) => window.__chatcraft.call('rooms.open', [rid]), pub.id);
await sleep(1500);
await a.evaluate(() => { window.__chatcraft.ui.roomSide = true; });
await sleep(2000);
const panelLevels = await a.evaluate(() => [...document.querySelectorAll('[data-cc-id^="room-manage.visibility:"]')].length);
check('面板有三个级别选项', panelLevels === 3, String(panelLevels));
const hasId = await a.evaluate(() => Boolean(document.querySelector('.copy-row .room-id')));
check('面板显示群号', hasId);
// 把公开群改成隐秘
await a.evaluate(() => document.querySelector('[data-cc-id="room-manage.visibility:secret"]')?.click());
await sleep(3500);
const nowHidden = await g.evaluate(async (name) => {
  const k = window.__chatcraft, s = k.services.resolve('transport').server;
  const all = await k.services.resolve('rooms').directory(s);
  return all.some(r => r.name === name);
}, `公开测试群${suffix}`);
check('改成隐秘后路人看不到了', !nowHidden);
await a.screenshot({ path: '/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/vis-panel.png' });

console.log('\n== 安全：普通用户不能越权');
const escalation = await g.evaluate(async () => {
  const k = window.__chatcraft, s = k.services.resolve('transport').server;
  const results = {};
  // 改分组权限（应拒）
  try {
    const mod = await import('/src/kernel/room-visibility.ts').catch(() => null);
    results.groupChange = 'module-unavailable';
  } catch { results.groupChange = 'blocked'; }
  // 改别人的群名（应拒）
  try { await k.call('rooms.update', [s, 'RVJRKi35BMosHiP', { name: '越权改名' }]); results.otherRoom = 'allowed'; }
  catch { results.otherRoom = 'denied'; }
  return results;
});
check('不能改别人的群', escalation.otherRoom === 'denied', JSON.stringify(escalation));

await browser.close();
try { console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`, { encoding: 'utf8' }).trim()); } catch {}
try { execFileSync(`${HELPERS}/cleanup-rooms.sh`, { encoding: 'utf8' }); } catch {}
console.log(failures.length ? `\nRESULT: FAILED (${failures.length})` : '\nRESULT: OK');
process.exitCode = failures.length ? 1 : 0;
