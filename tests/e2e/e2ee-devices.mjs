import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');


const URL = process.env.CC_URL ?? 'https://yuntan.tth-test.top/chatcraft/app/';
const LOGIN_PW = 'ChatCraft!2026#dev';
const E2EE_PW = 'CrossDevice!Phrase2026';
const failures = [];
const check = (n, ok, d='') => { console.log(`${ok?'PASS':'FAIL'}  ${n}${d?` — ${d}`:''}`); if(!ok) failures.push(n); };
const sleep = ms => new Promise(r=>setTimeout(r,ms));
const newUser = () => execFileSync(`${HELPERS}/new-tester.sh`,{encoding:'utf8'}).trim();

const browser = await puppeteer.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--no-sandbox','--window-size=1400,950']});

async function login(user) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({width:1400,height:950});
  await page.goto(URL,{waitUntil:'domcontentloaded'});
  await page.waitForSelector('form.login');
  const i = await page.$$('form.login input');
  await i[1].type(user); await i[2].type(LOGIN_PW);
  await page.click('form.login button[type=submit]');
  await page.waitForSelector('[data-cc-id="sidebar.settings"]',{timeout:45000});
  await page.waitForFunction(()=>(window.__chatcraft?.services.resolve('transport').server?.roomList.rooms.length??0)>0,{timeout:30000});
  return {page, ctx};
}
async function createIdentity(page) {
  await page.evaluate(()=>document.querySelector('[data-cc-id="sidebar.settings"]').click()); await sleep(800);
  await page.evaluate(()=>document.querySelector('[data-cc-id="settings.tab:e2ee"]').click()); await sleep(1200);
  await page.evaluate(pw=>{ for(const id of ['e2ee.create-password','e2ee.create-confirm']){const e=document.querySelector(`[data-cc-id="${id}"]`); if(e){e.value=pw;e.dispatchEvent(new Event('input',{bubbles:true}));}} }, E2EE_PW);
  await sleep(500);
  await page.evaluate(()=>document.querySelector('[data-cc-id="e2ee.create"]').click());
  await page.waitForFunction(()=>window.__chatcraft.e2ee.state==='unlocked',{timeout:40000});
  await sleep(1500);
  await page.evaluate(()=>document.querySelector('[data-cc-id="settings.close"]').click()); await sleep(700);
}
async function enableRoom(page, rid) {
  return page.evaluate(async r=>{
    const k=window.__chatcraft,s=k.services.resolve('transport').server;
    k.e2ee.enableRoom(r);
    const o=k.e2ee.offerPayload();
    const body='🔐 已开启端到端加密\n\n```chatcraft\n'+JSON.stringify({v:1,type:'top.chatcraft.e2ee.offer',payload:o})+'\n```';
    try{ await k.call('messages.send',[s,r,body]); return true; }catch(e){ return String(e.message??e); }
  }, rid);
}
async function unlockOn(page) {
  await page.evaluate(()=>document.querySelector('[data-cc-id="sidebar.settings"]').click()); await sleep(900);
  await page.evaluate(()=>document.querySelector('[data-cc-id="settings.tab:e2ee"]').click()); await sleep(1500);
  await page.evaluate(pw=>{ const e=document.querySelector('[data-cc-id="e2ee.unlock-password"]'); if(e){e.value=pw;e.dispatchEvent(new Event('input',{bubbles:true}));} }, E2EE_PW);
  await sleep(500);
  await page.evaluate(()=>document.querySelector('[data-cc-id="e2ee.unlock"]')?.click());
  await page.waitForFunction(()=>window.__chatcraft.e2ee.state==='unlocked',{timeout:40000}).catch(()=>{});
  await sleep(1500);
  await page.evaluate(()=>document.querySelector('[data-cc-id="settings.close"]').click()); await sleep(800);
}

const userA = newUser(), userB = newUser();
console.log(`\n== A ${userA}（两台设备）/ B ${userB}`);
const A1 = await login(userA), B = await login(userB);
const idB = await B.page.evaluate(()=>window.__chatcraft.services.resolve('transport').server.viewerId);
const dm = await A1.page.evaluate(async peer=>{
  const k=window.__chatcraft,s=k.services.resolve('transport').server;
  const r=await k.call('rooms.startDM',[s,[peer]]); return r?.id;
}, idB);
await sleep(2000);

console.log('\n== 设备1 启用加密并发消息');
await createIdentity(A1.page);
await createIdentity(B.page);
await B.page.evaluate(rid=>window.__chatcraft.call('rooms.open',[rid]),dm); await sleep(2500);
await enableRoom(B.page, dm); await sleep(3500);
await A1.page.evaluate(rid=>window.__chatcraft.call('rooms.open',[rid]),dm); await sleep(3500);
await enableRoom(A1.page, dm); await sleep(3500);
const SECRET = '换设备后也要能读到这条历史 🔑';
await A1.page.evaluate(async ({rid,text})=>{
  const k=window.__chatcraft,s=k.services.resolve('transport').server;
  await k.call('messages.send',[s,rid,text]);
}, {rid:dm, text:SECRET});
await sleep(4000);
const fp1 = await A1.page.evaluate(()=>window.__chatcraft.e2ee.myFingerprint);
check('设备1 已解锁并有指纹', Boolean(fp1), fp1.slice(0,20));

console.log('\n== 等同步快照写入云端');
await sleep(6000);

console.log('\n== 设备2 登录同一账号（全新浏览器上下文）');
const A2 = await login(userA);
await sleep(6000);
const state2 = await A2.page.evaluate(()=>window.__chatcraft.e2ee.state);
check('设备2 自动拿到身份并处于锁定态', state2 === 'locked', state2);
const fp2 = await A2.page.evaluate(()=>window.__chatcraft.e2ee.myFingerprint);
check('设备2 指纹与设备1 相同', fp2 === fp1, `${fp2.slice(0,20)} vs ${fp1.slice(0,20)}`);

console.log('\n== 设备2 未解锁时读不到明文');
await A2.page.evaluate(rid=>window.__chatcraft.call('rooms.open',[rid]),dm); await sleep(3500);
const beforeUnlock = await A2.page.evaluate(()=>({
  plain: [...document.querySelectorAll('.e2ee-plain')].length,
  blocked: [...document.querySelectorAll('.e2ee-blocked')].map(e=>e.textContent)
}));
check('未解锁不显示明文', beforeUnlock.plain === 0, JSON.stringify(beforeUnlock));

console.log('\n== 设备2 输口令解锁后读到历史');
await unlockOn(A2.page);
await A2.page.evaluate(rid=>window.__chatcraft.call('rooms.open',[rid]),dm); await sleep(4000);
const afterUnlock = await A2.page.evaluate(()=>[...document.querySelectorAll('.e2ee-plain')].map(e=>e.textContent));
check('解锁后读到加密历史', afterUnlock.some(t=>t.includes('换设备后也要能读到这条历史')), JSON.stringify(afterUnlock));
await A2.page.screenshot({path:'/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/e2ee-device2.png'});

console.log('\n== 设备2 也能发加密消息，设备1 能读');
await enableRoom(A2.page, dm); await sleep(2500);
const REPLY = '这是设备2 发的加密回复 📱';
await A2.page.evaluate(async ({rid,text})=>{
  const k=window.__chatcraft,s=k.services.resolve('transport').server;
  await k.call('messages.send',[s,rid,text]);
}, {rid:dm, text:REPLY});
await sleep(4500);
const a1View = await A1.page.evaluate(()=>[...document.querySelectorAll('.e2ee-plain')].map(e=>e.textContent));
check('设备1 读到设备2 的加密消息', a1View.some(t=>t.includes('这是设备2 发的加密回复')), JSON.stringify(a1View));
const bView = await B.page.evaluate(()=>[...document.querySelectorAll('.e2ee-plain')].map(e=>e.textContent));
check('对端 B 也读到', bView.some(t=>t.includes('这是设备2 发的加密回复')), JSON.stringify(bView));

await browser.close();
try { console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`,{encoding:'utf8'}).trim()); } catch {}
console.log(failures.length?`\nRESULT: FAILED (${failures.length})`:'\nRESULT: OK');
process.exitCode = failures.length?1:0;
