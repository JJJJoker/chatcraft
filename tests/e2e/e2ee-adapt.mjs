import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');


const URL = process.env.CC_URL ?? 'https://yuntan.tth-test.top/chatcraft/app/';
const LOGIN_PW = 'ChatCraft!2026#dev';
const E2EE_PW = 'AdaptTest!Phrase2026';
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
async function install(page, id) {
  await page.evaluate(() => document.querySelector('[data-cc-id="sidebar.settings"]').click());
  await sleep(700);
  await page.evaluate(() => document.querySelector('[data-cc-id="settings.tab:market"]').click());
  await sleep(2600);
  await page.evaluate((pid) => document.querySelector(`[data-cc-id="market.install:${pid}"]`)?.click(), id);
  // 下载 + 校验 + 建沙箱要时间，等它真的跑起来再走，别用固定 sleep 赌。
  await page.waitForFunction(
    (pid) => window.__chatcraft.pluginHost.isRunning(pid),
    { timeout: 30000 }, id
  ).catch(() => {});
  await sleep(1200);
  await page.evaluate(() => document.querySelector('[data-cc-id="settings.close"]').click());
  await sleep(700);
}
async function enableE2ee(page) {
  await page.evaluate(() => document.querySelector('[data-cc-id="sidebar.settings"]').click());
  await sleep(800);
  await page.evaluate(() => document.querySelector('[data-cc-id="settings.tab:e2ee"]').click());
  await sleep(1300);
  await page.evaluate((pw) => {
    for (const id of ['e2ee.create-password', 'e2ee.create-confirm']) {
      const el = document.querySelector(`[data-cc-id="${id}"]`);
      if (el) { el.value = pw; el.dispatchEvent(new Event('input', { bubbles: true })); }
    }
  }, E2EE_PW);
  await sleep(500);
  await page.evaluate(() => document.querySelector('[data-cc-id="e2ee.create"]').click());
  await page.waitForFunction(() => window.__chatcraft.e2ee.state === 'unlocked', { timeout: 40000 });
  await sleep(1400);
  await page.evaluate(() => document.querySelector('[data-cc-id="settings.close"]').click());
  await sleep(700);
}
async function enableRoom(page, rid) {
  return page.evaluate(async (r) => {
    const k = window.__chatcraft, s = k.services.resolve('transport').server;
    k.e2ee.enableRoom(r);
    const o = k.e2ee.offerPayload();
    const body = '🔐 已开启端到端加密\n\n```chatcraft\n' +
      JSON.stringify({ v: 1, type: 'top.chatcraft.e2ee.offer', payload: o }) + '\n```';
    try { await k.call('messages.send', [s, r, body]); return true; }
    catch (e) { return String(e.message ?? e); }
  }, rid);
}

const ua = newUser(), ub = newUser();
console.log(`\n== A ${ua} / B ${ub}`);
const A = await device(ua);
const B = await device(ub);
const idB = await B.page.evaluate(() => window.__chatcraft.services.resolve('transport').server.viewerId);
const dm = await A.page.evaluate(async (peer) => {
  const k = window.__chatcraft, s = k.services.resolve('transport').server;
  const r = await k.call('rooms.startDM', [s, [peer]]);
  return r?.id;
}, idB);
await sleep(2000);

console.log('\n== 装哨兵与投票插件');
await install(A.page, 'top.chatcraft.sentinel');
await install(A.page, 'top.chatcraft.poll');
const running = await A.page.evaluate(() => ({
  sentinel: window.__chatcraft.pluginHost.isRunning('top.chatcraft.sentinel'),
  poll: window.__chatcraft.pluginHost.isRunning('top.chatcraft.poll')
}));
check('两个插件都在运行', running.sentinel && running.poll, JSON.stringify(running));

console.log('\n== 内核提供 e2ee.status 查询');
const statusPlain = await A.page.evaluate(async (rid) => {
  const host = window.__chatcraft.pluginHost;
  // 直接经 RPC 网关查（等价于插件里的 chatcraft.e2eeStatus）
  return host.debugRpc ? host.debugRpc('e2ee.status', { roomId: rid }) : 'no-debug';
}, dm);
// 没有 debug 入口就用插件桥验证：装一个临时探针插件
const probe = await A.page.evaluate(async (rid) => {
  const host = window.__chatcraft.pluginHost;
  const manifest = {
    id: 'com.probe.e2ee', name: '探针', version: '1.0.0',
    permissions: ['storage']
  };
  const worker = `
    let out = null;
    chatcraft.events.on('com.probe.e2ee.ask', async () => {
      try {
        const s = await chatcraft.e2eeStatus(${JSON.stringify('RID')});
        out = s;
      } catch (e) { out = { error: String(e.message ?? e) }; }
      await chatcraft.events.emit('com.probe.e2ee.answer', out);
    });
  `.replace('RID', rid);
  host.install({ manifest, workerCode: worker, uiCode: '', source: 'paste' });
  host.grant('com.probe.e2ee', ['storage']);
  host.enable('com.probe.e2ee');
  await new Promise(r => setTimeout(r, 1500));
  const answer = new Promise((resolve) => {
    const off = window.__chatcraft.events.on('com.probe.e2ee.answer', (e) => { off(); resolve(e.payload); });
    setTimeout(() => resolve('timeout'), 8000);
  });
  window.__chatcraft.events.emit('com.probe.e2ee.ask', {});
  return answer;
}, dm);
check('未加密会话 enabled=false', probe && probe.enabled === false, JSON.stringify(probe));
check('未加密时 state 为 absent', probe?.state === 'absent', probe?.state);

console.log('\n== 开启加密后再查');
await enableE2ee(A.page);
await enableE2ee(B.page);
await B.page.evaluate((rid) => window.__chatcraft.call('rooms.open', [rid]), dm);
await sleep(2500);
await enableRoom(B.page, dm);
await sleep(3500);
await A.page.evaluate((rid) => window.__chatcraft.call('rooms.open', [rid]), dm);
await sleep(3500);
await enableRoom(A.page, dm);
await sleep(3500);
const probe2 = await A.page.evaluate(async () => {
  const answer = new Promise((resolve) => {
    const off = window.__chatcraft.events.on('com.probe.e2ee.answer', (e) => { off(); resolve(e.payload); });
    setTimeout(() => resolve('timeout'), 8000);
  });
  window.__chatcraft.events.emit('com.probe.e2ee.ask', {});
  return answer;
});
check('加密后 enabled=true', probe2?.enabled === true, JSON.stringify(probe2));
check('能解密时 canDecrypt=true', probe2?.canDecrypt === true, JSON.stringify(probe2));

console.log('\n== 投票：加密会话里拒绝发起');
const pollBlocked = await A.page.evaluate(async (rid) => {
  const k = window.__chatcraft;
  const answer = new Promise((resolve) => {
    const off = k.events.on('top.chatcraft.poll.result', (e) => {
      if (e.payload?.requestId === 'probe-create') { off(); resolve(e.payload); }
    });
    setTimeout(() => resolve('timeout'), 12000);
  });
  k.events.emit('top.chatcraft.poll.action', {
    action: 'create', requestId: 'probe-create',
    input: { roomId: rid, question: '加密会话里能发起吗？', options: ['A', 'B'], maxChoices: 1 }
  });
  return answer;
}, dm);
check('发起被拒', pollBlocked?.ok === false, JSON.stringify(pollBlocked).slice(0, 160));
check('错误文案说明原因', /端到端加密/.test(String(pollBlocked?.data ?? '')), String(pollBlocked?.data ?? '').slice(0, 80));

console.log('\n== 哨兵：加密消息不产生假命中');
const hitsBefore = await A.page.evaluate(async () => {
  const k = window.__chatcraft;
  const store = k.storage('plugin-data');
  return (store.get('top.chatcraft.sentinel:hits', []) ?? []).length;
});
// 发一条含关键词的加密消息（关键词是「紧急」，示例规则里有）
await A.page.evaluate(async ({ rid }) => {
  const k = window.__chatcraft, s = k.services.resolve('transport').server;
  await k.call('messages.send', [s, rid, '紧急：这条含关键词但已加密']);
}, { rid: dm });
await sleep(4500);
const hitsAfter = await A.page.evaluate(async () => {
  const k = window.__chatcraft;
  const store = k.storage('plugin-data');
  return (store.get('top.chatcraft.sentinel:hits', []) ?? []).length;
});
check('加密消息未被误判命中', hitsAfter === hitsBefore, `${hitsBefore} → ${hitsAfter}`);
const note = await A.page.evaluate(async () => {
  const store = window.__chatcraft.storage('plugin-data');
  return store.get('top.chatcraft.sentinel:encrypted-note', null);
});
check('写下了加密提示记录', Boolean(note?.text), JSON.stringify(note));

console.log('\n== 哨兵面板显示横幅');
// 面板现在在「设置 → 插件 → 详情」里，不在侧边栏。
await A.page.evaluate(() => document.querySelector('[data-cc-id="sidebar.settings"]')?.click());
await sleep(800);
await A.page.evaluate(() => document.querySelector('[data-cc-id="settings.tab:plugins"]')?.click());
await sleep(1800);
await A.page.evaluate(() => document.querySelector('[data-cc-id="plugins.detail:top.chatcraft.sentinel"]')?.click());
await sleep(2500);
const banner = await (async () => {
  const handle = await A.page.$('.plugin-settings iframe');
  if (!handle) return null;
  const frame = await handle.contentFrame();
  if (!frame) return null;
  return frame.evaluate(() => {
    const box = document.getElementById('e2eeNote');
    return { exists: Boolean(box), visible: box ? !box.hidden : false, text: box?.textContent?.trim() ?? '' };
  });
})();
check('横幅存在且可见', banner?.exists && banner?.visible, JSON.stringify(banner));
check('横幅文案说明原因', /加密/.test(String(banner?.text ?? '')), String(banner?.text ?? '').slice(0, 60));
await A.page.screenshot({ path: '/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/adapt-sentinel.png' });

console.log('\n== 未加密群里一切照常');
const generalOk = await A.page.evaluate(async () => {
  const k = window.__chatcraft, s = k.services.resolve('transport').server;
  const room = s.roomList.rooms.find(r => r.name === 'general');
  if (!room) return 'no-room';
  const answer = new Promise((resolve) => {
    const off = k.events.on('top.chatcraft.poll.result', (e) => {
      if (e.payload?.requestId === 'probe-general') { off(); resolve(e.payload); }
    });
    setTimeout(() => resolve('timeout'), 15000);
  });
  k.events.emit('top.chatcraft.poll.action', {
    action: 'create', requestId: 'probe-general',
    input: { roomId: room.id, question: '未加密群能发起吗？', options: ['能', '不能'], maxChoices: 1 }
  });
  return answer;
});
check('未加密群仍可发起投票', generalOk?.ok === true, JSON.stringify(generalOk).slice(0, 120));

console.log('\n== 风格插件不受影响');
await install(A.page, 'top.chatcraft.aurora');
const styleOk = await A.page.evaluate(() => {
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--cc-accent').trim();
  return { running: window.__chatcraft.pluginHost.isRunning('top.chatcraft.aurora'), accent };
});
check('极光在加密环境下仍生效', styleOk.running && styleOk.accent !== '', JSON.stringify(styleOk));
// 加密消息仍能正常解密显示
const stillDecrypt = await A.page.evaluate(() => [...document.querySelectorAll('.e2ee-plain')].map(e => e.textContent));
check('加密消息仍正常显示', stillDecrypt.some(t => t.includes('紧急')), JSON.stringify(stillDecrypt));
await A.page.screenshot({ path: '/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/adapt-style.png' });

await browser.close();
try { console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`, { encoding: 'utf8' }).trim()); } catch {}
try { execFileSync(`${HELPERS}/cleanup-rooms.sh`, { encoding: 'utf8' }); } catch {}
console.log(failures.length ? `\nRESULT: FAILED (${failures.length})` : '\nRESULT: OK');
process.exitCode = failures.length ? 1 : 0;
