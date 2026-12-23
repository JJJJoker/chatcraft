import fs from 'node:fs';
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
async function device(u){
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
const u=newUser(); const p=await device(u);
const ROOM='产品讨论组 '+Date.now().toString().slice(-3);
// 建群对话框
await p.evaluate(()=>document.querySelector('[data-cc-id="sidebar.new-group"]')?.click()); await sleep(1400);
await p.evaluate((name)=>{
  const i=document.querySelector('[data-cc-id="new-group.name"]');
  i.value=name; i.dispatchEvent(new Event('input',{bubbles:true}));
}, ROOM);
await sleep(400);
await p.evaluate(()=>document.querySelector('[data-cc-id="new-group.visibility:private"]')?.click());
await sleep(700);
await p.screenshot({path:`${SHOTS}/visibility-create.png`}); console.log(' visibility-create');
await p.evaluate(()=>document.querySelector('[data-cc-id="new-group.create"]')?.click());
await sleep(5000);
const err = await p.evaluate(()=>document.querySelector('.dialog .error')?.textContent ?? null);
if (err) { console.log('建群失败:', err); }
await p.evaluate(()=>document.querySelector('.dialog-backdrop')?.click());
await sleep(800);
await p.evaluate((name)=>{
  const k=window.__chatcraft, s=k.services.resolve('transport').server;
  const r=s.roomList.rooms.find(x=>x.name===name);
  if(r) k.call('rooms.open',[r.id]);
}, ROOM);
await sleep(1800);
// 群管理面板
await p.evaluate(()=>{ window.__chatcraft.ui.roomSide=true; }); await sleep(2500);
await p.evaluate(()=>{
  const el=[...document.querySelectorAll('h3')].find(h=>h.textContent.includes('谁可以找到'));
  el?.scrollIntoView({block:'center'});
});
await sleep(1200);
await p.screenshot({path:`${SHOTS}/visibility-panel.png`}); console.log(' visibility-panel');
// 发现群
await p.evaluate(()=>{ window.__chatcraft.ui.roomSide=false; }); await sleep(600);
await p.evaluate(()=>document.querySelector('[data-cc-id="sidebar.discover"]')?.click()); await sleep(2800);
await p.screenshot({path:`${SHOTS}/visibility-discover.png`}); console.log(' visibility-discover');
await b.close();
console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`,{encoding:'utf8'}).trim());
try{ execFileSync(`${HELPERS}/cleanup-rooms.sh`,{encoding:'utf8'}); }catch{}
