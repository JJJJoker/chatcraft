import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';

import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');
const SHOTS='/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/docs/screenshots';
const b=await puppeteer.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--no-sandbox']});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const u=execFileSync(`${HELPERS}/new-tester.sh`,{encoding:'utf8'}).trim();
const p=await b.newPage();
await p.setViewport({width:1440,height:900,deviceScaleFactor:2});
await p.goto('https://yuntan.tth-test.top/chatcraft/app/',{waitUntil:'domcontentloaded'});
await p.waitForSelector('form.login');
const i=await p.$$('form.login input'); await i[1].type(u); await i[2].type('ChatCraft!2026#dev');
await p.click('form.login button[type=submit]');
await p.waitForSelector('[data-cc-id="sidebar.settings"]',{timeout:45000});
await p.waitForFunction(()=>(window.__chatcraft?.services.resolve('transport').server?.roomList.rooms.length??0)>0,{timeout:30000});
await p.evaluate(()=>document.querySelector('[data-cc-id="sidebar.settings"]').click()); await sleep(900);
await p.evaluate(()=>document.querySelector('[data-cc-id="settings.tab:profile"]').click()); await sleep(1600);
// 滚到修改密码区
await p.evaluate(()=>{
  const h=[...document.querySelectorAll('h3')].find(x=>x.textContent.includes('修改密码'));
  h?.scrollIntoView({block:'start'});
});
await sleep(1000);
await p.screenshot({path:`${SHOTS}/password-form.png`}); console.log(' password-form');
// 填好并勾选显示密码，展示校验通过态
await p.evaluate(()=>{
  for (const [id,v] of [['profile.password-current','ChatCraft!2026#dev'],['profile.password-next','MyNewPass!2026'],['profile.password-confirm','MyNewPass!2026']]) {
    const el=document.querySelector(`[data-cc-id="${id}"]`);
    el.value=v; el.dispatchEvent(new Event('input',{bubbles:true}));
  }
});
await sleep(700);
await p.screenshot({path:`${SHOTS}/password-filled.png`}); console.log(' password-filled');
// 提交后展示 toast
await p.evaluate(()=>document.querySelector('[data-cc-id="profile.password-submit"]').click());
await p.waitForFunction(()=>document.querySelector('[data-cc-id="app.toast"]')?.textContent.includes('密码已修改'),{timeout:25000}).catch(()=>{});
await sleep(1200);
await p.screenshot({path:`${SHOTS}/password-done.png`}); console.log(' password-done');
await b.close();
console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`,{encoding:'utf8'}).trim());
