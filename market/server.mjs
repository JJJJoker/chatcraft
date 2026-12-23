/**
 * 官方插件市场：索引 + 包下载。
 *
 * 目录结构：
 *   market/plugins/<name>/manifest.json   插件清单（含权限申请）
 *   market/plugins/<name>/worker.js       逻辑（可选）
 *   market/plugins/<name>/ui.html         界面（可选）
 *
 * 端点（由 gateway 挂在 /market/ 下）：
 *   GET /market/index.json               全部插件的元信息 + 校验和
 *   GET /market/plugins/<id>.ccplugin      单个插件包（JSON：manifest + worker + ui + 校验）
 *
 * 完整性：每个包带 sha256；索引里也记同样的值。客户端下载后先核对再安装。
 * 这不是签名（没有私钥体系），但能挡住传输损坏与内容被换掉。
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGINS_DIR = path.join(HERE, 'plugins');

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function readOptional(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
}

/** 读一个插件目录，产出可分发的包。 */
export function loadPackage(dirName) {
  const dir = path.join(PLUGINS_DIR, dirName);
  const manifestFile = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestFile)) return null;
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  const workerCode = readOptional(path.join(dir, 'worker.js'));
  const uiCode = readOptional(path.join(dir, 'ui.html'));
  // 校验和覆盖三段内容，顺序固定，客户端用同样规则重算。
  const digest = sha256(`${JSON.stringify(manifest)}\n${workerCode}\n${uiCode}`);
  return {
    format: 'ccplugin/1',
    manifest,
    workerCode,
    uiCode,
    sha256: digest,
    publisher: manifest.author ?? 'unknown',
    // 官方目录里的包标记为官方发布；第三方来源将来走另外的通道。
    official: true
  };
}

/** 市场索引。 */
export function buildIndex() {
  if (!fs.existsSync(PLUGINS_DIR)) return { format: 'ccmarket/1', plugins: [] };
  const plugins = [];
  for (const name of fs.readdirSync(PLUGINS_DIR).sort()) {
    const dir = path.join(PLUGINS_DIR, name);
    if (!fs.statSync(dir).isDirectory()) continue;
    const pkg = loadPackage(name);
    if (!pkg) continue;
    plugins.push({
      id: pkg.manifest.id,
      name: pkg.manifest.name,
      version: pkg.manifest.version,
      description: pkg.manifest.description ?? '',
      author: pkg.manifest.author ?? 'unknown',
      permissions: pkg.manifest.permissions ?? [],
      tags: pkg.manifest.tags ?? [],
      official: pkg.official,
      sha256: pkg.sha256,
      size: Buffer.byteLength(pkg.workerCode + pkg.uiCode, 'utf8'),
      download: `/market/plugins/${encodeURIComponent(pkg.manifest.id)}.ccplugin`
    });
  }
  return { format: 'ccmarket/1', generatedAt: new Date().toISOString(), plugins };
}

/** 按插件 id 取包。 */
export function packageById(id) {
  if (!fs.existsSync(PLUGINS_DIR)) return null;
  for (const name of fs.readdirSync(PLUGINS_DIR)) {
    const dir = path.join(PLUGINS_DIR, name);
    if (!fs.statSync(dir).isDirectory()) continue;
    const pkg = loadPackage(name);
    if (pkg?.manifest.id === id) return pkg;
  }
  return null;
}

/**
 * 处理 /market/ 请求。返回 true 表示已响应。
 * 只读，不接受写入——上架靠往目录里放文件，不开放网络写接口。
 */
export function handleMarket(req, res, pathname) {
  if (!pathname.startsWith('/market/')) return false;
  const send = (status, body, type = 'application/json; charset=utf-8') => {
    res.writeHead(status, {
      'Content-Type': type,
      'Cache-Control': 'no-cache',
      'Access-Control-Allow-Origin': '*'
    });
    res.end(body);
  };
  try {
    if (pathname === '/market/index.json') {
      send(200, JSON.stringify(buildIndex(), null, 2));
      return true;
    }
    const match = pathname.match(/^\/market\/plugins\/(.+)\.ccplugin$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      const pkg = packageById(id);
      if (!pkg) {
        send(404, JSON.stringify({ error: '插件不存在' }));
        return true;
      }
      send(200, JSON.stringify(pkg));
      return true;
    }
    send(404, JSON.stringify({ error: '未知的市场路径' }));
    return true;
  } catch (error) {
    send(500, JSON.stringify({ error: String(error?.message ?? error) }));
    return true;
  }
}
