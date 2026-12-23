import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');

const URL = process.env.CC_URL ?? 'https://yuntan.tth-test.top/chatcraft/app/';
const PW = 'ChatCraft!2026#dev';
const failures = [];
const check = (n, ok, d='') => { console.log(`${ok?'PASS':'FAIL'}  ${n}${d?` — ${d}`:''}`); if(!ok) failures.push(n); };
const sleep = ms => new Promise(r=>setTimeout(r,ms));
const newUser = () => execFileSync(`${HELPERS}/new-tester.sh`,{encoding:'utf8'}).trim();

const browser = await puppeteer.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--no-sandbox','--window-size=1440,950']});

async function device(user){
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({width:1440,height:950});
  await page.goto(URL,{waitUntil:'domcontentloaded'});
  await page.waitForSelector('form.login');
  const i = await page.$$('form.login input');
  await i[1].type(user); await i[2].type(PW);
  await page.click('form.login button[type=submit]');
  await page.waitForSelector('[data-cc-id="sidebar.settings"]',{timeout:45000});
  await page.waitForFunction(()=>(window.__chatcraft?.services.resolve('transport').server?.roomList.rooms.length??0)>0,{timeout:30000});
  return {page, ctx};
}
async function openMarket(page){
  await page.evaluate(()=>document.querySelector('[data-cc-id="sidebar.settings"]').click()); await sleep(800);
  await page.evaluate(()=>document.querySelector('[data-cc-id="settings.tab:market"]').click()); await sleep(2600);
}
/** 造一张小截图 data URL。 */
function fakeShot(color) {
  const png = execFileSync('/Users/tongtianhao/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python/bin/python3', ['-c',
    `from PIL import Image\nimport io,base64\nim=Image.new('RGB',(320,200),${color})\nb=io.BytesIO()\nim.save(b,'PNG')\nprint('data:image/png;base64,'+base64.b64encode(b.getvalue()).decode())`], {encoding:'utf8'}).trim();
  return png;
}

const author = newUser(), rater = newUser();
console.log(`\n== 作者 ${author} / 评分者 ${rater}`);
const A = await device(author), R = await device(rater);

console.log('\n== 索引含分级、分类、统计字段');
await openMarket(A.page);
const index = await A.page.evaluate(async ()=>{
  const m = await import('/src/kernel/market.ts').catch(()=>null);
  const res = await fetch('/market/index.json');
  return res.json();
});
check('索引格式为 ccmarket/2', index.format === 'ccmarket/2', index.format);
check('带分类表', Array.isArray(index.categories) && index.categories.length >= 5, JSON.stringify(index.categories?.map(c=>c.id)));
const official = index.plugins.filter(p=>p.official);
check('官方插件都标 official', official.length >= 7, String(official.length));
check('每个条目有 rating/installs/category', index.plugins.every(p=>p.rating && typeof p.installs==='number' && p.category), '');

console.log('\n== 上传社区插件（经 API，等价于表单提交）');
const PID = `com.test.demo${Date.now().toString().slice(-6)}`;
const upload = await A.page.evaluate(async ({pid, shot})=>{
  const k = window.__chatcraft;
  const cfg = k.services.resolve('transport').server.connection.apiConfig;
  const token = (cfg.renewBearerToken ? await cfg.renewBearerToken(false) : null) ?? cfg.bearerToken ?? '';
  const manifest = {
    id: pid, name: '演示待办清单', version: '1.2.0',
    description: '一个用来验证社区市场流程的示例插件，会在侧边栏加一个待办 tab。',
    permissions: ['ui.modules','storage'], tags: ['工具','效率']
  };
  const workerCode = "chatcraft.modules.register({id:'" + pid + ".tab',slot:'sidebar.tab',title:'待办'});";
  const res = await fetch('/market/upload', {
    method:'POST',
    headers:{'Content-Type':'application/json', Authorization:`Bearer ${token}`},
    body: JSON.stringify({manifest, category:'tool', workerCode, uiCode:'', readme:'安装后侧边栏出现「待办」。', screenshots:[shot]})
  });
  return {status:res.status, body: await res.json()};
}, {pid: PID, shot: fakeShot('(92,124,250)')});
check('上传成功', upload.status === 200 && upload.body.ok === true, JSON.stringify(upload));

console.log('\n== 校验：缺截图 / 坏版本 / 占用官方 id 都被拒');
async function tryUpload(mutate) {
  return A.page.evaluate(async ({pid, shot, mutate})=>{
    const k = window.__chatcraft;
    const cfg = k.services.resolve('transport').server.connection.apiConfig;
    const token = (cfg.renewBearerToken ? await cfg.renewBearerToken(false) : null) ?? cfg.bearerToken ?? '';
    const base = {
      manifest:{id:pid,name:'测试插件',version:'1.0.0',description:'这是一个足够长的功能说明文本',permissions:[],tags:[]},
      category:'tool', workerCode:'// noop', uiCode:'', readme:'', screenshots:[shot]
    };
    if (mutate === 'no-shot') base.screenshots = [];
    if (mutate === 'bad-version') base.manifest.version = 'v1';
    if (mutate === 'official-id') base.manifest.id = 'top.chatcraft.aurora';
    if (mutate === 'reserved') base.manifest.id = 'top.chatcraft.evil';
    if (mutate === 'short-desc') base.manifest.description = '短';
    const res = await fetch('/market/upload',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify(base)});
    return {status:res.status, error:(await res.json()).error};
  }, {pid: PID + '.x', shot: fakeShot('(200,100,100)'), mutate});
}
for (const [kind, label] of [['no-shot','缺截图'],['bad-version','版本号格式'],['official-id','占用官方 id'],['reserved','官方保留命名空间'],['short-desc','说明太短']]) {
  const r = await tryUpload(kind);
  check(`${label}被拒`, r.status === 400, JSON.stringify(r));
}

console.log('\n== 别人不能覆盖我的插件');
const hijack = await R.page.evaluate(async (pid)=>{
  const k = window.__chatcraft;
  const cfg = k.services.resolve('transport').server.connection.apiConfig;
  const token = (cfg.renewBearerToken ? await cfg.renewBearerToken(false) : null) ?? cfg.bearerToken ?? '';
  const res = await fetch('/market/upload',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},
    body: JSON.stringify({manifest:{id:pid,name:'劫持',version:'9.0.0',description:'试图覆盖别人发布的插件说明文本',permissions:[],tags:[]},category:'tool',workerCode:'// evil',uiCode:'',readme:'',screenshots:['data:image/png;base64,iVBORw0KGgo=']})});
  return res.status;
}, PID);
check('他人覆盖被拒（403）', hijack === 403, String(hijack));

console.log('\n== 市场里能看到社区插件与分级');
await A.page.evaluate(()=>document.querySelector('[data-cc-id="market.refresh"]').click()); await sleep(2800);
const listed = await A.page.evaluate(()=>({
  cards: [...document.querySelectorAll('.market-card')].length,
  hasCommunityTag: [...document.querySelectorAll('.tag.warn')].some(t=>t.textContent.includes('社区')),
  hasOfficialTag: [...document.querySelectorAll('.tag.on')].some(t=>t.textContent.includes('官方')),
  versions: [...document.querySelectorAll('.market-title .tag')].map(t=>t.textContent.trim()).filter(t=>/^\d+\.\d+\.\d+$/.test(t)).length
}));
check('列表渲染出卡片', listed.cards >= 8, String(listed.cards));
check('同时有官方与社区标记', listed.hasCommunityTag && listed.hasOfficialTag, JSON.stringify(listed));
check('显示版本号', listed.versions >= 8, String(listed.versions));
await A.page.screenshot({path:'/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/market-list.png'});

console.log('\n== 按来源筛选');
await A.page.evaluate(()=>document.querySelector('[data-cc-id="market.source:community"]').click()); await sleep(1200);
const onlyCommunity = await A.page.evaluate(()=>({
  n: document.querySelectorAll('.market-card').length,
  allCommunity: [...document.querySelectorAll('.market-card')].every(c=>c.querySelector('.tag.warn'))
}));
check('只看社区时全是社区插件', onlyCommunity.n >= 1 && onlyCommunity.allCommunity, JSON.stringify(onlyCommunity));
await A.page.evaluate(()=>document.querySelector('[data-cc-id="market.source:official"]').click()); await sleep(1200);
const onlyOfficial = await A.page.evaluate(()=>[...document.querySelectorAll('.market-card')].every(c=>c.querySelector('.tag.on')));
check('只看官方时全是官方插件', onlyOfficial);
await A.page.evaluate(()=>document.querySelector('[data-cc-id="market.source:official"]').click()); await sleep(600);

console.log('\n== 按分类筛选');
await A.page.evaluate(()=>document.querySelector('[data-cc-id="market.category:ui"]').click()); await sleep(1200);
const uiOnly = await A.page.evaluate(()=>[...document.querySelectorAll('.market-card')].map(c=>c.innerText));
check('界面分类里有极光/微信等', uiOnly.some(t=>t.includes('极光')) && uiOnly.every(t=>!t.includes('哨兵')), `${uiOnly.length} 个`);
await A.page.evaluate(()=>document.querySelector('[data-cc-id="market.category:ai"]').click()); await sleep(1000);
await A.page.evaluate(()=>document.querySelector('[data-cc-id="market.category:tool"]').click()); await sleep(1200);
const toolOnly = await A.page.evaluate(()=>[...document.querySelectorAll('.market-card')].map(c=>c.innerText));
check('工具分类含投票或哨兵', toolOnly.some(t=>t.includes('投票')||t.includes('哨兵')), `${toolOnly.length} 个`);

console.log('\n== 按名称搜索');
await A.page.evaluate(()=>{
  const el=document.querySelector('[data-cc-id="market.search"]');
  el.value='投票'; el.dispatchEvent(new Event('input',{bubbles:true}));
});
await sleep(1200);
const searched = await A.page.evaluate(()=>[...document.querySelectorAll('.market-card strong')].map(e=>e.textContent));
check('搜「投票」只出投票插件', searched.length >= 1 && searched.every(n=>n.includes('投票')), JSON.stringify(searched));
await A.page.evaluate(()=>{
  const el=document.querySelector('[data-cc-id="market.search"]');
  el.value=''; el.dispatchEvent(new Event('input',{bubbles:true}));
});
await sleep(1000);

console.log('\n== 详情页：截图、评分、评论');
// 前面筛到了「工具」分类且搜过关键词，先回到全部才能看到刚上传的插件。
await A.page.evaluate(()=>{
  const chips=[...document.querySelectorAll('.chip')];
  chips.find(c=>c.textContent.includes('全部分类'))?.click();
  chips.find(c=>c.textContent.startsWith('全部 '))?.click();
  const el=document.querySelector('[data-cc-id="market.search"]');
  if(el){el.value='';el.dispatchEvent(new Event('input',{bubbles:true}));}
});
await sleep(1500);
const found = await A.page.evaluate((pid)=>Boolean(document.querySelector(`[data-cc-id="market.detail:${pid}"]`)), PID);
check('列表里能找到刚上传的插件', found);
await A.page.evaluate((pid)=>document.querySelector(`[data-cc-id="market.detail:${pid}"]`)?.click(), PID);
await sleep(3000);
const detailView = await A.page.evaluate(()=>({
  shots: document.querySelectorAll('.shot-strip img, .shot-thumb img').length,
  hasStars: Boolean(document.querySelector('.stars')),
  hasCommentForm: Boolean(document.querySelector('[data-cc-id="market.comment-draft"]')),
  title: document.querySelector('.market-detail h3')?.textContent,
  dialog: Boolean(document.querySelector('.market-detail')),
  errs: [...document.querySelectorAll('.market-detail .error')].map(e=>e.textContent),
  hints: [...document.querySelectorAll('.market-detail .hint')].map(e=>e.textContent).slice(0,6)
}));
console.log('  详情实况:', JSON.stringify(detailView));
check('详情有截图', detailView.shots >= 1, JSON.stringify(detailView));
check('详情有星级与评论框', detailView.hasStars && detailView.hasCommentForm);
await A.page.screenshot({path:'/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/market-detail.png'});

console.log('\n== 打分（5 星制）');
await A.page.evaluate(()=>{
  const btns=[...document.querySelectorAll('.star-btn')];
  btns[4]?.click();
});
await sleep(2500);
const afterRate = await A.page.evaluate(()=>document.querySelector('.rating-bars')?.innerText ?? '');
check('评分分布出现', afterRate.includes('5'), afterRate.slice(0,40));

console.log('\n== 另一人打分与评论');
await openMarket(R.page);
await R.page.evaluate(()=>document.querySelector('[data-cc-id="market.refresh"]')?.click()); await sleep(2600);
await R.page.evaluate((pid)=>document.querySelector(`[data-cc-id="market.detail:${pid}"]`)?.click(), PID);
await sleep(3000);
const rRate = await R.page.evaluate(async (pid)=>{
  // 先确认详情已加载出星级按钮
  const btns=[...document.querySelectorAll('.star-btn')];
  if (btns.length < 5) return {err:'no-stars', n:btns.length};
  btns[2].click();
  await new Promise(x=>setTimeout(x,2500));
  const k=window.__chatcraft;
  const cfg=k.services.resolve('transport').server.connection.apiConfig;
  const token=(cfg.renewBearerToken?await cfg.renewBearerToken(false):null)??cfg.bearerToken??'';
  const res=await fetch('/market/detail/'+encodeURIComponent(pid),{headers:{Authorization:`Bearer ${token}`}});
  const d=await res.json();
  return {rating:d.rating, errs:[...document.querySelectorAll('.market-detail .error')].map(e=>e.textContent)};
}, PID);
console.log('  R 打分后:', JSON.stringify(rRate));
await sleep(1200);
await R.page.evaluate(()=>{
  const el=document.querySelector('[data-cc-id="market.comment-draft"]');
  el.value='装上了，侧边栏确实多了一个 tab，够用。';
  el.dispatchEvent(new Event('input',{bubbles:true}));
});
await sleep(600);
await R.page.evaluate(()=>document.querySelector('[data-cc-id="market.comment-send"]').click());
await sleep(2800);
const comments = await R.page.evaluate(()=>[...document.querySelectorAll('.comment p')].map(e=>e.textContent));
check('评论已发表', comments.some(t=>t.includes('侧边栏确实多了一个 tab')), JSON.stringify(comments));
const avg = await R.page.evaluate(async (pid)=>{
  const r = await fetch('/market/detail/'+encodeURIComponent(pid));
  const d = await r.json();
  return String(d.rating.average);
}, PID);
check('两人评分求平均（5+3)/2=4', avg.startsWith('4'), avg);
await R.page.screenshot({path:'/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/market-comments.png'});

console.log('\n== 改分覆盖旧分');
await R.page.evaluate(()=>{ [...document.querySelectorAll('.star-btn')][4]?.click(); });
await sleep(2500);
const avg2 = await R.page.evaluate(async (pid)=>{
  const r = await fetch('/market/detail/'+encodeURIComponent(pid));
  const d = await r.json();
  return String(d.rating.average);
}, PID);
check('改分后平均变为 5', avg2.startsWith('5'), avg2);

console.log('\n== 安装计数');
const before = await A.page.evaluate(async (pid)=>{
  const r = await fetch('/market/index.json'); const d = await r.json();
  return d.plugins.find(p=>p.id===pid)?.installs ?? -1;
}, PID);
await A.page.evaluate((pid)=>document.querySelector(`[data-cc-id="market.detail-install:${pid}"]`)?.click(), PID);
await sleep(5000);
const after = await A.page.evaluate(async (pid)=>{
  const r = await fetch('/market/index.json'); const d = await r.json();
  return d.plugins.find(p=>p.id===pid)?.installs ?? -1;
}, PID);
check('安装数 +1', after === before + 1, `${before} → ${after}`);
// 重复安装不重复计数
await A.page.evaluate((pid)=>document.querySelector(`[data-cc-id="market.detail-install:${pid}"]`)?.click(), PID);
await sleep(4500);
const again = await A.page.evaluate(async (pid)=>{
  const r = await fetch('/market/index.json'); const d = await r.json();
  return d.plugins.find(p=>p.id===pid)?.installs ?? -1;
}, PID);
check('同一账号重复安装不重复计数', again === after, `${after} → ${again}`);

console.log('\n== 未登录不能写');
const anon = await A.page.evaluate(async ()=>{
  const res = await fetch('/market/rate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pluginId:'top.chatcraft.aurora',stars:5})});
  return res.status;
});
check('无凭据打分返回 401', anon === 401, String(anon));

console.log('\n== 作者可下架');
await A.page.evaluate(()=>{
  [...document.querySelectorAll('.market-detail button')].find(b=>b.textContent.trim()==='下架')?.click();
});
await sleep(3000);
const gone = await A.page.evaluate(async (pid)=>{
  const r = await fetch('/market/index.json'); const d = await r.json();
  return !d.plugins.some(p=>p.id===pid);
}, PID);
check('下架后索引里没有它', gone);

await browser.close();
try { console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`,{encoding:'utf8'}).trim()); } catch {}

// 清掉本轮上传的测试插件（含失败轮次的残留），只认测试命名。
try {
  execFileSync('/Users/tongtianhao/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python/bin/python3', ['-c', `
import json, re, pathlib
p = pathlib.Path.home() / 'Servers/chatcraft/market-data/community.json'
if p.exists():
    d = json.loads(p.read_text())
    TEST = re.compile(r'^com\\.(test|uitest|demo)\\.')
    for pid in list(d.get('plugins', {})):
        if TEST.match(pid):
            del d['plugins'][pid]
            for key in ('ratings','comments','installs'):
                d.get(key, {}).pop(pid, None)
    p.write_text(json.dumps(d, ensure_ascii=False, indent=2))
`], { encoding: 'utf8' });
} catch {}

console.log(failures.length?`\nRESULT: FAILED (${failures.length})`:'\nRESULT: OK');
process.exitCode = failures.length?1:0;
