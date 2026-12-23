import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');

const URL = process.env.CC_URL ?? 'https://yuntan.tth-test.top/chatcraft/app/';
const PASSWORD = 'ChatCraft!2026#dev';
const b = await puppeteer.launch({ executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless:true, args:['--no-sandbox'] });
const failures=[]; const check=(n,ok,d='')=>{console.log(`${ok?'PASS':'FAIL'}  ${n}${d?` — ${d}`:''}`); if(!ok)failures.push(n);};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const newUser=()=>execFileSync(`${HELPERS}/new-tester.sh`,{encoding:'utf8'}).trim();

async function device(user){
  const ctx=await b.createBrowserContext(); const p=await ctx.newPage();
  await p.setViewport({width:1400,height:950});
  await p.goto(URL,{waitUntil:'domcontentloaded'});
  await p.waitForSelector('form.login');
  const i=await p.$$('form.login input'); await i[1].type(user); await i[2].type(PASSWORD);
  await p.click('form.login button[type=submit]');
  await p.waitForSelector('[data-cc-id="sidebar.settings"]',{timeout:45000});
  await p.waitForFunction(()=>(window.__chatcraft?.services.resolve('transport').server?.roomList.rooms.length??0)>0,{timeout:30000});
  return p;
}

const suffix = Date.now().toString().slice(-4);
const owner = newUser(), guest = newUser();
console.log(`\n== 建群者 ${owner} / 旁观者 ${guest}`);
const a = await device(owner), g = await device(guest);

console.log('\n== 建群后自己应是成员');
const created = await a.evaluate(async ()=>{
  const k=window.__chatcraft, s=k.services.resolve('transport').server;
  const r = await k.call('rooms.create',[s,{name:'可见性测试群'+Date.now().toString().slice(-4)}]);
  await new Promise(x=>setTimeout(x,2500));
  const found = s.roomList.rooms.find(x=>x.id===r.id);
  return { id:r.id, member: found?.viewerIsMember };
});
check('建群者是成员', created.member === true, JSON.stringify(created));
const canSpeak = await a.evaluate(async (rid)=>{
  const k=window.__chatcraft, s=k.services.resolve('transport').server;
  k.call('rooms.open',[rid]);
  await new Promise(x=>setTimeout(x,1200));
  try { await k.call('messages.send',[s,rid,'建群后立刻发言']); return true; }
  catch(e){ return String(e.message??e); }
}, created.id);
check('建群后能立刻发言', canSpeak === true, String(canSpeak));

console.log('\n== 旁观者不该看到这个群');
await sleep(2500);
const guestView = await g.evaluate(()=>({
  shown: [...document.querySelectorAll('.room-name')].map(e=>e.textContent.trim()),
  projection: window.__chatcraft.services.resolve('transport').server.roomList.rooms.map(r=>({name:r.name, member:r.viewerIsMember}))
}));
check('列表里没有未加入的群', !guestView.shown.some(n=>n.startsWith('可见性测试群')), JSON.stringify(guestView.shown));
const notMember = guestView.projection.filter(r=>r.member !== true).map(r=>r.name);
check('投影里确实有未加入的群（说明过滤生效）', notMember.length > 0, JSON.stringify(notMember));

console.log('\n== 发现群入口能主动加入');
const hasDiscover = await g.evaluate(()=>Boolean(document.querySelector('[data-cc-id="sidebar.discover"]')));
check('发现群按钮存在', hasDiscover);
await g.click('[data-cc-id="sidebar.discover"]');
await sleep(2500);
const listed = await g.evaluate(()=>[...document.querySelectorAll('.discover-item b')].map(e=>e.textContent.trim()));
check('发现列表含该群', listed.some(n=>n.startsWith('可见性测试群')), JSON.stringify(listed));
await g.evaluate(()=>{
  const item=[...document.querySelectorAll('.discover-item')].find(el=>/可见性测试群/.test(el.innerText));
  item?.querySelector('button')?.click();
});
await sleep(3000);
const afterJoin = await g.evaluate(()=>[...document.querySelectorAll('.room-name')].map(e=>e.textContent.trim()));
check('加入后出现在会话列表', afterJoin.some(n=>n.startsWith('可见性测试群')), JSON.stringify(afterJoin));

console.log('\n== 普通用户能建群');
const guestCreate = await g.evaluate(async ()=>{
  const k=window.__chatcraft, s=k.services.resolve('transport').server;
  try { const r=await k.call('rooms.create',[s,{name:'旁观者建的群'+Date.now().toString().slice(-4)}]); return {ok:true,id:r?.id}; }
  catch(e){ return {ok:false,err:String(e.message??e)}; }
});
check('普通用户建群成功', guestCreate.ok === true, JSON.stringify(guestCreate));

await b.close();
try { console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`,{encoding:'utf8'}).trim()); } catch {}
try { execFileSync(`${HELPERS}/cleanup-rooms.sh`,{encoding:'utf8'}); } catch {}
console.log(failures.length?`\nRESULT: FAILED (${failures.length})`:'\nRESULT: OK');
process.exitCode=failures.length?1:0;
