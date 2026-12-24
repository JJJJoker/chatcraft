/**
 * 跑全部端到端回归。
 *
 * 用法：
 *   node tests/run-all.mjs                    本地（默认 http://127.0.0.1:5173）
 *   CC_URL=https://…/chatcraft/app/ node tests/run-all.mjs
 *   node tests/run-all.mjs security-p0 e2ee    只跑指定几套
 *
 * 前置条件：
 *   - Chatto 在 127.0.0.1:4000，网关在 13700（见 deploy/README.md）
 *   - 测试账号 alice / bob 存在，密码见 helpers/new-tester.sh
 *   - Chrome 装在标准位置（可用 CHROME_PATH 覆盖）
 *
 * 每套脚本自己建临时账号、结束时清理，互不干扰。
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const E2E = path.join(HERE, 'e2e');

/** 按依赖顺序排：基础 → 功能 → 安全 → 加密。 */
const SUITES = [
  'run',
  'basics',
  'register',
  'profile',
  'modules',
  'plugins',
  'plugin-list',
  'plugin-settings',
  'market',
  'market-community',
  'market-upload-ui',
  'market-open-upload',
  'sync',
  'contacts-sync',
  'updates',
  'sentinel',
  'poll',
  'calls',
  'client',
  'site',
  'system-rooms',
  'rooms-visibility',
  'visibility',
  'security',
  'security-p0',
  'password',
  'e2ee',
  'e2ee-devices',
  'e2ee-adapt'
];

const picked = process.argv.slice(2);
const suites = picked.length > 0 ? picked : SUITES;

fs.mkdirSync(path.join(HERE, 'out'), { recursive: true });

function run(name) {
  return new Promise((resolve) => {
    const file = path.join(E2E, `${name}.mjs`);
    if (!fs.existsSync(file)) {
      console.log(`${name.padEnd(24)} SKIP (文件不存在)`);
      resolve({ name, ok: false, skipped: true });
      return;
    }
    const child = spawn(process.execPath, [file], {
      cwd: HERE,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let out = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { out += chunk; });
    child.on('close', (code) => {
      const verdict = /^RESULT: (OK|FAILED.*)$/m.exec(out)?.[1] ?? (code === 0 ? 'OK' : `exit ${code}`);
      const ok = verdict === 'OK';
      console.log(`${name.padEnd(24)} ${ok ? 'OK' : verdict}`);
      if (!ok) {
        const fails = out.split('\n').filter((line) => line.startsWith('FAIL'));
        for (const line of fails.slice(0, 6)) console.log(`  ${line}`);
        fs.writeFileSync(path.join(HERE, 'out', `${name}.log`), out, 'utf8');
        console.log(`  完整输出：tests/out/${name}.log`);
      }
      resolve({ name, ok, skipped: false });
    });
  });
}

console.log(`目标：${process.env.CC_URL ?? 'http://127.0.0.1:5173（默认）'}`);
console.log(`共 ${suites.length} 套\n`);

const results = [];
for (const name of suites) {
  results.push(await run(name));
}

const failed = results.filter((r) => !r.ok && !r.skipped);
const skipped = results.filter((r) => r.skipped);
console.log(`\n通过 ${results.length - failed.length - skipped.length} / ${results.length - skipped.length}`);
if (skipped.length) console.log(`跳过 ${skipped.length}`);
if (failed.length) {
  console.log(`失败：${failed.map((r) => r.name).join(', ')}`);
  process.exitCode = 1;
} else {
  console.log('全部通过');
}
