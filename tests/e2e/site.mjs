import fs from 'node:fs';
import puppeteer from 'puppeteer-core';

const BASE = process.env.CC_BASE ?? 'https://yuntan.tth-test.top';
const OUT = '/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out';
fs.mkdirSync(OUT, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true, args: ['--no-sandbox', '--window-size=1440,900']
});
const failures = [];
const check = (n, ok, d = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? ` — ${d}` : ''}`); if (!ok) failures.push(n); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('requestfailed', r => errors.push(`[req] ${r.url().slice(-60)} ${r.failure()?.errorText}`));

console.log('\n== 官网首页');
const res = await page.goto(`${BASE}/chatcraft/`, { waitUntil: 'networkidle2', timeout: 45000 });
check('首页 200', res.status() === 200, String(res.status()));
const title = await page.title();
check('标题正确', title.includes('ChatCraft'), title);

const structure = await page.evaluate(() => ({
  sections: [...document.querySelectorAll('section[id]')].map(s => s.id),
  h2: [...document.querySelectorAll('h2')].map(h => h.textContent.trim()),
  svgCount: document.querySelectorAll('svg').length,
  animateCount: document.querySelectorAll('animate, animateMotion').length,
  imgs: [...document.querySelectorAll('.shot img')].map(i => ({ src: i.getAttribute('src'), ok: i.complete && i.naturalWidth > 0 })),
  tryLinks: [...document.querySelectorAll('a[href="app/"]')].length,
  githubLinks: [...document.querySelectorAll('a[href*="github.com/JJJJoker/chatcraft"]')].length
}));
check('七个锚点区块齐全', ['what','features','architecture','philosophy','ecosystem','showcase','start'].every(id => structure.sections.includes(id)), structure.sections.join(','));
check('SVG 动图存在', structure.svgCount >= 8 && structure.animateCount >= 8, `svg=${structure.svgCount} anim=${structure.animateCount}`);
check('截图元素齐全', structure.imgs.length >= 9, String(structure.imgs.length));
check('试用入口指向 app/', structure.tryLinks >= 3, String(structure.tryLinks));
check('GitHub 链接存在', structure.githubLinks >= 5, String(structure.githubLinks));
await page.screenshot({ path: `${OUT}/site-hero.png` });

console.log('\n== 各区块截图');
for (const id of ['features', 'architecture', 'philosophy', 'ecosystem', 'showcase', 'start']) {
  await page.evaluate((sid) => document.getElementById(sid)?.scrollIntoView({ behavior: 'instant', block: 'start' }), id);
  await sleep(1400);
  await page.screenshot({ path: `${OUT}/site-${id}.png` });
  console.log(`  site-${id}.png`);
}

// 图片用了 loading=lazy，滚到展示区后才加载
await page.evaluate(() => document.getElementById('showcase')?.scrollIntoView({ block: 'start' }));
await sleep(2500);
const loadedImgs = await page.evaluate(() => [...document.querySelectorAll('.shot img')].map(i => ({ src: i.getAttribute('src'), ok: i.complete && i.naturalWidth > 0 })));
check('所有截图真的加载出来', loadedImgs.every(i => i.ok), JSON.stringify(loadedImgs.filter(i => !i.ok)));

console.log('\n== 试用链接真的能进应用');
await page.evaluate(() => window.scrollTo(0, 0));
await sleep(600);
await page.evaluate(() => document.querySelector('.hero-cta a.primary')?.click());
await page.waitForFunction(() => location.pathname.includes('/chatcraft/app'), { timeout: 30000 });
const appUrl = page.url();
check('跳到 /chatcraft/app/', appUrl.includes('/chatcraft/app/'), appUrl);
const loginReady = await page.waitForSelector('form.login', { timeout: 30000 }).then(() => true).catch(() => false);
check('应用登录页正常渲染', loginReady);
const serverField = await page.evaluate(() => document.querySelector('form.login input')?.value ?? '');
check('服务器地址自动为公网 origin', serverField === BASE, serverField);
await page.screenshot({ path: `${OUT}/site-app-entry.png` });

console.log('\n== 应用资源路径正确');
const assets = await page.evaluate(() => ({
  scripts: [...document.querySelectorAll('script[src]')].map(s => s.getAttribute('src')),
  styles: [...document.querySelectorAll('link[rel=stylesheet]')].map(l => l.getAttribute('href')),
  manifest: document.querySelector('link[rel=manifest]')?.getAttribute('href')
}));
check('脚本走 /chatcraft/app/', assets.scripts.every(s => s.startsWith('/chatcraft/app/')), JSON.stringify(assets.scripts));
check('样式走 /chatcraft/app/', assets.styles.every(s => s.startsWith('/chatcraft/app/')), JSON.stringify(assets.styles));

console.log('\n== 移动端官网');
const m = await browser.newPage();
await m.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
await m.goto(`${BASE}/chatcraft/`, { waitUntil: 'networkidle2', timeout: 45000 });
await sleep(1200);
const mobile = await m.evaluate(() => ({
  overflow: document.documentElement.scrollWidth <= window.innerWidth + 1,
  navHidden: getComputedStyle(document.querySelector('.links')).display === 'none',
  heroCols: getComputedStyle(document.querySelector('.hero')).gridTemplateColumns
}));
check('窄屏无横向溢出', mobile.overflow);
check('窄屏隐藏导航链接', mobile.navHidden);
await m.screenshot({ path: `${OUT}/site-mobile.png`, fullPage: false });

console.log('\n== 控制台');
const noisy = errors.filter(e => !/favicon/.test(e));
console.log(noisy.length ? noisy.slice(0, 8).join('\n') : '(无异常)');
check('无页面错误', noisy.length === 0, noisy.slice(0, 2).join(' | '));

await browser.close();
console.log(failures.length ? `\nRESULT: FAILED (${failures.length})` : '\nRESULT: OK');
process.exitCode = failures.length ? 1 : 0;
