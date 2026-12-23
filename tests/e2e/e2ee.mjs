import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');


const URL = process.env.CC_URL ?? 'https://yuntan.tth-test.top/chatcraft/app/';
const LOGIN_PW = 'ChatCraft!2026#dev';
const E2EE_PW = 'MySecret!Phrase2026';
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
  await i[1].type(user); await i[2].type(LOGIN_PW);
  await page.click('form.login button[type=submit]');
  await page.waitForSelector('[data-cc-id="sidebar.settings"]', { timeout: 45000 });
  await page.waitForFunction(() => (window.__chatcraft?.services.resolve('transport').server?.roomList.rooms.length ?? 0) > 0, { timeout: 30000 });
  return { page, ctx };
}

/** 在设置页启用 E2EE。 */
async function enableE2ee(page, phrase) {
  await page.evaluate(() => document.querySelector('[data-cc-id="sidebar.settings"]')?.click());
  await sleep(800);
  await page.evaluate(() => document.querySelector('[data-cc-id="settings.tab:e2ee"]')?.click());
  await sleep(1200);
  await page.evaluate((pw) => {
    for (const [id, v] of [['e2ee.create-password', pw], ['e2ee.create-confirm', pw]]) {
      const el = document.querySelector(`[data-cc-id="${id}"]`);
      if (!el) return;
      el.value = v; el.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }, phrase);
  await sleep(500);
  await page.evaluate(() => document.querySelector('[data-cc-id="e2ee.create"]')?.click());
  // PBKDF2 31 万轮要点时间
  await page.waitForFunction(() => window.__chatcraftE2eeState === 'unlocked' ||
    [...document.querySelectorAll('.e2ee-badge')].some(b => b.textContent.includes('已解锁')),
    { timeout: 40000 }).catch(() => {});
  await sleep(1500);
  await page.evaluate(() => document.querySelector('[data-cc-id="settings.close"]')?.click());
  await sleep(700);
}

/** 开启某私聊的加密：置位 + 发出自己的公钥（等价于点面板按钮）。 */
async function enableRoom(page, roomId) {
  return page.evaluate(async (rid) => {
    const k = window.__chatcraft, s = k.services.resolve('transport').server;
    k.e2ee.enableRoom(rid);
    const offer = k.e2ee.offerPayload();
    if (!offer) return 'no-identity';
    const body = '🔐 已开启端到端加密\n\n```chatcraft\n' +
      JSON.stringify({ v: 1, type: 'top.chatcraft.e2ee.offer', payload: offer }) + '\n```';
    try { await k.call('messages.send', [s, rid, body]); return true; }
    catch (e) { return String(e.message ?? e); }
  }, roomId);
}

const userA = newUser(), userB = newUser();
console.log(`\n== A ${userA} / B ${userB}`);
const A = await device(userA), B = await device(userB);

console.log('\n== 建立私聊');
const ids = await A.page.evaluate(async () => {
  const k = window.__chatcraft, s = k.services.resolve('transport').server;
  return { self: s.viewerId };
});
const idB = await B.page.evaluate(() => window.__chatcraft.services.resolve('transport').server.viewerId);
const idA = ids.self;
const dm = await A.page.evaluate(async (peer) => {
  const k = window.__chatcraft, s = k.services.resolve('transport').server;
  const room = await k.call('rooms.startDM', [s, [peer]]);
  return room?.id ?? null;
}, idB);
check('私聊已建立', Boolean(dm), String(dm));
await sleep(2000);

console.log('\n== 双方启用端到端加密');
await enableE2ee(A.page, E2EE_PW);
await enableE2ee(B.page, E2EE_PW);
// 直接读内核状态，比抓 DOM 可靠（设置页此时已关闭）。
const unlocked = await Promise.all([
  A.page.evaluate(() => window.__chatcraft.e2ee.state),
  B.page.evaluate(() => window.__chatcraft.e2ee.state)
]);
check('两端都已解锁', unlocked.every(s => s === 'unlocked'), JSON.stringify(unlocked));

console.log('\n== B 先开启该私聊加密（发出自己的公钥）');
await B.page.evaluate((rid) => window.__chatcraft.call('rooms.open', [rid]), dm);
await sleep(2500);
await B.page.evaluate(() => { window.__chatcraft.ui.roomSide = true; });
await sleep(2000);
const bPanelBtn = await B.page.evaluate(() => Boolean(document.querySelector('[data-cc-id="e2ee.room-enable"]')));
check('B 私聊面板有开启按钮', bPanelBtn);
const bEnabled = await enableRoom(B.page, dm);
check('B 开启并发出公钥', bEnabled === true, String(bEnabled));
await sleep(4000);

console.log('\n== A 开启该私聊加密并发消息');
await A.page.evaluate((rid) => window.__chatcraft.call('rooms.open', [rid]), dm);
await sleep(2000);
await A.page.evaluate(() => { window.__chatcraft.ui.roomSide = true; });
await sleep(2000);
const hasEnable = await A.page.evaluate(() => Boolean(document.querySelector('[data-cc-id="e2ee.room-enable"]')));
check('私聊面板有开启按钮', hasEnable);
// A 打开会话后应已学到 B 的公钥
const aPeer = await A.page.evaluate((rid) => window.__chatcraft.e2ee.peerOf(rid)?.fingerprint ?? null, dm);
check('A 学到 B 的公钥', Boolean(aPeer), String(aPeer));
const aEnabled = await enableRoom(A.page, dm);
check('A 开启并发出公钥', aEnabled === true, String(aEnabled));
await sleep(4000);
const SECRET = '这是只有我们俩能看到的秘密内容 🔐';
await A.page.evaluate(async ({ rid, text }) => {
  const k = window.__chatcraft, s = k.services.resolve('transport').server;
  await k.call('messages.send', [s, rid, text]);
}, { rid: dm, text: SECRET });
await sleep(4000);

console.log('\n== 服务端存储里没有明文（核心断言）');
const stored = await A.page.evaluate(async (rid) => {
  const k = window.__chatcraft, s = k.services.resolve('transport').server;
  const history = await k.call('messages.history', [s, rid, { pages: 2 }]);
  return history.map(h => h.body);
}, dm);
const leaked = stored.some(body => body.includes('只有我们俩能看到的秘密内容'));
check('服务端消息体不含明文', !leaked, leaked ? '明文泄露！' : `共 ${stored.length} 条`);
const hasCipher = stored.some(body => body.includes('top.chatcraft.e2ee.message'));
check('消息体是加密信封', hasCipher);

console.log('\n== A 自己能看到明文');
const aView = await A.page.evaluate(() => [...document.querySelectorAll('.e2ee-plain')].map(e => e.textContent));
check('A 看到解密后的正文', aView.some(t => t.includes('只有我们俩能看到的秘密内容')), JSON.stringify(aView));
await A.page.screenshot({ path: '/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/e2ee-sender.png' });

console.log('\n== B 收到并解密');
await B.page.evaluate((rid) => window.__chatcraft.call('rooms.open', [rid]), dm);
await sleep(3000);
// B 也要开启该会话加密才能学到 A 的公钥并解密
await B.page.evaluate(() => { window.__chatcraft.ui.roomSide = true; });
await sleep(2000);
// 等 B 学到 A 的公钥（实时事件到达）。
await B.page.waitForFunction(
  (rid) => Boolean(window.__chatcraft.e2ee.peerOf(rid)),
  { timeout: 25000 }, dm
).catch(() => {});
await sleep(2500);
const bView = await B.page.evaluate(() => ({
  plain: [...document.querySelectorAll('.e2ee-plain')].map(e => e.textContent),
  blocked: [...document.querySelectorAll('.e2ee-blocked')].map(e => e.textContent)
}));
check('B 也解密出同一明文', bView.plain.some(t => t.includes('只有我们俩能看到的秘密内容')), JSON.stringify(bView));
const fpDump = {
  aSelf: await A.page.evaluate(() => window.__chatcraft.e2ee.myFingerprint),
  bSelf: await B.page.evaluate(() => window.__chatcraft.e2ee.myFingerprint),
  aPeer: await A.page.evaluate((rid) => window.__chatcraft.e2ee.peerOf(rid)?.fingerprint ?? null, dm),
  bPeer: await B.page.evaluate((rid) => window.__chatcraft.e2ee.peerOf(rid)?.fingerprint ?? null, dm)
};
console.log('  指纹:', JSON.stringify(fpDump));
console.log('  A自=B对?', fpDump.aSelf === fpDump.bPeer, ' B自=A对?', fpDump.bSelf === fpDump.aPeer);
await B.page.screenshot({ path: '/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/e2ee-receiver.png' });

console.log('\n== 安全码双方一致');
const codes = await Promise.all([
  A.page.evaluate(() => document.querySelector('[data-cc-id="e2ee.safety-number"]')?.textContent.trim() ?? null),
  B.page.evaluate(() => document.querySelector('[data-cc-id="e2ee.safety-number"]')?.textContent.trim() ?? null)
]);
check('双方安全码相同且非空', Boolean(codes[0]) && codes[0] === codes[1], JSON.stringify(codes));

console.log('\n== 锁定后读不到，解锁后恢复');
await B.page.evaluate(() => document.querySelector('[data-cc-id="sidebar.settings"]')?.click());
await sleep(800);
await B.page.evaluate(() => document.querySelector('[data-cc-id="settings.tab:e2ee"]')?.click());
await sleep(1200);
await B.page.evaluate(() => {
  [...document.querySelectorAll('button')].find(b => b.textContent.includes('立即锁定'))?.click();
});
await sleep(1500);
await B.page.evaluate(() => document.querySelector('[data-cc-id="settings.close"]')?.click());
await sleep(2000);
const lockedView = await B.page.evaluate(() => ({
  plain: [...document.querySelectorAll('.e2ee-plain')].length,
  blocked: [...document.querySelectorAll('.e2ee-blocked')].map(e => e.textContent)
}));
check('锁定后不显示明文', lockedView.plain === 0, JSON.stringify(lockedView));
check('给出锁定提示', lockedView.blocked.some(t => t.includes('锁定')), JSON.stringify(lockedView.blocked));

console.log('\n== 口令错误不能解锁');
await B.page.evaluate(() => document.querySelector('[data-cc-id="sidebar.settings"]')?.click());
await sleep(800);
await B.page.evaluate(() => document.querySelector('[data-cc-id="settings.tab:e2ee"]')?.click());
await sleep(1200);
await B.page.evaluate(() => {
  const el = document.querySelector('[data-cc-id="e2ee.unlock-password"]');
  if (el) { el.value = 'WrongPhrase!123'; el.dispatchEvent(new Event('input', { bubbles: true })); }
});
await sleep(400);
await B.page.evaluate(() => document.querySelector('[data-cc-id="e2ee.unlock"]')?.click());
await sleep(4000);
const wrongErr = await B.page.evaluate(() => [...document.querySelectorAll('.error')].map(e => e.textContent).join(' | '));
check('错口令被拒', /不正确|无法解锁/.test(wrongErr), wrongErr.slice(0, 80));

console.log('\n== 正确口令解锁后恢复可读');
await B.page.evaluate((pw) => {
  const el = document.querySelector('[data-cc-id="e2ee.unlock-password"]');
  if (el) { el.value = pw; el.dispatchEvent(new Event('input', { bubbles: true })); }
}, E2EE_PW);
await sleep(400);
await B.page.evaluate(() => document.querySelector('[data-cc-id="e2ee.unlock"]')?.click());
await sleep(5000);
await B.page.evaluate(() => document.querySelector('[data-cc-id="settings.close"]')?.click());
await sleep(2500);
const restored = await B.page.evaluate(() => [...document.querySelectorAll('.e2ee-plain')].map(e => e.textContent));
check('解锁后明文恢复', restored.some(t => t.includes('只有我们俩能看到的秘密内容')), JSON.stringify(restored));

console.log('\n== 群聊不受影响（仍是明文）');
const groupPlain = await A.page.evaluate(async () => {
  const k = window.__chatcraft, s = k.services.resolve('transport').server;
  const room = s.roomList.rooms.find(r => r.name === 'general');
  if (!room) return 'no-room';
  await k.call('messages.send', [s, room.id, '群聊消息应保持明文']);
  await new Promise(x => setTimeout(x, 2500));
  const history = await k.call('messages.history', [s, room.id, { pages: 1 }]);
  return history.some(h => h.body.includes('群聊消息应保持明文'));
});
check('群聊消息未被加密', groupPlain === true, String(groupPlain));

await browser.close();
try { console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`, { encoding: 'utf8' }).trim()); } catch {}
console.log(failures.length ? `\nRESULT: FAILED (${failures.length})` : '\nRESULT: OK');
process.exitCode = failures.length ? 1 : 0;
