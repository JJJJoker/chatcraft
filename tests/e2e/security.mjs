import { execFileSync } from 'node:child_process';
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HELPERS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'helpers');

const URL = process.env.CC_URL ?? 'https://yuntan.tth-test.top/chatcraft/app/';
const PASSWORD = 'ChatCraft!2026#dev';
const failures=[]; const check=(n,ok,d='')=>{console.log(`${ok?'PASS':'FAIL'}  ${n}${d?` — ${d}`:''}`); if(!ok)failures.push(n);};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const newUser=()=>execFileSync(`${HELPERS}/new-tester.sh`,{encoding:'utf8'}).trim();
const b = await puppeteer.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true,args:['--no-sandbox']});

async function device(user){
  const ctx=await b.createBrowserContext(); const p=await ctx.newPage();
  await p.goto(URL,{waitUntil:'domcontentloaded'});
  await p.waitForSelector('form.login');
  const i=await p.$$('form.login input'); await i[1].type(user); await i[2].type(PASSWORD);
  await p.click('form.login button[type=submit]');
  await p.waitForSelector('[data-cc-id="sidebar.settings"]',{timeout:45000});
  await p.waitForFunction(()=>(window.__chatcraft?.services.resolve('transport').server?.roomList.rooms.length??0)>0,{timeout:30000});
  return p;
}

const attacker = newUser(), owner = newUser();
console.log(`\n== 攻击者 ${attacker} / 群主 ${owner}`);
const atk = await device(attacker), own = await device(owner);

// 群主建一个隐秘群
const secret = await own.evaluate(async ()=>{
  const k=window.__chatcraft, s=k.services.resolve('transport').server;
  const r = await k.call('rooms.create',[s,{name:'安全测试隐秘群'+Date.now().toString().slice(-4), visibility:'secret'}]);
  return r.id;
});
await sleep(3000);

console.log('\n== 代理拒绝非成员改权限');
const nonMember = await atk.evaluate(async (rid)=>{
  const k=window.__chatcraft, s=k.services.resolve('transport').server;
  const cfg = s.connection.apiConfig;
  const token = (cfg.renewBearerToken ? await cfg.renewBearerToken(false) : null) ?? cfg.bearerToken ?? '';
  const r = await fetch('/chatcraft-api/room-permission', {
    method:'POST',
    headers:{'Content-Type':'application/json', Authorization:`Bearer ${token}`},
    body: JSON.stringify({roomId: rid, permission:'room.list', decision:'PERMISSION_DECISION_ALLOW'})
  });
  return {status:r.status, body:(await r.text()).slice(0,120)};
}, secret);
check('非成员被拒（403）', nonMember.status === 403, JSON.stringify(nonMember));

console.log('\n== 代理拒绝非白名单权限');
const badPerm = await atk.evaluate(async ()=>{
  const k=window.__chatcraft, s=k.services.resolve('transport').server;
  const cfg = s.connection.apiConfig;
  const token = (cfg.renewBearerToken ? await cfg.renewBearerToken(false) : null) ?? cfg.bearerToken ?? '';
  const r = await fetch('/chatcraft-api/room-permission', {
    method:'POST',
    headers:{'Content-Type':'application/json', Authorization:`Bearer ${token}`},
    body: JSON.stringify({roomId:'RVJRKi35BMosHiP', permission:'server.manage', decision:'PERMISSION_DECISION_ALLOW'})
  });
  return {status:r.status};
});
check('server.manage 被拒（400）', badPerm.status === 400, JSON.stringify(badPerm));

console.log('\n== 直连 Chatto 改组权限仍被拒');
const direct = await atk.evaluate(async ()=>{
  const k=window.__chatcraft, s=k.services.resolve('transport').server;
  const cfg = s.connection.apiConfig;
  const token = (cfg.renewBearerToken ? await cfg.renewBearerToken(false) : null) ?? cfg.bearerToken ?? '';
  const r = await fetch('/api/connect/chatto.admin.v1.AdminPermissionService/SetRolePermission', {
    method:'POST',
    headers:{'Content-Type':'application/json', Authorization:`Bearer ${token}`},
    body: JSON.stringify({roleName:'everyone', permission:'room.list', decision:'PERMISSION_DECISION_DENY', scope:{kind:'PERMISSION_SCOPE_KIND_GROUP', id:'GC5UCxOl1p9whuq'}})
  });
  return {status:r.status, body:(await r.text()).slice(0,100)};
});
check('组级权限改动被拒', direct.status >= 400, JSON.stringify(direct));

console.log('\n== 全服群目录未被破坏');
const catalog = await atk.evaluate(async ()=>{
  const k=window.__chatcraft, s=k.services.resolve('transport').server;
  const all = await k.services.resolve('rooms').directory(s);
  return all.map(r=>r.name).filter(Boolean);
});
check('general 仍在目录里', catalog.includes('general'), JSON.stringify(catalog));
check('announcements 仍在', catalog.includes('announcements'), JSON.stringify(catalog));

console.log('\n== 无凭据调用被拒');
const noAuth = await atk.evaluate(async ()=>{
  const r = await fetch('/chatcraft-api/room-permission', {
    method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({roomId:'RVJRKi35BMosHiP', permission:'room.list', decision:'PERMISSION_DECISION_DENY'})
  });
  return r.status;
});
check('缺凭据返回 401', noAuth === 401, String(noAuth));

await b.close();
try { console.log(execFileSync(`${HELPERS}/cleanup-testers.sh`,{encoding:'utf8'}).trim()); } catch {}
try { execFileSync(`${HELPERS}/cleanup-rooms.sh`,{encoding:'utf8'}); } catch {}
console.log(failures.length?`\nRESULT: FAILED (${failures.length})`:'\nRESULT: OK');
process.exitCode=failures.length?1:0;
