import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';

import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');
const SHOTS='/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/docs/screenshots';
const URL='https://yuntan.tth-test.top/chatcraft/app/';
const PW='ChatCraft!2026#dev';
const b=await puppeteer.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--no-sandbox']});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const newUser=()=>execFileSync(`${HELPERS}/new-tester.sh`,{encoding:'utf8'}).trim();
async function dev(u){
  const c=await b.createBrowserContext(); const p=await c.newPage();
  await p.setViewport({width:1440,height:900,deviceScaleFactor:2});
  await p.goto(URL,{waitUntil:'domcontentloaded'});
  await p.waitForSelector('form.login');
  const i=await p.$$('form.login input'); await i[1].type(u); await i[2].type(PW);
  await p.click('form.login button[type=submit]');
  await p.waitForSelector('[data-cc-id="sidebar.settings"]',{timeout:45000});
  await p.waitForFunction(()=>(window.__chatcraft?.services.resolve('transport').server?.roomList.rooms.length??0)>0,{timeout:30000});
  return p;
}
async function market(p){
  await p.evaluate(()=>document.querySelector('[data-cc-id="sidebar.settings"]').click()); await sleep(800);
  await p.evaluate(()=>document.querySelector('[data-cc-id="settings.tab:market"]').click()); await sleep(2800);
}
function shot(color,text){
  return execFileSync('/Users/tongtianhao/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python/bin/python3',['-c',
    `from PIL import Image, ImageDraw\nimport io,base64\nim=Image.new('RGB',(720,440),(247,249,252))\nd=ImageDraw.Draw(im)\nd.rectangle([0,0,720,64],fill=${color})\nd.rectangle([32,96,688,150],fill=(255,255,255),outline=(214,220,230))\nd.rectangle([32,170,688,224],fill=(255,255,255),outline=(214,220,230))\nd.rectangle([32,244,420,298],fill=${color})\nb=io.BytesIO()\nim.save(b,'PNG')\nprint('data:image/png;base64,'+base64.b64encode(b.getvalue()).decode())`],{encoding:'utf8'}).trim();
}
const A=await dev(newUser()), B=await dev(newUser());
// A 上传两个社区插件
const demos=[
  {id:'com.demo.todo', name:'待办清单', version:'1.4.2', cat:'tool', tags:['工具','效率'], desc:'在侧边栏加一个待办清单 tab，支持添加、勾选完成与本地保存。数据随账号同步，换设备也在。', color:'(92,124,250)'},
  {id:'com.demo.summary', name:'会话摘要', version:'0.9.0', cat:'ai', tags:['AI','摘要'], desc:'把当前会话的最近消息整理成要点摘要。需要你自己配置模型接口，插件本身不联网。', color:'(139,92,246)'}
];
for (const d of demos) {
  await A.evaluate(async ({d, img})=>{
    const k=window.__chatcraft;
    const cfg=k.services.resolve('transport').server.connection.apiConfig;
    const token=(cfg.renewBearerToken?await cfg.renewBearerToken(false):null)??cfg.bearerToken??'';
    await fetch('/market/upload',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},
      body:JSON.stringify({manifest:{id:d.id,name:d.name,version:d.version,description:d.desc,permissions:['ui.modules','storage'],tags:d.tags},
        category:d.cat, workerCode:"chatcraft.modules.register({id:'"+d.id+".tab',slot:'sidebar.tab',title:'"+d.name+"'});",
        uiCode:'', readme:'安装后侧边栏出现新 tab。\n\n已知限制：数据只存本机与账号快照。', screenshots:[img]})});
  }, {d, img: shot(d.color, d.name)});
  await sleep(1500);
}
// 双方评分与评论
for (const [p, stars, text] of [[A,5,'用了两周，勾选完成的手感很顺，同步也没丢过。'],[B,4,'功能刚好够用，希望能加个到期提醒。']]) {
  for (const d of demos.slice(0,1)) {
    await p.evaluate(async ({pid, stars, text})=>{
      const k=window.__chatcraft;
      const cfg=k.services.resolve('transport').server.connection.apiConfig;
      const token=(cfg.renewBearerToken?await cfg.renewBearerToken(false):null)??cfg.bearerToken??'';
      const h={'Content-Type':'application/json',Authorization:`Bearer ${token}`};
      await fetch('/market/rate',{method:'POST',headers:h,body:JSON.stringify({pluginId:pid,stars})});
      await fetch('/market/comment',{method:'POST',headers:h,body:JSON.stringify({pluginId:pid,text})});
      await fetch('/market/install-report',{method:'POST',headers:h,body:JSON.stringify({pluginId:pid})});
    }, {pid:d.id, stars, text});
    await sleep(1500);
  }
}
await market(A);
await A.evaluate(()=>document.querySelector('[data-cc-id="market.refresh"]').click()); await sleep(2800);
await A.screenshot({path:`${SHOTS}/market-list.png`}); console.log(' market-list');
// 只看社区
await A.evaluate(()=>document.querySelector('[data-cc-id="market.source:community"]').click()); await sleep(1500);
await A.screenshot({path:`${SHOTS}/market-community.png`}); console.log(' market-community');
// AI 分类
await A.evaluate(()=>document.querySelector('[data-cc-id="market.source:community"]').click()); await sleep(800);
await A.evaluate(()=>document.querySelector('[data-cc-id="market.category:ai"]').click()); await sleep(1500);
await A.screenshot({path:`${SHOTS}/market-category.png`}); console.log(' market-category');
await A.evaluate(()=>{
  [...document.querySelectorAll('.chip')].find(c=>c.textContent.includes('全部分类'))?.click();
}); await sleep(1200);
// 详情
await A.evaluate(()=>document.querySelector('[data-cc-id="market.detail:com.demo.todo"]')?.click()); await sleep(3200);
await A.screenshot({path:`${SHOTS}/market-detail.png`}); console.log(' market-detail');
await A.evaluate(()=>{
  const el=document.querySelector('.market-detail');
  el.scrollTop = el.scrollHeight * 0.45;
}); await sleep(1200);
await A.screenshot({path:`${SHOTS}/market-reviews.png`}); console.log(' market-reviews');
await A.evaluate(()=>{ [...document.querySelectorAll('.market-detail button')].find(x=>x.textContent.trim()==='关闭')?.click(); }); await sleep(1000);
// 上传表单
await A.evaluate(()=>document.querySelector('[data-cc-id="market.upload-open"]').click()); await sleep(1800);
await A.screenshot({path:`${SHOTS}/market-upload.png`}); console.log(' market-upload');
// 清理演示插件
await A.evaluate(()=>{ [...document.querySelectorAll('.upload-form button')].find(x=>x.textContent.trim()==='关闭')?.click(); }); await sleep(1000);
for (const d of demos) {
  await A.evaluate(async (pid)=>{
    const k=window.__chatcraft;
    const cfg=k.services.resolve('transport').server.connection.apiConfig;
    const token=(cfg.renewBearerToken?await cfg.renewBearerToken(false):null)??cfg.bearerToken??'';
    await fetch('/market/withdraw',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify({pluginId:pid})});
  }, d.id);
  await sleep(1200);
}
await b.close();
console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`,{encoding:'utf8'}).trim());
