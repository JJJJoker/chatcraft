/**
 * ChatCraft 注册代理：让同一邮箱可以注册多个账号。
 *
 * 背景：Chatto 的注册是「邮箱优先」，且服务端硬编码了邮箱唯一约束
 * （IsEmailClaimed / CreateVerifiedUser），没有开关可关。邮箱被占用时
 * 它返回同样的成功文案但不发信，用户只能干等。
 *
 * 做法：ChatCraft 自己接管注册入口，用 Chatto 的 operator API 建号。
 * operator 建号不绑邮箱，因此同一邮箱可以对应任意多个账号；账号之间靠
 * 用户名区分，登录用「用户名 + 密码」。邮箱只作为可选的联系信息记录。
 *
 * 安全边界：
 * - operator socket 是本机 root 级接口，只在本进程内使用，绝不暴露给客户端。
 * - 对外只开放这一个「建号」动作，参数严格校验（用户名格式、密码长度）。
 * - 限速：按 IP 与全局双重计数，防止被刷。
 * - 不接受任何管理操作（删号、改角色、加邮箱等一律不代理）。
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = path.join(HERE, '..', '.server');
const CHATTO_BIN = path.join(SERVER_DIR, 'chatto');
const CHATTO_CONFIG = path.join(SERVER_DIR, 'chatto.toml');

/** 默认加入的房间（新用户进来就有地方说话）。 */
const DEFAULT_ROOMS = (process.env.CHATCRAFT_DEFAULT_ROOMS ?? 'RVJRKi35BMosHiP')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);

const LOGIN_RE = /^[A-Za-z0-9._-]{2,32}$/;
const MAX_PER_IP_HOUR = 12;
const MAX_GLOBAL_HOUR = 60;

const attempts = new Map();

function rateLimited(ip) {
  const now = Date.now();
  const hourAgo = now - 3600_000;
  for (const [key, list] of attempts) {
    const fresh = list.filter((at) => at > hourAgo);
    if (fresh.length === 0) attempts.delete(key);
    else attempts.set(key, fresh);
  }
  const globalCount = [...attempts.values()].reduce((sum, list) => sum + list.length, 0);
  if (globalCount >= MAX_GLOBAL_HOUR) return '本站注册过于频繁，请稍后再试';
  const mine = attempts.get(ip) ?? [];
  if (mine.length >= MAX_PER_IP_HOUR) return '该网络注册次数过多，请一小时后再试';
  return null;
}

function record(ip) {
  const list = attempts.get(ip) ?? [];
  list.push(Date.now());
  attempts.set(ip, list);
}

/** 调 operator CLI。只传固定子命令与校验过的参数，不拼接 shell。 */
function operator(args, stdinText) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      CHATTO_BIN,
      ['operator', ...args, '-c', CHATTO_CONFIG, '--json'],
      { cwd: SERVER_DIR, timeout: 30000, maxBuffer: 1 << 20 },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(stderr?.trim() || error.message));
          return;
        }
        try {
          resolve(JSON.parse(stdout));
        } catch {
          resolve({ raw: stdout });
        }
      }
    );
    if (stdinText !== undefined) {
      child.stdin?.end(stdinText);
    }
  });
}

async function readJson(req, limit = 8192) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('请求体过大');
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/**
 * 处理 /chatcraft-api/register。返回 true 表示已响应。
 *
 * 请求：{ login, password, email? }
 * 响应：{ ok: true, login } —— 不返回任何凭据，客户端随后走正常密码登录。
 */
export async function handleRegister(req, res, pathname, clientIp) {
  if (pathname !== '/chatcraft-api/register') return false;

  const send = (status, body) => {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    res.end(JSON.stringify(body));
  };

  if (req.method !== 'POST') {
    send(405, { error: '只接受 POST' });
    return true;
  }

  if (!fs.existsSync(CHATTO_BIN)) {
    send(503, { error: '注册服务暂不可用' });
    return true;
  }

  const ip = clientIp || 'unknown';
  const limited = rateLimited(ip);
  if (limited) {
    send(429, { error: limited });
    return true;
  }

  let body;
  try {
    body = await readJson(req);
  } catch {
    send(400, { error: '请求格式不正确' });
    return true;
  }

  const login = String(body.login ?? '').trim();
  const password = String(body.password ?? '');
  const displayName = String(body.displayName ?? '').trim() || login;
  const email = String(body.email ?? '').trim();

  if (!LOGIN_RE.test(login) || login.includes('..')) {
    send(400, { error: '用户名需 2-32 位，只能用字母、数字、点、下划线或连字符' });
    return true;
  }
  if (password.length < 8 || password.length > 128) {
    send(400, { error: '密码需 8-128 位' });
    return true;
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    send(400, { error: '邮箱格式不正确' });
    return true;
  }

  try {
    const created = await operator(
      ['user', 'create', '--login', login, '--display-name', displayName, '--password-stdin'],
      password
    );
    const userId = created?.member?.user?.id;
    if (!userId) throw new Error('建号失败');

    // 加入默认房间；失败不影响账号本身。
    for (const roomId of DEFAULT_ROOMS) {
      try {
        await operator(['room', 'member', 'add', '--room-id', roomId, '--user-id', userId]);
      } catch {
        /* 房间不存在或无权限时忽略 */
      }
    }

    record(ip);
    // 邮箱只作为联系信息回显，不写入 Chatto 的验证邮箱表（那里有唯一约束）。
    send(200, { ok: true, login, email: email || null });
  } catch (error) {
    const message = String(error?.message ?? error);
    if (/already|exists|taken|duplicate/i.test(message)) {
      send(409, { error: '这个用户名已被占用，换一个试试' });
      return true;
    }
    if (/blocked|not available/i.test(message)) {
      send(400, { error: '这个用户名不可用' });
      return true;
    }
    console.error('[register] failed:', message);
    send(500, { error: '注册失败，请稍后再试' });
  }
  return true;
}
