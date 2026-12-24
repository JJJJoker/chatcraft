/**
 * ChatCraft 本机网关：把前端与 Chatto 服务合成一个入口，供反向隧道暴露。
 *
 *   /chatcraft/...            → dist 静态文件（SPA 回退到 index.html）
 *   /api/、/auth/、/oauth/、
 *   /.well-known/、/assets/       → 本机 Chatto（127.0.0.1:4000），含 WebSocket
 *
 * 为什么要这一层：@chatto/client 用绝对路径（/api/connect、/auth/login、/api/realtime），
 * 服务器地址不能带子路径。所以公网只暴露 /chatcraft 这一个前缀，
 * API 走同源根路径由本层转发；Chatto 本身不直接对外。
 *
 * 用法：node gateway.mjs [port]     默认 13700
 */

import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleMarket, buildIndex, packageById } from '../market/server.mjs';
import { handleCommunity } from '../market/community.mjs';
import { handleRegister } from './register.mjs';
import { handleRoomPermission } from './room-permission.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(HERE, '..', 'app', 'dist');
const SITE = path.join(HERE, '..', 'site');
const PORT = Number(process.argv[2] ?? process.env.PORT ?? 13700);
const CHATTO_HOST = process.env.CHATTO_HOST ?? '127.0.0.1';
const CHATTO_PORT = Number(process.env.CHATTO_PORT ?? 4000);
const PREFIX = '/chatcraft';
/** 应用挂在子路径；/chatcraft/ 本身是官网。 */
const APP_PREFIX = `${PREFIX}/app`;

/** 需要转给 Chatto 的根路径前缀（客户端硬编码的绝对路径）。 */
const API_PREFIXES = ['/api/', '/auth/', '/oauth/', '/.well-known/', '/assets/'];

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json'
};

function isApi(pathname) {
  return API_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

/**
 * 静态文件服务。
 * @param root 目录根
 * @param relative 去掉挂载前缀后的路径
 * @param spaFallback 找不到时是否回退到 index.html（应用需要，官网不需要）
 */
function serveFile(res, root, relative, spaFallback) {
  if (relative === '/' || relative === '') relative = '/index.html';
  const decoded = decodeURIComponent(relative.split('?')[0]);
  let file = path.join(root, decoded);
  if (!file.startsWith(root)) {
    res.writeHead(403).end('forbidden');
    return;
  }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    if (!spaFallback) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('not found');
      return;
    }
    file = path.join(root, 'index.html');
  }
  const ext = path.extname(file);
  const headers = { 'Content-Type': TYPES[ext] ?? 'application/octet-stream' };
  // 带 hash 的构建资源可长缓存；官网图片与入口不缓存太久。
  headers['Cache-Control'] = /\/assets\/index-/.test(decoded)
    ? 'public, max-age=31536000, immutable'
    : 'no-cache';
  res.writeHead(200, headers);
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;

  // ChatCraft 自己的注册入口：绕开 Chatto 的邮箱唯一约束，同一邮箱可建多个账号。
  // 经 nginx 与隧道过来时 remoteAddress 都是本机，必须用 XFF 里的真实客户端 IP，
  // 否则所有用户会共享同一个限速桶。
  const forwarded = req.headers['x-forwarded-for']?.toString() ?? '';
  const realIp = req.headers['x-real-ip']?.toString() ?? '';
  const clientIp =
    (forwarded.split(',')[0] ?? '').trim() || realIp.trim() || req.socket.remoteAddress || 'unknown';
  if (await handleRegister(req, res, pathname, clientIp)) return;

  // 群权限代理：服务端校验成员身份后，代为设置房间级权限。
  if (await handleRoomPermission(req, res, pathname)) return;

  // 客户端运行时配置：目前只有 LiveKit 的 WebSocket 地址。
  // 前端不硬编码媒体服务地址，换部署只改环境变量。
  if (pathname === '/chatcraft-api/config') {
    const livekitUrl = process.env.CHATCRAFT_LIVEKIT_PUBLIC_URL ?? '';
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    res.end(JSON.stringify({ livekitUrl, callsEnabled: Boolean(livekitUrl) }));
    return;
  }

  // 插件市场：社区端点（上传/评分/评论/统计）优先，其余落回官方只读服务。
  if (await handleCommunity(req, res, pathname, { buildIndex, packageById })) return;
  if (handleMarket(req, res, pathname)) return;

  if (pathname === '/') {
    res.writeHead(302, { Location: `${PREFIX}/` }).end();
    return;
  }
  if (pathname === PREFIX) {
    res.writeHead(301, { Location: `${PREFIX}/` }).end();
    return;
  }
  // 应用入口不带斜杠时补上，否则相对资源会算错
  if (pathname === APP_PREFIX) {
    res.writeHead(301, { Location: `${APP_PREFIX}/` }).end();
    return;
  }

  if (isApi(pathname)) {
    const upstream = http.request(
      {
        host: CHATTO_HOST,
        port: CHATTO_PORT,
        method: req.method,
        path: req.url,
        headers: { ...req.headers, host: `${CHATTO_HOST}:${CHATTO_PORT}` }
      },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
        upstreamRes.pipe(res);
      }
    );
    upstream.on('error', (error) => {
      console.error('[gateway] upstream error', error.message);
      if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Chatto 服务不可用');
    });
    req.pipe(upstream);
    return;
  }

  // 应用：/chatcraft/app/* → app/dist（SPA 回退）
  if (pathname.startsWith(`${APP_PREFIX}/`)) {
    serveFile(res, DIST, pathname.slice(APP_PREFIX.length), true);
    return;
  }

  // 官网：/chatcraft/* → site/（不回退，缺文件就 404）
  if (pathname.startsWith(`${PREFIX}/`)) {
    const relative = pathname.slice(PREFIX.length);
    // 应用迁到 /chatcraft/app/ 之前，这些资源直接挂在 /chatcraft/ 下。
    // 旧链接与已安装的 PWA 可能还在请求它们，重定向到新位置。
    const LEGACY = ['/assets/index-', '/sw.js', '/manifest.webmanifest', '/icons/'];
    if (LEGACY.some((prefix) => relative.startsWith(prefix))) {
      res.writeHead(301, { Location: `${APP_PREFIX}${relative}` }).end();
      return;
    }
    serveFile(res, SITE, relative, false);
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('not found');
});

// WebSocket（/api/realtime）：裸 TCP 转发，保留 Upgrade 握手。
server.on('upgrade', (req, socket, head) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (!isApi(pathname)) {
    socket.destroy();
    return;
  }
  const upstream = net.connect(CHATTO_PORT, CHATTO_HOST, () => {
    const lines = [`${req.method} ${req.url} HTTP/1.1`];
    for (let index = 0; index < req.rawHeaders.length; index += 2) {
      const name = req.rawHeaders[index];
      const value = name.toLowerCase() === 'host' ? `${CHATTO_HOST}:${CHATTO_PORT}` : req.rawHeaders[index + 1];
      lines.push(`${name}: ${value}`);
    }
    upstream.write(`${lines.join('\r\n')}\r\n\r\n`);
    if (head?.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  const close = () => {
    upstream.destroy();
    socket.destroy();
  };
  upstream.on('error', close);
  socket.on('error', close);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[gateway] http://127.0.0.1:${PORT}${PREFIX}/  →  Chatto ${CHATTO_HOST}:${CHATTO_PORT}`);
});
