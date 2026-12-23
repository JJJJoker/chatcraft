import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';

const URL = 'https://yuntan.tth-test.top/chatcraft/app/';
const SHOTS = '/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/docs/screenshots';
const PASSWORD = 'ChatCraft!2026#dev';
const ID = 'top.chatcraft.poll';
fs.mkdirSync(SHOTS, { recursive: true });

const browser = await puppeteer.launch({ executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless:true, args:['--no-sandbox','--window-size=1440,900'] });
const sleep = ms => new Promise(r=>setTimeout(r,ms));
const newUser = () => execFileSync(`${HELPERS}/new-tester.sh`,{encoding:'utf8'}).trim();

async function device(user) {
  const ctx = await browser.createBrowserContext(); const page = await ctx.newPage();
  await page.setViewport({width:1440,height:900,deviceScaleFactor:2});
  await page.goto(URL,{waitUntil:'domcontentloaded'});
  await page.waitForSelector('form.login');
  const i = await page.$$('form.login input'); await i[1].type(user); await i[2].type(PASSWORD);
  await page.click('form.login button[type=submit]');
  await page.waitForSelector('[data-cc-id="sidebar.settings"]',{timeout:45000});
  await page.waitForFunction(()=> (window.__chatcraft?.services.resolve('transport').server?.roomList.rooms.length??0)>0,{timeout:30000});
  return page;
}
async function profile(page, name, color) {
  const file = `/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/poll-${name}.png`;
  execFileSync('/Users/tongtianhao/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/python/bin/python3',['-c',
    `from PIL import Image, ImageDraw\nim=Image.new('RGB',(240,240),${color})\nd=ImageDraw.Draw(im)\nd.ellipse([60,52,180,172],fill=(255,255,255))\nd.ellipse([88,150,152,232],fill=(255,255,255))\nim.save('${file}')`]);
  await page.click('[data-cc-id="sidebar.settings"]'); await sleep(600);
  await page.click('[data-cc-id="settings.tab:profile"]');
  await page.waitForSelector('[data-cc-id="profile.display-name"]',{timeout:15000});
  await page.evaluate(()=>{document.querySelector('[data-cc-id="profile.display-name"]').value='';});
  await page.type('[data-cc-id="profile.display-name"]', name);
  await page.click('[data-cc-id="profile.save"]'); await sleep(2200);
  const input = await page.$('.profile-head input[type=file]');
  await input.uploadFile(file); await sleep(3200);
  await page.evaluate(()=>document.querySelector('[data-cc-id="settings.close"]')?.click()); await sleep(700);
}
const DEMO_ROOM = '团建投票 ' + Date.now().toString().slice(-3);
async function openGeneral(page) {
  await page.evaluate((name)=>{const k=window.__chatcraft,s=k.services.resolve('transport').server;const r=s.roomList.rooms.find(x=>x.name===name)??s.roomList.rooms[0];k.call('rooms.open',[r.id]);}, DEMO_ROOM);
  await page.waitForSelector('[data-cc-id="composer.input"]',{timeout:25000}); await sleep(1200);
}
/** 第一个账号建群并把另两个拉进来。 */
async function makeRoom(owner, others) {
  const roomId = await owner.evaluate(async (name)=>{
    const k=window.__chatcraft,s=k.services.resolve('transport').server;
    const existing = s.roomList.rooms.find(r=>r.name===name);
    if (existing) return existing.id;
    try {
      const room = await k.call('rooms.create',[s,{name}]);
      // Chatto 建房不自动入房，要显式 join 才能发言
      if (room?.id) await k.call('rooms.join',[s,room.id]).catch(()=>{});
      return room?.id ?? null;
    } catch {
      // 同名群已存在但自己不是成员：从目录里找并加入
      const dir = await k.services.resolve('rooms').directory(s);
      const hit = dir.find(r=>r.name===name);
      if (!hit) return null;
      await k.call('rooms.join',[s,hit.id]).catch(()=>{});
      return hit.id;
    }
  }, DEMO_ROOM);
  if (!roomId) throw new Error('无法建立演示群');
  for (const page of others) {
    const uid = await page.evaluate(()=>window.__chatcraft.services.resolve('transport').server.viewerId);
    // 被拉进房间后自己 join 一次，确保 viewerIsMember 为真
    await page.evaluate(async (rid)=>{
      const k=window.__chatcraft,s=k.services.resolve('transport').server;
      await k.call('rooms.join',[s,rid]).catch(()=>{});
    }, roomId);
    await owner.evaluate(async ({roomId, uid})=>{
      const k=window.__chatcraft,s=k.services.resolve('transport').server;
      await k.call('rooms.addMember',[s,roomId,uid]).catch(()=>{});
    }, {roomId, uid});
  }
  // 等房间出现在列表里，且自己确实是成员（投影到达有延迟）
  for (const page of [owner, ...others]) {
    await page.waitForFunction((name)=>{
      const s = window.__chatcraft.services.resolve('transport').server;
      const room = s.roomList.rooms.find(r=>r.name===name);
      return Boolean(room && room.viewerIsMember !== false);
    },{timeout:40000},DEMO_ROOM).catch(()=>{});
  }
  await sleep(2500);
  return roomId;
}
async function install(page) {
  await page.click('[data-cc-id="sidebar.settings"]'); await sleep(600);
  await page.click('[data-cc-id="settings.tab:market"]'); await sleep(2400);
  await page.click(`[data-cc-id="market.install:${ID}"]`); await sleep(3800);
  await page.evaluate(()=>document.querySelector('[data-cc-id="settings.close"]')?.click()); await sleep(700);
}
async function say(page, text) { await page.type('[data-cc-id="composer.input"]', text); await page.keyboard.press('Enter'); await sleep(900); }
async function shot(page, name) { await sleep(1000); await page.screenshot({path:`${SHOTS}/${name}.png`}); console.log(' ', name); }
async function frames(page) {
  const out = [];
  for (const h of await page.$$('.ext iframe')) { const f = await h.contentFrame(); if (f) out.push(f); }
  return out.reverse();
}

const u1 = newUser(), u2 = newUser(), u3 = newUser();
const a = await device(u1), b = await device(u2), c = await device(u3);
await profile(a, '林一', (92,124,250));
await profile(b, '周砚', (232,122,93));
await profile(c, '陈默', (110,180,140));
await makeRoom(a, [b, c]);
await openGeneral(a); await openGeneral(b); await openGeneral(c);
await install(a); await install(b);
await openGeneral(a); await openGeneral(b);

await say(a, '周五团建定一下，我发个投票');
// 发起多选投票
await a.evaluate(async (id)=>{
  const k=window.__chatcraft,s=k.services.resolve('transport').server;
  const r=s.roomList.rooms.find(x=>x.name.startsWith('团建投票'));
  const env={v:1,type:id+'.create',payload:{pollId:'demo'+Date.now().toString(36),question:'周五团建去哪儿？',options:['爬山','剧本杀','桌游','在家躺着'],maxChoices:2,anonymous:false,deadline:Date.now()+2*3600000}};
  const fb='📊 投票：周五团建去哪儿？\n1. 爬山\n2. 剧本杀\n3. 桌游\n4. 在家躺着';
  await k.call('messages.send',[s,r.id,fb+'\n\n```chatcraft\n'+JSON.stringify(env)+'\n```']);
}, ID);
await sleep(4500);
await shot(a, 'poll-created');

// 两人投票
const fb = (await frames(b))[0];
await fb.waitForFunction(()=>document.querySelectorAll('.opt').length===4,{timeout:25000});
await fb.evaluate(()=>{document.querySelectorAll('.opt')[1].click();});
await sleep(600);
await fb.evaluate(()=>{document.querySelectorAll('.opt')[2].click();});
await sleep(600);
await fb.evaluate(()=>{[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='提交')?.click();});
await sleep(4500);
await shot(b, 'poll-voted');
await shot(a, 'poll-tally');

// 未装插件的视角
await shot(c, 'poll-fallback');

// 发起面板
await a.click('[data-cc-id="sidebar.tab:top.chatcraft.poll.panel"]');
await sleep(2600);
const pf = await (await a.$('[data-module="top.chatcraft.poll.panel"] iframe')).contentFrame();
await pf.waitForSelector('textarea',{timeout:20000});
await pf.evaluate(()=>{
  document.querySelector('textarea').value='下季度优先做哪块？';
  const inputs=[...document.querySelectorAll('.opt-row input')];
  inputs[0].value='移动端原生包'; inputs[1].value='端到端加密';
});
await shot(a, 'poll-panel');

await browser.close();
// 归档演示群（走 operator，避免依赖前端能力）
try {
  execFileSync('/bin/bash', ['-c', `
cd /Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/.server
TOKEN=$(curl -s -m 10 -X POST http://localhost:4000/auth/login -H 'Content-Type: application/json' -d '{"login":"alice","password":"ChatCraft!2026#dev"}' | python3 -c "import json,sys;print(json.load(sys.stdin)['token'])")
curl -s -m 10 -o /dev/null -X POST http://localhost:4000/api/connect/chatto.api.v1.ViewerService/ActivatePrivilegedRoles -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{"roleNames":["admin"]}'
./chatto operator room list --json 2>/dev/null | python3 -c "
import json,sys

import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');
keep={'general','announcements'}
print(chr(10).join(r['id'] for r in json.load(sys.stdin).get('rooms',[]) if (r.get('name') or '') not in keep and not r.get('archived')))
" | while read -r rid; do
  [ -z "$rid" ] && continue
  curl -s -m 10 -o /dev/null -X POST http://localhost:4000/api/connect/chatto.api.v1.RoomService/ArchiveRoom -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d "{\"roomId\":\"$rid\"}"
done
`], { encoding: 'utf8' });
  console.log('演示群已归档');
} catch { console.log('归档跳过'); }
console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`,{encoding:'utf8'}).trim());
