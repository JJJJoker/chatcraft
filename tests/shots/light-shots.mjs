import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless:true, args:['--no-sandbox'] });
const p = await b.newPage();
await p.setViewport({width:1440,height:900,deviceScaleFactor:2});
await p.goto('https://yuntan.tth-test.top/chatcraft/',{waitUntil:'networkidle2'});
await new Promise(r=>setTimeout(r,1500));
console.log('site bg:', await p.evaluate(()=>getComputedStyle(document.body).backgroundColor));
await p.screenshot({path:'/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/light-site-hero.png'});
for (const id of ['architecture','showcase']) {
  await p.evaluate(s=>document.getElementById(s).scrollIntoView({block:'start'}), id);
  await new Promise(r=>setTimeout(r,1800));
  await p.screenshot({path:`/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/light-site-${id}.png`});
}
// 应用登录页
await p.goto('https://yuntan.tth-test.top/chatcraft/app/',{waitUntil:'networkidle2'});
await p.waitForSelector('form.login',{timeout:30000});
await new Promise(r=>setTimeout(r,1200));
console.log('app bg:', await p.evaluate(()=>getComputedStyle(document.body).backgroundColor));
await p.screenshot({path:'/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/tests/out/light-app-login.png'});
await b.close();
