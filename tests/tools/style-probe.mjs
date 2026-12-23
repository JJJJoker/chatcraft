import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';

import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');
const ID = process.env.CC_PLUGIN ?? 'top.chatcraft.aurora';
const URL = process.env.CC_URL ?? 'http://127.0.0.1:5173';
const u = execFileSync(`${HELPERS}/new-tester.sh`,{encoding:'utf8'}).trim();
const browser = await puppeteer.launch({ executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless:true, args:['--no-sandbox'] });
const ctx = await browser.createBrowserContext(); const page = await ctx.newPage();
await page.setViewport({width:1400,height:950});
page.on('pageerror', e=>console.log('[pageerror]', e.message.slice(0,160)));
page.on('console', m=>{ if(m.type()==='error') console.log('[err]', m.text().slice(0,160)); });
await page.goto(URL,{waitUntil:'domcontentloaded'});
await page.waitForSelector('form.login');
const i = await page.$$('form.login input'); await i[1].type(u); await i[2].type('ChatCraft!2026#dev');
await page.click('form.login button[type=submit]');
await page.waitForSelector('[data-cc-id="sidebar.settings"]',{timeout:45000});
await page.click('[data-cc-id="sidebar.settings"]');
await new Promise(r=>setTimeout(r,500));
await page.click('[data-cc-id="settings.tab:market"]');
await new Promise(r=>setTimeout(r,2000));
await page.click(`[data-cc-id="market.install:${ID}"]`);
await new Promise(r=>setTimeout(r,3500));
const state = await page.evaluate((id) => {
  const k = window.__chatcraft;
  return {
    running: k.pluginHost.isRunning(id),
    tabs: k.modules.resolve('sidebar.tab').map(m=>m.id),
    accent: getComputedStyle(document.documentElement).getPropertyValue('--cc-accent').trim(),
    bg: getComputedStyle(document.documentElement).getPropertyValue('--cc-bg').trim(),
    styleTags: [...document.querySelectorAll('style[data-module-style]')].map(s=>s.dataset.moduleStyle),
    cssLen: [...document.querySelectorAll('style[data-module-style]')].reduce((n,s)=>n+s.textContent.length,0),
    audit: k.events.log.filter(e=>e.type==='plugin.audit').slice(-6).map(e=>({m:e.payload.method,ok:e.payload.allowed}))
  };
}, ID);
console.log(JSON.stringify(state, null, 1));
// 打开会话看效果
await page.evaluate(()=>{const k=window.__chatcraft,s=k.services.resolve('transport').server;const r=s.roomList.rooms.find(x=>x.name==='general');k.call('rooms.open',[r.id]);});
await new Promise(r=>setTimeout(r,1500));
await page.screenshot({path:`/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/style-${ID.split('.').pop()}.png`});
// 关闭后还原
await page.evaluate((id)=>window.__chatcraft.pluginHost.disable(id), ID);
await new Promise(r=>setTimeout(r,1500));
console.log('after disable:', JSON.stringify(await page.evaluate(()=>({
  accent: getComputedStyle(document.documentElement).getPropertyValue('--cc-accent').trim(),
  styleTags: document.querySelectorAll('style[data-module-style]').length
}))));
await browser.close();
console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`,{encoding:'utf8'}).trim());
