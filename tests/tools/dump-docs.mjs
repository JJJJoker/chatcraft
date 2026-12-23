import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.goto('http://127.0.0.1:5173', { waitUntil: 'domcontentloaded' });
// 直接从 dev server 拿模块（vite 会转译 TS）
const doc = await page.evaluate(async () => {
  const mod = await import('/src/ui/settings/docs.ts');
  return mod.PLUGIN_DEV_DOC;
});
const out = ['# ChatCraft 插件开发文档', '', '> 与应用内「设置 → 高级」同源。只讲效果与接口；底层驱动与通信协议不对外暴露。', ''];
for (const section of doc) {
  out.push(`## ${section.title}`, '');
  for (const block of section.blocks) {
    if (block.kind === 'text') out.push(block.text, '');
    else if (block.kind === 'list') { for (const item of block.items) out.push(`- ${item}`); out.push(''); }
    else if (block.kind === 'code') out.push('```js', block.code, '```', '');
    else if (block.kind === 'table') {
      out.push('| ' + block.head.join(' | ') + ' |');
      out.push('|' + block.head.map(() => '---').join('|') + '|');
      for (const row of block.rows) out.push('| ' + row.map(c => c.replace(/\|/g, '\\|')).join(' | ') + ' |');
      out.push('');
    }
  }
}
fs.writeFileSync('/Users/tongtianhao/Desktop/myfile/deepseek/developed/chatcraft/PLUGIN-DEV.md', out.join('\n'));
console.log('sections:', doc.length, 'bytes:', out.join('\n').length);
await browser.close();
