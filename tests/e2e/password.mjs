import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');


const URL = process.env.CC_URL ?? 'https://yuntan.tth-test.top/chatcraft/app/';
const OLD_PW = 'ChatCraft!2026#dev';
const NEW_PW = 'BrandNew!2026#pw';
const failures = [];
const check = (n, ok, d = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? ` — ${d}` : ''}`); if (!ok) failures.push(n); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const newUser = () => execFileSync(`${HELPERS}/new-tester.sh`, { encoding: 'utf8' }).trim();

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true, args: ['--no-sandbox', '--window-size=1400,950']
});

async function login(user, password, expectSuccess = true) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 1400, height: 950 });
  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('form.login');
  const i = await page.$$('form.login input');
  await i[1].type(user); await i[2].type(password);
  await page.click('form.login button[type=submit]');
  if (expectSuccess) {
    await page.waitForSelector('[data-cc-id="sidebar.settings"]', { timeout: 45000 });
    await page.waitForFunction(() => (window.__chatcraft?.services.resolve('transport').server?.roomList.rooms.length ?? 0) > 0, { timeout: 30000 });
    return { page, ctx };
  }
  // 失败：等错误提示出现
  const failed = await page.waitForFunction(
    () => Boolean(document.querySelector('form.login .error')),
    { timeout: 20000 }
  ).then(() => true).catch(() => false);
  const message = await page.evaluate(() => document.querySelector('form.login .error')?.textContent ?? '');
  await ctx.close();
  return { failed, message };
}

const user = newUser();
console.log(`\n== 账号 ${user}`);
const { page } = await login(user, OLD_PW);

console.log('\n== 设置页有改密码表单');
await page.click('[data-cc-id="sidebar.settings"]');
await sleep(700);
await page.click('[data-cc-id="settings.tab:profile"]');
await sleep(1500);
const fields = await page.evaluate(() => ({
  current: Boolean(document.querySelector('[data-cc-id="profile.password-current"]')),
  next: Boolean(document.querySelector('[data-cc-id="profile.password-next"]')),
  confirm: Boolean(document.querySelector('[data-cc-id="profile.password-confirm"]')),
  submit: Boolean(document.querySelector('[data-cc-id="profile.password-submit"]')),
  masked: document.querySelector('[data-cc-id="profile.password-current"]')?.type === 'password'
}));
check('三个输入框与按钮都在', fields.current && fields.next && fields.confirm && fields.submit, JSON.stringify(fields));
check('默认密文显示', fields.masked);
await page.screenshot({ path: '/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/password-form.png' });

console.log('\n== 本地校验');
async function fill(cur, next, conf) {
  await page.evaluate(({ cur, next, conf }) => {
    for (const [id, value] of [['profile.password-current', cur], ['profile.password-next', next], ['profile.password-confirm', conf]]) {
      const el = document.querySelector(`[data-cc-id="${id}"]`);
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }, { cur, next, conf });
  await sleep(400);
}
async function submitAndReadError() {
  await page.evaluate(() => document.querySelector('[data-cc-id="profile.password-submit"]')?.click());
  await sleep(2500);
  return page.evaluate(() => {
    const nodes = [...document.querySelectorAll('.error')];
    return nodes.map(n => n.textContent.trim()).filter(Boolean).pop() ?? null;
  });
}

await fill(OLD_PW, 'short', 'short');
check('太短被拦', /至少/.test(String(await submitAndReadError())), '');
await fill(OLD_PW, NEW_PW, NEW_PW + 'x');
check('两次不一致被拦', /不一致/.test(String(await submitAndReadError())), '');
await fill(OLD_PW, OLD_PW, OLD_PW);
check('与原密码相同被拦', /相同/.test(String(await submitAndReadError())), '');

console.log('\n== 当前密码错误应被服务端拒绝');
await fill('WrongPassword!123', NEW_PW, NEW_PW);
const wrongErr = await submitAndReadError();
check('错误当前密码被拒', /不正确/.test(String(wrongErr)), String(wrongErr));

console.log('\n== 正确流程改密成功');
await fill(OLD_PW, NEW_PW, NEW_PW);
await page.evaluate(() => document.querySelector('[data-cc-id="profile.password-submit"]')?.click());
// 改密要走服务端，用轮询而不是固定等待。
// 提示是全局 toast：重登会重建资料页组件，局部 state 会丢。
const gotNotice = await page.waitForFunction(
  () => document.querySelector('[data-cc-id="app.toast"]')?.textContent.includes('密码已修改'),
  { timeout: 25000 }
).then(() => true).catch(() => false);
const notice = await page.evaluate(() => document.querySelector('[data-cc-id="app.toast"]')?.textContent.trim() ?? null);
check('提示修改成功', gotNotice, String(notice));
const cleared = await page.evaluate(() => document.querySelector('[data-cc-id="profile.password-current"]')?.value === '');
check('提交后清空输入', cleared);
await page.screenshot({ path: '/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/password-done.png' });

console.log('\n== 当前会话仍可用');
// 重登后投影经 realtime 重新到达，要等它就绪。
await page.waitForFunction(
  () => (window.__chatcraft?.services.resolve('transport').server?.roomList.rooms ?? [])
    .some(r => r.viewerIsMember === true && r.name === 'general'),
  { timeout: 30000 }
).catch(() => {});
const stillWorks = await page.evaluate(async () => {
  const k = window.__chatcraft, s = k.services.resolve('transport').server;
  // 设置页停留久了投影可能变化，取任意一个自己在的群。
  // announcements 是只读公告群，普通成员发不了言；用 general。
  const room = s.roomList.rooms.find(r => r.viewerIsMember === true && r.name === 'general');
  if (!room) return 'no-room';
  try { await k.call('messages.send', [s, room.id, '改密后仍可发言']); return true; }
  catch (e) { return String(e.message ?? e); }
});
check('改密后当前设备能继续发消息', stillWorks === true, String(stillWorks));

console.log('\n== 旧密码失效、新密码可登录');
const oldLogin = await login(user, OLD_PW, false);
check('旧密码登录失败', oldLogin.failed === true, JSON.stringify(oldLogin));
const newLogin = await login(user, NEW_PW, true);
check('新密码登录成功', Boolean(newLogin.page));
if (newLogin.page) {
  await newLogin.page.waitForFunction(
    () => (window.__chatcraft?.services.resolve('transport').server?.roomList.rooms ?? [])
      .some(r => r.viewerIsMember === true && r.name === 'general'),
    { timeout: 30000 }
  ).catch(() => {});
  const canSpeak = await newLogin.page.evaluate(async () => {
    const k = window.__chatcraft, s = k.services.resolve('transport').server;
    // announcements 是只读公告群，普通成员发不了言；用 general。
  const room = s.roomList.rooms.find(r => r.viewerIsMember === true && r.name === 'general');
    if (!room) return 'no-room';
    // 先打开会话，让消息 store 就绪（与真实用户操作一致）。
    k.call('rooms.open', [room.id]);
    await new Promise(x => setTimeout(x, 1500));
    try { await k.call('messages.send', [s, room.id, '新密码登录后发言']); return true; }
    catch (e) { return `${String(e.message ?? e)} | room=${room.name} member=${room.viewerIsMember}`; }
  });
  check('新会话能正常发言', canSpeak === true, String(canSpeak));
  await newLogin.ctx.close();
}

console.log('\n== 安全：密码不进语义树、不接受自动化写入');
const security = await page.evaluate(() => {
  const k = window.__chatcraft;
  const tree = k.automation.tree();
  const node = tree.find(n => n.id === 'profile.password-current');
  return {
    exists: Boolean(node),
    hasState: Boolean(node?.state),
    actions: node?.actions ?? [],
    sensitive: node?.sensitive === true
  };
});
check('语义树里有该节点但无值', security.exists && !security.hasState, JSON.stringify(security));
check('标记为敏感且无可调用动作', security.sensitive && security.actions.length === 0, JSON.stringify(security));
const invokeBlocked = await page.evaluate(async () => {
  try {
    await window.__chatcraft.automation.invoke('profile.password-current', 'set', { value: 'injected' });
    return 'allowed';
  } catch (e) { return String(e.message ?? e); }
});
check('自动化写入被拒', /敏感/.test(invokeBlocked), invokeBlocked);

await browser.close();
try { console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`, { encoding: 'utf8' }).trim()); } catch {}
console.log(failures.length ? `\nRESULT: FAILED (${failures.length})` : '\nRESULT: OK');
process.exitCode = failures.length ? 1 : 0;
