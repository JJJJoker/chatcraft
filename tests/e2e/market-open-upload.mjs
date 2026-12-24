import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');
const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'out');
const TARGET = process.env.CC_URL ?? 'https://yuntan.tth-test.top/chatcraft/app/';
const ORIGIN = new URL(TARGET).origin;
const PW = 'ChatCraft!2026#dev';
const failures = [];
const check = (n, ok, d = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? ` — ${d}` : ''}`); if (!ok) failures.push(n); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const newUser = () => execFileSync(`${HELPERS}/new-tester.sh`, { encoding: 'utf8' }).trim();

fs.mkdirSync(OUT, { recursive: true });

async function tokenFor(login) {
  const res = await fetch(`${ORIGIN}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login, password: PW })
  });
  return (await res.json()).token;
}
// 生成一张最小合法 PNG 作截图素材
if (!fs.existsSync(path.join(OUT, 'probe-shot.png'))) {
  execFileSync('/Users/tongtianhao/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python/bin/python3', ['-c',
    `from PIL import Image; Image.new('RGB',(120,90),(70,110,230)).save(${JSON.stringify(path.join(OUT, 'probe-shot.png'))})`]);
}
const shotData = 'data:image/png;base64,' + fs.readFileSync(path.join(OUT, 'probe-shot.png')).toString('base64');

function body(id, name) {
  return {
    manifest: { id, name, version: '1.0.0', description: '验证公开上传与作者标签的探针插件说明文字', permissions: ['ui.modules'], tags: ['工具'] },
    category: 'tool', workerCode: '// probe', uiCode: '', readme: '', screenshots: [shotData]
  };
}
async function upload(token, payload) {
  const res = await fetch(`${ORIGIN}/market/upload`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload)
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}
async function checkId(id, token) {
  const res = await fetch(`${ORIGIN}/market/check-id?id=${encodeURIComponent(id)}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {}
  });
  return res.json();
}

const A = newUser(), B = newUser();
console.log(`\n== 作者 A ${A} / 作者 B ${B}`);
const tA = await tokenFor(A), tB = await tokenFor(B);
const stamp = Date.now().toString().slice(-6);
const idA = `com.${A}.probe${stamp}`;

console.log('\n== 任何登录用户都能上传（无需白名单）');
const first = await upload(tA, body(idA, '公开上传探针'));
check('普通账号上传成功', first.status === 200 && first.json?.ok === true, JSON.stringify(first));

console.log('\n== 索引里带上作者名');
const index = await (await fetch(`${ORIGIN}/market/index.json`)).json();
const mine = index.plugins.find(p => p.id === idA);
check('出现在公开索引里', Boolean(mine), idA);
check('标记为非官方', mine?.official === false, String(mine?.official));
check('作者是上传者本人', mine?.author === A, `${mine?.author} vs ${A}`);

console.log('\n== id 预检接口');
const fresh = await checkId(`com.brandnew.tool${stamp}`);
check('全新 id 可用', fresh.available === true, JSON.stringify(fresh));
const taken = await checkId(idA, tB);
check('别人占用时不可用', taken.available === false, JSON.stringify(taken));
check('提示换 id 而非拒绝上传', /换一个/.test(String(taken.reason ?? '')), taken.reason);
const own = await checkId(idA, tA);
check('自己的 id 可更新', own.available === true && own.ownedByYou === true, JSON.stringify(own));
const reserved = await checkId('top.chatcraft.mine');
check('官方命名空间被挡', reserved.available === false, JSON.stringify(reserved));
const badFormat = await checkId('not-reverse-domain');
check('格式不对有明确提示', badFormat.available === false && /反向域名/.test(String(badFormat.reason ?? '')), JSON.stringify(badFormat));

console.log('\n== 撞 id 的 403 文案要说清怎么办');
const clash = await upload(tB, body(idA, '想抢同一个 id'));
check('撞 id 返回 403', clash.status === 403, JSON.stringify(clash));
check('错误码为 ID_TAKEN', clash.json?.code === 'ID_TAKEN', clash.json?.code);
check('文案说明市场开放', /所有登录用户开放/.test(String(clash.json?.error ?? '')), String(clash.json?.error).slice(0, 120));
check('给出建议 id', Boolean(clash.json?.suggestedId), clash.json?.suggestedId);

console.log('\n== 换个自己的 id 就能发');
const idB = `com.${B}.probe${stamp}`;
const second = await upload(tB, body(idB, '另一个作者的探针'));
check('换 id 后上传成功', second.status === 200, JSON.stringify(second));

console.log('\n== 界面把作者做成标签');
const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true, args: ['--no-sandbox', '--window-size=1440,1000']
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 1000 });
await page.goto(TARGET, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('form.login');
const inputs = await page.$$('form.login input');
await inputs[1].type(newUser()); await inputs[2].type(PW);
await page.click('form.login button[type=submit]');
await page.waitForSelector('[data-cc-id="sidebar.settings"]', { timeout: 45000 });
await page.evaluate(() => document.querySelector('[data-cc-id="sidebar.settings"]').click());
await sleep(800);
await page.evaluate(() => document.querySelector('[data-cc-id="settings.tab:market"]').click());
await sleep(3000);
// 切到社区筛选，确保新上传的可见
await page.evaluate(() => document.querySelector('[data-cc-id="market.source:community"]')?.click());
await sleep(2000);
const cards = await page.evaluate(() => [...document.querySelectorAll('.market-card, .market-item, li')]
  .filter(el => el.querySelector('.tag.author'))
  .map(el => ({
    name: el.querySelector('strong')?.textContent?.trim() ?? '',
    author: el.querySelector('.tag.author')?.textContent?.trim() ?? '',
    community: Boolean(el.querySelector('.tag.warn'))
  })));
check('社区卡片带作者标签', cards.length >= 2, JSON.stringify(cards.slice(0, 4)));
check('作者标签以 @ 开头', cards.every(c => c.author.startsWith('@')), JSON.stringify(cards.map(c => c.author)));
const officialHasAuthor = await page.evaluate(() => {
  const rows = [...document.querySelectorAll('li, .market-card')];
  return rows.some(el => el.querySelector('.tag.on') && el.querySelector('.tag.author'));
});
check('官方插件不加作者标签', !officialHasAuthor);
await page.screenshot({ path: path.join(OUT, 'market-author-tags.png') });

console.log('\n== 上传表单实时预检');
await page.evaluate(() => document.querySelector('[data-cc-id="market.upload-open"]')?.click());
await page.waitForSelector('[data-cc-id="upload.id"]', { timeout: 20000 });
await sleep(1200);
await page.evaluate((v) => {
  const el = document.querySelector('[data-cc-id="upload.id"]');
  el.value = v; el.dispatchEvent(new Event('input', { bubbles: true }));
}, idA);
await sleep(2200);
const precheckBad = await page.evaluate(() => ({
  hint: [...document.querySelectorAll('.field .hint.bad')].map(e => e.textContent.trim()),
  submitDisabled: document.querySelector('[data-cc-id="upload.submit"]')?.disabled
}));
check('占用 id 显示红色提示', precheckBad.hint.length > 0, JSON.stringify(precheckBad));
check('提交按钮被禁用', precheckBad.submitDisabled === true, String(precheckBad.submitDisabled));
await page.screenshot({ path: path.join(OUT, 'upload-id-taken.png') });

await page.evaluate((v) => {
  const el = document.querySelector('[data-cc-id="upload.id"]');
  el.value = v; el.dispatchEvent(new Event('input', { bubbles: true }));
}, `com.freshname.plugin${stamp}`);
await sleep(2200);
const precheckOk = await page.evaluate(() => ({
  ok: [...document.querySelectorAll('.field .hint.ok')].map(e => e.textContent.trim())
}));
check('可用 id 显示绿色提示', precheckOk.ok.length > 0, JSON.stringify(precheckOk));
await page.screenshot({ path: path.join(OUT, 'upload-id-free.png') });

await browser.close();

console.log('\n== 清理探针插件');
for (const [token, id] of [[tA, idA], [tB, idB]]) {
  await fetch(`${ORIGIN}/market/plugin/${encodeURIComponent(id)}`, {
    method: 'DELETE', headers: { Authorization: `Bearer ${token}` }
  }).catch(() => {});
}
try { console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`, { encoding: 'utf8' }).trim()); } catch {}
console.log(failures.length ? `\nRESULT: FAILED (${failures.length})` : '\nRESULT: OK');
process.exitCode = failures.length ? 1 : 0;
