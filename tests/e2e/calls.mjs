import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'out');
// 通话要真连媒体，默认打本机网关（公网 https 下 ws://127.0.0.1 会被混合内容拦）
const TARGET = process.env.CC_URL ?? 'http://127.0.0.1:13700/chatcraft/app/';
const ORIGIN = new URL(TARGET).origin;
const PW = 'ChatCraft!2026#dev';
const failures = [];
const check = (n, ok, d = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? ` — ${d}` : ''}`); if (!ok) failures.push(n); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const newUser = () => execFileSync(`${HELPERS}/new-tester.sh`, { encoding: 'utf8' }).trim();

fs.mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: [
    '--no-sandbox', '--window-size=1440,950',
    // 用假设备：无头环境没有真麦克风摄像头，但要验证轨道确实建立
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    '--autoplay-policy=no-user-gesture-required'
  ]
});

async function device(user) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 1440, height: 950 });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(TARGET, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('form.login');
  const i = await page.$$('form.login input');
  await i[1].type(user); await i[2].type(PW);
  await page.click('form.login button[type=submit]');
  await page.waitForSelector('[data-cc-id="sidebar.settings"]', { timeout: 45000 });
  await page.waitForFunction(() => (window.__chatcraft?.services.resolve('transport').server?.roomList.rooms.length ?? 0) > 0, { timeout: 30000 });
  // 系统会话默认折叠，general 在里面
  await page.waitForSelector('[data-cc-id="rooms.system-toggle"]', { timeout: 30000 }).catch(() => {});
  await page.evaluate(() => {
    const t = document.querySelector('[data-cc-id="rooms.system-toggle"]');
    if (t && t.getAttribute('aria-expanded') === 'false') t.click();
  });
  await sleep(1200);
  return { page, ctx, errors };
}

async function openGeneral(page) {
  await page.evaluate(() => {
    const items = [...document.querySelectorAll('.room-item')];
    const target = items.find(el => el.textContent.includes('general'));
    target?.click();
  });
  await page.waitForSelector('[data-cc-id="composer.input"]', { timeout: 25000 });
  await sleep(1200);
}

console.log('\n== 内核提供 calls 服务');
const A = await device(newUser());
const B = await device(newUser());
await openGeneral(A.page);
await openGeneral(B.page);

const svc = await A.page.evaluate(() => {
  const c = window.__chatcraft.services.resolve('calls');
  return {
    exists: Boolean(c),
    methods: ['join', 'leave', 'setMicrophone', 'setCamera', 'setScreenShare', 'activeIn', 'devices']
      .filter(m => typeof c?.[m] === 'function'),
    phase: c?.state?.phase
  };
});
check('calls 服务已注册', svc.exists, JSON.stringify(svc));
check('七个方法齐全', svc.methods.length === 7, JSON.stringify(svc.methods));
check('初始为 idle', svc.phase === 'idle', svc.phase);

console.log('\n== 服务端下发媒体配置');
const config = await (await fetch(`${ORIGIN}/chatcraft-api/config`)).json();
check('配置端点可用', typeof config.livekitUrl === 'string', JSON.stringify(config));
check('标明通话是否可用', typeof config.callsEnabled === 'boolean', String(config.callsEnabled));

console.log('\n== 界面有发起入口');
const invite = await A.page.evaluate(() => ({
  start: Boolean(document.querySelector('[data-cc-id="call.start"]')),
  audioOnly: Boolean(document.querySelector('[data-cc-id="call.start-audio"]'))
}));
check('发起通话按钮存在', invite.start, JSON.stringify(invite));
check('纯语音入口存在', invite.audioOnly, JSON.stringify(invite));
await A.page.screenshot({ path: path.join(OUT, 'call-invite.png') });

console.log('\n== A 发起通话（真连 LiveKit）');
await A.page.evaluate(() => document.querySelector('[data-cc-id="call.start"]').click());
const joinedA = await A.page.waitForFunction(
  () => window.__chatcraft.services.resolve('calls').state.phase === 'connected',
  { timeout: 45000 }
).then(() => true).catch(() => false);
const stateA = await A.page.evaluate(() => {
  const s = window.__chatcraft.services.resolve('calls').state;
  return { phase: s.phase, callId: s.callId, mic: s.microphone, cam: s.camera, encrypted: s.encrypted, error: s.error };
});
check('A 接通成功', joinedA && stateA.phase === 'connected', JSON.stringify(stateA));
check('拿到 callId', Boolean(stateA.callId), stateA.callId);
check('默认开麦', stateA.mic === true, String(stateA.mic));
check('媒体端到端加密', stateA.encrypted === true, String(stateA.encrypted));

console.log('\n== 通话控制条出现');
const bar = await A.page.evaluate(() => ({
  bar: Boolean(document.querySelector('.call-bar')),
  hangup: Boolean(document.querySelector('[data-cc-id="call.hangup"]')),
  mic: Boolean(document.querySelector('[data-cc-id="call.toggle-mic"]')),
  cam: Boolean(document.querySelector('[data-cc-id="call.toggle-camera"]')),
  screen: Boolean(document.querySelector('[data-cc-id="call.toggle-screen"]')),
  encTag: [...document.querySelectorAll('.call-bar .tag')].map(e => e.textContent.trim())
}));
check('控制条与四个按钮齐全', bar.bar && bar.hangup && bar.mic && bar.cam && bar.screen, JSON.stringify(bar));
check('显示加密状态标签', bar.encTag.some(t => /加密/.test(t)), JSON.stringify(bar.encTag));
await A.page.screenshot({ path: path.join(OUT, 'call-connected.png') });

console.log('\n== B 看到有人在通话并加入');
const bSees = await B.page.evaluate(() => {
  const btn = document.querySelector('[data-cc-id="call.start"]');
  return { label: btn?.textContent?.trim() ?? '', activeHint: document.body.innerText.includes('有人正在通话') };
});
check('B 的按钮变成「加入通话」', /加入/.test(bSees.label), JSON.stringify(bSees));

await B.page.evaluate(() => document.querySelector('[data-cc-id="call.start"]').click());
const joinedB = await B.page.waitForFunction(
  () => window.__chatcraft.services.resolve('calls').state.phase === 'connected',
  { timeout: 45000 }
).then(() => true).catch(() => false);
check('B 接通成功', joinedB, JSON.stringify(await B.page.evaluate(() => {
  const s = window.__chatcraft.services.resolve('calls').state;
  return { phase: s.phase, error: s.error };
})));

console.log('\n== 双方互相看到对方（媒体真的流通）');
await sleep(4000);
const peersA = await A.page.evaluate(() => window.__chatcraft.services.resolve('calls').state.peers
  .map(p => ({ userId: p.userId, speaking: p.speaking, microphone: p.microphone, camera: p.camera, screenShare: p.screenShare })));
const peersB = await B.page.evaluate(() => window.__chatcraft.services.resolve('calls').state.peers
  .map(p => ({ userId: p.userId, speaking: p.speaking, microphone: p.microphone, camera: p.camera, screenShare: p.screenShare })));
check('A 看到 1 个远端参与者', peersA.length === 1, JSON.stringify(peersA));
check('B 看到 1 个远端参与者', peersB.length === 1, JSON.stringify(peersB));
check('参与者带麦克风状态', peersA[0]?.microphone === true, JSON.stringify(peersA[0]));
check('参与者带摄像头状态', peersA[0]?.camera === true, JSON.stringify(peersA[0]));

const mediaA = await A.page.evaluate(() => {
  const videos = [...document.querySelectorAll('.call-peer video')];
  const audios = [...document.querySelectorAll('.call-peer audio')];
  return {
    videoCount: videos.length,
    videoHasStream: videos.some(v => v.srcObject !== null),
    audioHasStream: audios.some(a => a.srcObject !== null)
  };
});
check('远端视频轨已挂上', mediaA.videoCount > 0 && mediaA.videoHasStream, JSON.stringify(mediaA));
check('远端音频轨已挂上', mediaA.audioHasStream, JSON.stringify(mediaA));
await A.page.screenshot({ path: path.join(OUT, 'call-two-peers.png') });

console.log('\n== 静音与关摄像头对对端可见');
await A.page.evaluate(() => document.querySelector('[data-cc-id="call.toggle-mic"]').click());
await sleep(2500);
const afterMute = await B.page.evaluate(() => {
  const p = window.__chatcraft.services.resolve('calls').state.peers[0];
  return p ? { microphone: p.microphone, camera: p.camera } : null;
});
check('B 看到 A 已静音', afterMute?.microphone === false, JSON.stringify(afterMute));
const selfMute = await A.page.evaluate(() => window.__chatcraft.services.resolve('calls').state.microphone);
check('A 本地状态同步', selfMute === false, String(selfMute));

await A.page.evaluate(() => document.querySelector('[data-cc-id="call.toggle-camera"]').click());
await sleep(2500);
const afterCam = await B.page.evaluate(() => {
  const p = window.__chatcraft.services.resolve('calls').state.peers[0];
  return p ? { microphone: p.microphone, camera: p.camera } : null;
});
check('B 看到 A 关了摄像头', afterCam?.camera === false, JSON.stringify(afterCam));

console.log('\n== 挂断后双方都回到空闲');
await A.page.evaluate(() => document.querySelector('[data-cc-id="call.hangup"]').click());
await sleep(3500);
const leftA = await A.page.evaluate(() => {
  const s = window.__chatcraft.services.resolve('calls').state;
  return { phase: s.phase, roomId: s.roomId, peers: s.peers.length };
});
check('A 回到 idle 且清空', leftA.phase === 'idle' && leftA.roomId === null && leftA.peers === 0, JSON.stringify(leftA));
const leftB = await B.page.evaluate(() => window.__chatcraft.services.resolve('calls').state.peers.length);
check('B 的参与者列表清空', leftB === 0, String(leftB));
check('发起入口回来了', await A.page.evaluate(() => Boolean(document.querySelector('[data-cc-id="call.start"]'))));

console.log('\n== 纯语音模式不开摄像头');
await A.page.evaluate(() => document.querySelector('[data-cc-id="call.start-audio"]').click());
await A.page.waitForFunction(
  () => window.__chatcraft.services.resolve('calls').state.phase === 'connected',
  { timeout: 45000 }
).catch(() => {});
const audioOnly = await A.page.evaluate(() => {
  const s = window.__chatcraft.services.resolve('calls').state;
  return { mic: s.microphone, cam: s.camera, phase: s.phase };
});
check('纯语音：开麦不开摄像头', audioOnly.mic === true && audioOnly.cam === false, JSON.stringify(audioOnly));
await A.page.evaluate(() => window.__chatcraft.services.resolve('calls').leave());
await sleep(2000);

console.log('\n== 重复发起被拒');
await A.page.evaluate(() => window.__chatcraft.services.resolve('calls').join(
  window.__chatcraft.services.resolve('transport').server,
  window.__chatcraft.ui.currentRoomId
));
await sleep(3000);
const dup = await A.page.evaluate(async () => {
  const k = window.__chatcraft;
  try {
    await k.services.resolve('calls').join(k.services.resolve('transport').server, k.ui.currentRoomId);
    return 'allowed';
  } catch (e) { return String(e.message ?? e); }
});
check('已在通话中不能再发起', /已经在通话/.test(dup), dup);
await A.page.evaluate(() => window.__chatcraft.services.resolve('calls').leave());

console.log('\n== 设备枚举可用');
const devices = await A.page.evaluate(() => window.__chatcraft.services.resolve('calls').devices());
check('返回音频与视频设备数组', Array.isArray(devices.audio) && Array.isArray(devices.video), JSON.stringify({ a: devices.audio.length, v: devices.video.length }));

console.log('\n== 插件能调用通话（calls 能力）');
const pluginCalls = await A.page.evaluate(async () => {
  const host = window.__chatcraft.pluginHost;
  const pid = 'com.probe.calls';
  const manifest = { id: pid, name: '通话探针', version: '1.0.0', permissions: ['calls'] };
  const workerCode = [
    "let out = null;",
    "chatcraft.events.on('com.probe.calls.ask', async () => {",
    "  try {",
    "    const st = await chatcraft.calls.state();",
    "    const active = await chatcraft.calls.activeIn(st.roomId || 'x');",
    "    out = { phase: st.phase, hasPeers: Array.isArray(st.peers), active: typeof active === 'boolean' };",
    "  } catch (e) { out = { error: String(e.message ?? e) }; }",
    "  await chatcraft.events.emit('com.probe.calls.answer', out);",
    "});"
  ].join('\n');
  const digest = await window.__chatcraftMarketDigest({ manifest, workerCode, uiCode: '' });
  host.install({ manifest, workerCode, uiCode: '', source: 'local', digest });
  host.grant(pid, ['calls']);
  host.enable(pid);
  await new Promise(r => setTimeout(r, 1800));
  const answer = new Promise((resolve) => {
    const off = window.__chatcraft.events.on('com.probe.calls.answer', (e) => { off(); resolve(e.payload); });
    setTimeout(() => resolve('timeout'), 9000);
  });
  window.__chatcraft.events.emit('com.probe.calls.ask', {});
  return answer;
});
check('插件可读通话状态', pluginCalls && pluginCalls.phase === 'idle', JSON.stringify(pluginCalls));
check('插件可查房间是否有人在通话', pluginCalls?.active === true, JSON.stringify(pluginCalls));

console.log('\n== 未授权 calls 的插件被拒');
const denied = await A.page.evaluate(async () => {
  const host = window.__chatcraft.pluginHost;
  const pid = 'com.probe.nocalls';
  const manifest = { id: pid, name: '无权限探针', version: '1.0.0', permissions: ['calls', 'storage'] };
  const workerCode = [
    "let out = null;",
    "chatcraft.events.on('com.probe.nocalls.ask', async () => {",
    "  try { await chatcraft.calls.state(); out = 'allowed'; }",
    "  catch (e) { out = { denied: true, reason: String((e && e.message) || '') }; }",
    "  await chatcraft.events.emit('com.probe.nocalls.answer', out);",
    "});"
  ].join('\n');
  const digest = await window.__chatcraftMarketDigest({ manifest, workerCode, uiCode: '' });
  host.install({ manifest, workerCode, uiCode: '', source: 'local', digest });
  // 只授 storage，不授 calls
  host.grant(pid, ['storage']);
  host.enable(pid);
  await new Promise(r => setTimeout(r, 1800));
  const answer = new Promise((resolve) => {
    const off = window.__chatcraft.events.on('com.probe.nocalls.answer', (e) => {
      const v = e?.payload;
      if (!v || v.denied !== true) return;
      off();
      // 错误对象的属性不可枚举，必须在 worker 里显式取 message 再传出来。
      resolve({ denied: true, reason: String(v.reason ?? '') });
    });
    setTimeout(() => resolve('timeout'), 9000);
  });
  window.__chatcraft.events.emit('com.probe.nocalls.ask', {});
  return answer;
});
// 桥回的错误对象形如 {msg, pluginId}；也可能直接是字符串。
// 注意：桥回的错误对象属性不可枚举，JSON.stringify 会丢掉 message，
// 所以 worker 里必须显式取 e.message 再传。授权拒绝本身是正确的。
check('未授权时通话调用被拒', denied?.denied === true && /未授权/.test(String(denied?.reason ?? '')), JSON.stringify(denied));

check('无未捕获页面错误', A.errors.length === 0, JSON.stringify(A.errors.slice(0, 2)));

await browser.close();
try { console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`, { encoding: 'utf8' }).trim()); } catch {}
console.log(failures.length ? `\nRESULT: FAILED (${failures.length})` : '\nRESULT: OK');
process.exitCode = failures.length ? 1 : 0;
