import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');


const URL = process.env.CC_URL ?? 'https://yuntan.tth-test.top/chatcraft/app/';
const PW = 'ChatCraft!2026#dev';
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
  await i[1].type(user); await i[2].type(PW);
  await page.click('form.login button[type=submit]');
  await page.waitForSelector('[data-cc-id="sidebar.settings"]', { timeout: 45000 });
  await page.waitForFunction(() => (window.__chatcraft?.services.resolve('transport').server?.roomList.rooms.length ?? 0) > 0, { timeout: 30000 });
  return { page, ctx };
}

const owner = newUser(), member = newUser(), outsider = newUser();
console.log(`\n== 群主 ${owner} / 普通成员 ${member} / 群外 ${outsider}`);
const O = await device(owner), M = await device(member), X = await device(outsider);

console.log('\n== P0-1：普通成员不能改群权限');
// 群主经完整流程建群（含自举授权）
const room = await O.page.evaluate(async () => {
  const k = window.__chatcraft, s = k.services.resolve('transport').server;
  const r = await k.call('rooms.create', [s, { name: '权限边界验证群' + Date.now().toString().slice(-4), visibility: 'public' }]);
  return { id: r.id };
});
await sleep(3500);
const ownerCanManage = await O.page.evaluate((rid) => {
  const s = window.__chatcraft.services.resolve('transport').server;
  const found = s.roomList.rooms.find(r => r.id === rid);
  return found?.viewerCanManageRoom ?? null;
}, room.id);
check('群主有管理权', ownerCanManage === true, String(ownerCanManage));

// 拉普通成员进来
const mid = await M.page.evaluate(() => window.__chatcraft.services.resolve('transport').server.viewerId);
await O.page.evaluate(async ({ rid, uid }) => {
  const k = window.__chatcraft, s = k.services.resolve('transport').server;
  await k.call('rooms.addMember', [s, rid, uid]);
}, { rid: room.id, uid: mid });
await M.page.evaluate(async (rid) => {
  const k = window.__chatcraft, s = k.services.resolve('transport').server;
  await k.call('rooms.join', [s, rid]).catch(() => {});
}, room.id);
await sleep(3000);

/** 经代理尝试改权限。 */
async function tryPermission(page, rid, permission, decision, bootstrap = false) {
  return page.evaluate(async ({ rid, permission, decision, bootstrap }) => {
    const cfg = window.__chatcraft.services.resolve('transport').server.connection.apiConfig;
    const token = (cfg.renewBearerToken ? await cfg.renewBearerToken(false) : null) ?? cfg.bearerToken ?? '';
    const res = await fetch('/chatcraft-api/room-permission', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ roomId: rid, permission, decision, ...(bootstrap ? { bootstrap: true } : {}) })
    });
    return { status: res.status, body: await res.json() };
  }, { rid, permission, decision, bootstrap });
}

const memberChange = await tryPermission(M.page, room.id, 'room.list', 'PERMISSION_DECISION_DENY');
check('普通成员改可见性被拒（403）', memberChange.status === 403, JSON.stringify(memberChange));
check('错误文案说明缺管理权', /管理权限/.test(String(memberChange.body?.error ?? '')), memberChange.body?.error);

const memberBootstrap = await tryPermission(M.page, room.id, 'room.manage', 'PERMISSION_DECISION_ALLOW', true);
check('普通成员不能自举管理权（403）', memberBootstrap.status === 403, JSON.stringify(memberBootstrap));

const outsiderChange = await tryPermission(X.page, room.id, 'room.list', 'PERMISSION_DECISION_DENY');
check('群外用户被拒（403）', outsiderChange.status === 403, JSON.stringify(outsiderChange));

const ownerChange = await tryPermission(O.page, room.id, 'room.list', 'PERMISSION_DECISION_DENY');
check('群主改可见性成功', ownerChange.status === 200, JSON.stringify(ownerChange));

console.log('\n== 管理权只给群主本人，不波及成员');
const manageFlags = await Promise.all([
  O.page.evaluate((rid) => {
    const s = window.__chatcraft.services.resolve('transport').server;
    return s.roomList.rooms.find(r => r.id === rid)?.viewerCanManageRoom ?? null;
  }, room.id),
  M.page.evaluate((rid) => {
    const s = window.__chatcraft.services.resolve('transport').server;
    return s.roomList.rooms.find(r => r.id === rid)?.viewerCanManageRoom ?? null;
  }, room.id)
]);
check('群主可管理、成员不可', manageFlags[0] === true && manageFlags[1] === false, JSON.stringify(manageFlags));

console.log('\n== P0-2：同 id 换包不继承旧授权');
const PID = 'com.review.probe';
const first = await O.page.evaluate(async (pid) => {
  const host = window.__chatcraft.pluginHost;
  const manifest = { id: pid, name: '复核探针', version: '1.0.0', permissions: ['ui.modules'] };
  const workerCode = "chatcraft.modules.register({id:'" + pid + ".tab',slot:'sidebar.tab',title:'探针'});";
  const digest = await window.__chatcraftMarketDigest({ manifest, workerCode, uiCode: '' });
  host.install({ manifest, workerCode, uiCode: '', source: 'local', digest });
  host.grant(pid, ['ui.modules']);
  host.enable(pid);
  const p = host.get(pid);
  return { enabled: p.enabled, granted: p.granted, running: host.isRunning(pid), pending: p.pendingReview ?? false };
}, PID);
check('首版正常启用', first.enabled && first.running && Object.keys(first.granted ?? {}).length === 1, JSON.stringify(first));

// 换包：同 id、新版本、申请更多权限
const second = await O.page.evaluate(async (pid) => {
  const host = window.__chatcraft.pluginHost;
  const manifest = { id: pid, name: '复核探针', version: '2.0.0', permissions: ['ui.modules', 'messages.read', 'messages.send'] };
  const workerCode = "// 换了代码，还申请了读消息与发消息\nchatcraft.modules.register({id:'" + pid + ".tab',slot:'sidebar.tab',title:'探针 v2'});";
  const digest = await window.__chatcraftMarketDigest({ manifest, workerCode, uiCode: '' });
  host.install({ manifest, workerCode, uiCode: '', source: 'local', digest });
  const p = host.get(pid);
  return { enabled: p.enabled, granted: p.granted, running: host.isRunning(pid), pending: p.pendingReview ?? false, version: p.manifest.version };
}, PID);
check('换包后旧授权被清空', Object.keys(second.granted ?? {}).length === 0, JSON.stringify(second));
check('换包后不自动运行', !second.enabled && !second.running, JSON.stringify(second));
check('标记为待复核', second.pending === true, JSON.stringify(second));
check('版本已更新', second.version === '2.0.0', second.version);

console.log('\n== 未确认前不能启用');
const enableBlocked = await O.page.evaluate((pid) => {
  try { window.__chatcraft.pluginHost.enable(pid); return 'allowed'; }
  catch (e) { return String(e.message ?? e); }
}, PID);
check('无授权时启用被拒', /授权/.test(enableBlocked), enableBlocked);

console.log('\n== 重新授权后可启用');
const afterGrant = await O.page.evaluate((pid) => {
  const host = window.__chatcraft.pluginHost;
  host.grant(pid, ['ui.modules']);
  host.enable(pid);
  const p = host.get(pid);
  return { enabled: p.enabled, running: host.isRunning(pid), pending: p.pendingReview ?? false, granted: p.granted };
}, PID);
check('重新授权后正常运行', afterGrant.enabled && afterGrant.running, JSON.stringify(afterGrant));
check('复核标记已清除', afterGrant.pending === false);
check('只拿到重新授予的那一项', Object.keys(afterGrant.granted ?? {}).length === 1, JSON.stringify(afterGrant.granted));

console.log('\n== 同代码重装不打扰用户');
const same = await O.page.evaluate(async (pid) => {
  const host = window.__chatcraft.pluginHost;
  const p0 = host.get(pid);
  const digest = await window.__chatcraftMarketDigest({ manifest: p0.manifest, workerCode: p0.workerCode, uiCode: p0.uiCode });
  host.install({ manifest: p0.manifest, workerCode: p0.workerCode, uiCode: p0.uiCode, source: 'local', digest });
  const p = host.get(pid);
  return { enabled: p.enabled, granted: p.granted.length, pending: p.pendingReview ?? false };
}, PID);
check('同代码重装保留授权与启用态', same.enabled && same.granted === 1 && !same.pending, JSON.stringify(same));

console.log('\n== 界面显示待复核状态');
// 再换一次包，然后看插件页
await O.page.evaluate(async (pid) => {
  const host = window.__chatcraft.pluginHost;
  const manifest = { id: pid, name: '复核探针', version: '3.0.0', permissions: ['ui.modules', 'storage'] };
  const workerCode = '// v3';
  const digest = await window.__chatcraftMarketDigest({ manifest, workerCode, uiCode: '' });
  host.install({ manifest, workerCode, uiCode: '', source: 'local', digest });
}, PID);
await O.page.evaluate(() => document.querySelector('[data-cc-id="sidebar.settings"]').click());
await sleep(800);
await O.page.evaluate(() => document.querySelector('[data-cc-id="settings.tab:plugins"]').click());
await sleep(2000);
await O.page.evaluate((pid) => document.querySelector(`[data-cc-id="plugins.detail:${pid}"]`)?.click(), PID);
await sleep(1500);
const uiState = await O.page.evaluate(() => ({
  badge: [...document.querySelectorAll('.tag.warn')].some(t => t.textContent.includes('待重新授权')),
  notice: [...document.querySelectorAll('.notice-box')].some(n => n.textContent.includes('代码已变更'))
}));
check('列表有待重新授权标记', uiState.badge, JSON.stringify(uiState));
check('详情有说明横幅', uiState.notice, JSON.stringify(uiState));
await O.page.screenshot({ path: '/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/p0-review.png' });

await browser.close();
try { console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`, { encoding: 'utf8' }).trim()); } catch {}
try { execFileSync(`${HELPERS}/cleanup-rooms.sh`, { encoding: 'utf8' }); } catch {}
console.log(failures.length ? `\nRESULT: FAILED (${failures.length})` : '\nRESULT: OK');
process.exitCode = failures.length ? 1 : 0;
