import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');
const URL='https://yuntan.tth-test.top/chatcraft/app/';
const PW='ChatCraft!2026#dev';
const failures=[]; const check=(n,ok,d='')=>{console.log(`${ok?'PASS':'FAIL'}  ${n}${d?` — ${d}`:''}`); if(!ok)failures.push(n);};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const u=execFileSync(`${HELPERS}/new-tester.sh`,{encoding:'utf8'}).trim();
const b=await puppeteer.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--no-sandbox']});
const p=await b.newPage();
await p.setViewport({width:1440,height:950});
await p.goto(URL,{waitUntil:'domcontentloaded'});
await p.waitForSelector('form.login');
const i=await p.$$('form.login input'); await i[1].type(u); await i[2].type(PW);
await p.click('form.login button[type=submit]');
await p.waitForSelector('[data-cc-id="sidebar.settings"]',{timeout:45000});
await p.waitForFunction(()=>(window.__chatcraft?.services.resolve('transport').server?.roomList.rooms.length??0)>0,{timeout:30000});
await p.evaluate(()=>document.querySelector('[data-cc-id="sidebar.settings"]').click()); await sleep(800);
await p.evaluate(()=>document.querySelector('[data-cc-id="settings.tab:market"]').click()); await sleep(2600);

console.log('\n== 打开上传表单');
await p.evaluate(()=>document.querySelector('[data-cc-id="market.upload-open"]').click()); await sleep(1500);
const form = await p.evaluate(()=>({
  dialog: Boolean(document.querySelector('.upload-form')),
  id: Boolean(document.querySelector('[data-cc-id="upload.id"]')),
  name: Boolean(document.querySelector('[data-cc-id="upload.name"]')),
  version: Boolean(document.querySelector('[data-cc-id="upload.version"]')),
  desc: Boolean(document.querySelector('[data-cc-id="upload.description"]')),
  category: Boolean(document.querySelector('[data-cc-id="upload.category"]')),
  shots: Boolean(document.querySelector('[data-cc-id="upload.shots"]')),
  permCount: document.querySelectorAll('.perm-item').length,
  submitDisabled: document.querySelector('[data-cc-id="upload.submit"]')?.disabled
}));
check('表单字段齐全', form.dialog && form.id && form.name && form.version && form.desc && form.category && form.shots, JSON.stringify(form));
check('权限清单可选', form.permCount >= 10, String(form.permCount));
check('未填完时提交禁用', form.submitDisabled === true);
await p.screenshot({path:'/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/market-upload-empty.png'});

console.log('\n== 填写表单');
const PID = `com.uitest.form${Date.now().toString().slice(-6)}`;
await p.evaluate((pid)=>{
  for (const [id,v] of [['upload.id',pid],['upload.name','表单上传演示'],['upload.version','2.1.0'],['upload.description','通过真实表单上传的演示插件，用来验证上传流程与必填校验是否正常工作。']]) {
    const el=document.querySelector(`[data-cc-id="${id}"]`);
    el.value=v; el.dispatchEvent(new Event('input',{bubbles:true}));
  }
  const sel=document.querySelector('[data-cc-id="upload.category"]');
  sel.value='tool'; sel.dispatchEvent(new Event('change',{bubbles:true}));
  // 勾两个权限
  const boxes=[...document.querySelectorAll('.perm-item input')];
  boxes[0]?.click(); boxes[1]?.click();
}, PID);
await sleep(900);
// 造一张图并上传
const shotFile='/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/upload-shot.png';
execFileSync('/Users/tongtianhao/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python/bin/python3',['-c',
  `from PIL import Image, ImageDraw\nim=Image.new('RGB',(640,400),(240,244,250))\nd=ImageDraw.Draw(im)\nd.rectangle([40,40,600,120],fill=(92,124,250))\nd.rectangle([40,150,600,360],outline=(200,208,220),width=2)\nim.save('${shotFile}')`]);
const fileInput = await p.$('[data-cc-id="upload.shots"]');
await fileInput.uploadFile(shotFile);
await sleep(2200);
const filled = await p.evaluate(()=>({
  shots: document.querySelectorAll('.shot-thumb-wrap img').length,
  submitDisabled: document.querySelector('[data-cc-id="upload.submit"]')?.disabled
}));
check('截图已载入', filled.shots === 1, JSON.stringify(filled));
check('填完后提交可用', filled.submitDisabled === false);
// 粘贴代码
await p.evaluate(()=>{
  const details=[...document.querySelectorAll('.upload-form details')].find(d=>d.textContent.includes('粘贴代码'));
  if(details) details.open=true;
});
await sleep(600);
await p.evaluate((pid)=>{
  const areas=[...document.querySelectorAll('.upload-form textarea.mono')];
  if(areas[0]){ areas[0].value="chatcraft.modules.register({id:'"+pid+".tab',slot:'sidebar.tab',title:'表单演示'});"; areas[0].dispatchEvent(new Event('input',{bubbles:true})); }
}, PID);
await sleep(700);
await p.screenshot({path:'/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/market-upload-filled.png'});

console.log('\n== 提交');
await p.evaluate(()=>document.querySelector('[data-cc-id="upload.submit"]').click());
await sleep(5000);
const result = await p.evaluate(async (pid)=>{
  const r=await fetch('/market/index.json'); const d=await r.json();
  const found=d.plugins.find(x=>x.id===pid);
  return { published: Boolean(found), version: found?.version, category: found?.category,
           shots: found?.screenshots?.length ?? 0, official: found?.official,
           errs:[...document.querySelectorAll('.upload-form .error')].map(e=>e.textContent) };
}, PID);
check('发布成功', result.published === true, JSON.stringify(result));
check('版本正确', result.version === '2.1.0', result.version);
check('标记为社区', result.official === false);
check('带截图', result.shots === 1, String(result.shots));

console.log('\n== 清理：下架');
await p.evaluate(()=>document.querySelector('[data-cc-id="market.refresh"]')?.click()); await sleep(2600);
await p.evaluate((pid)=>document.querySelector(`[data-cc-id="market.detail:${pid}"]`)?.click(), PID); await sleep(3000);
await p.evaluate(()=>{ [...document.querySelectorAll('.market-detail button')].find(x=>x.textContent.trim()==='下架')?.click(); });
await sleep(3000);
const gone = await p.evaluate(async (pid)=>{
  const r=await fetch('/market/index.json'); const d=await r.json();
  return !d.plugins.some(x=>x.id===pid);
}, PID);
check('已下架', gone);

await b.close();
console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`,{encoding:'utf8'}).trim());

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
process.exitCode=failures.length?1:0;
