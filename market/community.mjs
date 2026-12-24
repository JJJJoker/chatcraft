/**
 * 社区插件市场：用户上传、评分、评论、安装统计。
 *
 * 与官方市场的关系：
 * - 官方插件仍从 market/plugins/ 目录读，标记 official=true，不可被用户覆盖
 * - 用户上传的存到数据目录（JSON 文件 + 截图），标记 official=false
 * - 两者合并进同一个索引，前端按来源分级展示
 *
 * 端点（gateway 挂在 /market/ 下）：
 *   GET  /market/index.json                 合并索引（官方 + 社区）
 *   GET  /market/plugins/<id>.ccplugin      取包
 *   GET  /market/detail/<id>                详情：评分分布、评论、截图
 *   POST /market/upload                     上传插件（需登录）
 *   POST /market/rate                       打分（1~5，一人一次可改）
 *   POST /market/comment                    评论（需登录）
 *   POST /market/install-report             安装计数（需登录，去重）
 *
 * 安全约束：
 * - 写操作都要 Bearer token，并向 Chatto 核实身份
 * - 插件 id 必须是反向域名格式，且不能占用官方 id
 * - 代码体积上限、截图数量与大小上限
 * - 评论与说明做长度限制；不执行任何用户代码（只存储与分发）
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** 数据目录放在仓库外，避免误提交用户内容。 */
const DATA_DIR =
  process.env.CHATCRAFT_MARKET_DATA ??
  path.join(process.env.HOME ?? '/tmp', 'Servers', 'chatcraft', 'market-data');
const DB_FILE = path.join(DATA_DIR, 'community.json');
const SHOTS_DIR = path.join(DATA_DIR, 'shots');

const CHATTO_HOST = process.env.CHATTO_HOST ?? '127.0.0.1';
const CHATTO_PORT = Number(process.env.CHATTO_PORT ?? 4000);

/** 标签分类：前端按这些分组筛选。 */
export const CATEGORIES = [
  { id: 'ui', label: '界面' },
  { id: 'tool', label: '工具' },
  { id: 'ai', label: 'AI 功能' },
  { id: 'protocol', label: '协议扩展' },
  { id: 'integration', label: '集成' },
  { id: 'other', label: '其他' }
];

const ID_RE = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){2,}$/;
const VERSION_RE = /^\d+\.\d+\.\d+(-[A-Za-z0-9.-]+)?$/;
const MAX_CODE_BYTES = 256 * 1024;
const MAX_SHOTS = 4;
const MAX_SHOT_BYTES = 900 * 1024;
const MAX_COMMENTS_PER_PLUGIN = 200;

function ensureDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
}

function emptyDb() {
  return { plugins: {}, ratings: {}, comments: {}, installs: {} };
}

function readDb() {
  try {
    if (!fs.existsSync(DB_FILE)) return emptyDb();
    const parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    return { ...emptyDb(), ...parsed };
  } catch {
    return emptyDb();
  }
}

let writeQueue = Promise.resolve();
function writeDb(db) {
  // 串行写，避免并发请求互相覆盖。
  writeQueue = writeQueue.then(() => {
    ensureDirs();
    const tmp = `${DB_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
    fs.renameSync(tmp, DB_FILE);
  });
  return writeQueue;
}

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

/** 向 Chatto 核实 token，返回 { userId, login, displayName }。 */
async function identify(token) {
  if (!token) return null;
  try {
    const response = await fetch(
      `http://${CHATTO_HOST}:${CHATTO_PORT}/api/connect/chatto.api.v1.ViewerService/GetViewer`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: '{}',
        signal: AbortSignal.timeout(12000)
      }
    );
    if (!response.ok) return null;
    const data = await response.json();
    // GetViewer 的身份在 user.profile 里（不是 user 顶层）。
    const profile = data?.user?.profile ?? data?.viewer?.user?.profile ?? null;
    if (!profile?.id) return null;
    return {
      userId: profile.id,
      login: profile.login ?? '',
      displayName: profile.displayName ?? profile.login ?? ''
    };
  } catch {
    return null;
  }
}

async function readJson(req, limit = 4 * 1024 * 1024) {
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

/** 评分汇总。 */
function ratingSummary(db, pluginId) {
  const rows = Object.values(db.ratings[pluginId] ?? {});
  const count = rows.length;
  const sum = rows.reduce((total, row) => total + row.stars, 0);
  const distribution = [0, 0, 0, 0, 0];
  for (const row of rows) distribution[row.stars - 1] += 1;
  return {
    average: count ? Math.round((sum / count) * 10) / 10 : 0,
    count,
    distribution
  };
}

function installCount(db, pluginId) {
  return Object.keys(db.installs[pluginId] ?? {}).length;
}

/** 社区插件转成索引条目。 */
function communityEntry(record, db) {
  const manifest = record.manifest;
  return {
    id: manifest.id,
    name: manifest.name,
    version: manifest.version,
    description: manifest.description ?? '',
    author: record.publisherName || manifest.author || 'unknown',
    publisherId: record.publisherId,
    permissions: manifest.permissions ?? [],
    tags: manifest.tags ?? [],
    category: record.category ?? 'other',
    official: false,
    verified: false,
    sha256: record.sha256,
    size: Buffer.byteLength((record.workerCode ?? '') + (record.uiCode ?? ''), 'utf8'),
    download: `/market/plugins/${encodeURIComponent(manifest.id)}.ccplugin`,
    screenshots: (record.shots ?? []).map((name) => `/market/shots/${name}`),
    readme: record.readme ?? '',
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    rating: ratingSummary(db, manifest.id),
    installs: installCount(db, manifest.id),
    commentCount: (db.comments[manifest.id] ?? []).length
  };
}

/** 官方条目补充统计字段（评分与安装数同样适用）。 */
export function decorateOfficial(entry, db) {
  return {
    ...entry,
    category: entry.category ?? guessCategory(entry.tags),
    verified: true,
    screenshots: entry.screenshots ?? [],
    readme: entry.readme ?? '',
    rating: ratingSummary(db, entry.id),
    installs: installCount(db, entry.id),
    commentCount: (db.comments[entry.id] ?? []).length
  };
}

/** 官方插件没显式声明 category 时按标签猜一个。 */
function guessCategory(tags = []) {
  const joined = tags.join(' ').toLowerCase();
  if (/ai|智能|模型/.test(joined)) return 'ai';
  if (/风格|界面|主题|样式/.test(joined)) return 'ui';
  if (/协议|信封/.test(joined)) return 'protocol';
  if (/集成|桥|同步/.test(joined)) return 'integration';
  if (/工具|投票|哨兵|定制/.test(joined)) return 'tool';
  return 'other';
}

function communityPackage(record) {
  return {
    format: 'ccplugin/1',
    manifest: record.manifest,
    workerCode: record.workerCode ?? '',
    uiCode: record.uiCode ?? '',
    sha256: record.sha256,
    publisher: record.publisherName || record.manifest.author || 'unknown',
    official: false
  };
}

/** 校验上传内容，返回错误文案或 null。 */
function validateUpload(body, officialIds) {
  const manifest = body.manifest;
  if (!manifest || typeof manifest !== 'object') return '缺少 manifest';
  if (typeof manifest.id !== 'string' || !ID_RE.test(manifest.id)) {
    return '插件 id 必须是反向域名格式，例如 com.yourname.plugin';
  }
  if (officialIds.has(manifest.id)) return '这个 id 已被官方插件占用';
  if (manifest.id.startsWith('top.chatcraft.')) return 'top.chatcraft.* 是官方保留命名空间';
  if (typeof manifest.name !== 'string' || manifest.name.trim().length < 2) return '名称至少 2 个字';
  if (manifest.name.length > 40) return '名称最多 40 个字';
  if (typeof manifest.version !== 'string' || !VERSION_RE.test(manifest.version)) {
    return '版本号必须是 x.y.z 格式';
  }
  if (typeof manifest.description !== 'string' || manifest.description.trim().length < 10) {
    return '功能说明至少 10 个字';
  }
  if (manifest.description.length > 600) return '功能说明最多 600 字';
  const worker = String(body.workerCode ?? '');
  const ui = String(body.uiCode ?? '');
  if (!worker && !ui) return '至少要提供 worker.js 或 ui.html 之一';
  if (Buffer.byteLength(worker + ui, 'utf8') > MAX_CODE_BYTES) return '代码总量不能超过 256 KB';
  const shots = Array.isArray(body.screenshots) ? body.screenshots : [];
  if (shots.length === 0) return '至少上传一张截图';
  if (shots.length > MAX_SHOTS) return `最多 ${MAX_SHOTS} 张截图`;
  for (const shot of shots) {
    if (typeof shot !== 'string' || !/^data:image\/(png|jpeg|webp);base64,/.test(shot)) {
      return '截图必须是 PNG / JPEG / WebP 的 data URL';
    }
    const base64 = shot.slice(shot.indexOf(',') + 1);
    if (Buffer.byteLength(base64, 'base64') > MAX_SHOT_BYTES) return '单张截图不能超过 900 KB';
  }
  const category = String(body.category ?? 'other');
  if (!CATEGORIES.some((item) => item.id === category)) return '分类不合法';
  return null;
}

/**
 * 处理社区市场请求。返回 true 表示已响应。
 * officialIndex 由官方市场提供，用于合并与查重。
 */
export async function handleCommunity(req, res, pathname, helpers) {
  if (!pathname.startsWith('/market/')) return false;
  const { buildIndex, packageById } = helpers;

  const send = (status, body, type = 'application/json; charset=utf-8') => {
    res.writeHead(status, {
      'Content-Type': type,
      'Cache-Control': 'no-cache',
      'Access-Control-Allow-Origin': '*'
    });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };

  const auth = String(req.headers.authorization ?? '');
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';

  try {
    // ---- 合并索引 ----
    if (pathname === '/market/index.json') {
      const db = readDb();
      const official = buildIndex();
      const officialEntries = official.plugins.map((entry) => decorateOfficial(entry, db));
      const communityEntries = Object.values(db.plugins).map((record) => communityEntry(record, db));
      send(200, {
        format: 'ccmarket/2',
        generatedAt: new Date().toISOString(),
        categories: CATEGORIES,
        plugins: [...officialEntries, ...communityEntries]
      });
      return true;
    }

    // ---- 截图 ----
    const shotMatch = pathname.match(/^\/market\/shots\/([A-Za-z0-9._-]+)$/);
    if (shotMatch) {
      const file = path.join(SHOTS_DIR, shotMatch[1]);
      if (!file.startsWith(SHOTS_DIR) || !fs.existsSync(file)) {
        send(404, { error: '截图不存在' });
        return true;
      }
      const ext = path.extname(file).slice(1);
      const type = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=86400' });
      fs.createReadStream(file).pipe(res);
      return true;
    }

    // ---- id 可用性预检（上传前就能知道，不用等提交被拒）----
    if (pathname === '/market/check-id') {
      const url = new URL(req.url, 'http://localhost');
      const id = String(url.searchParams.get('id') ?? '').trim();
      if (!ID_RE.test(id)) {
        send(200, { available: false, reason: '格式不对：要用反向域名，例如 com.yourname.plugin' });
        return true;
      }
      if (id.startsWith('top.chatcraft.')) {
        send(200, { available: false, reason: 'top.chatcraft.* 是官方保留命名空间' });
        return true;
      }
      const officialIds = new Set(buildIndex().plugins.map((entry) => entry.id));
      if (officialIds.has(id)) {
        send(200, { available: false, reason: '这个 id 已被官方插件占用' });
        return true;
      }
      const db = readDb();
      const existing = db.plugins[id];
      if (!existing) {
        send(200, { available: true });
        return true;
      }
      // 自己的 id 可以更新，别人的不行。
      const me = token ? await identify(token) : null;
      if (me && existing.publisherId === me.userId) {
        send(200, { available: true, ownedByYou: true, currentVersion: existing.manifest.version });
        return true;
      }
      send(200, {
        available: false,
        reason: '已被其他作者占用，换一个带你自己名字的 id',
        owner: existing.publisherName
      });
      return true;
    }

    // ---- 详情 ----
    const detailMatch = pathname.match(/^\/market\/detail\/(.+)$/);
    if (detailMatch) {
      const id = decodeURIComponent(detailMatch[1]);
      const db = readDb();
      const official = buildIndex().plugins.find((entry) => entry.id === id);
      const record = db.plugins[id];
      if (!official && !record) {
        send(404, { error: '插件不存在' });
        return true;
      }
      const base = official ? decorateOfficial(official, db) : communityEntry(record, db);
      const comments = (db.comments[id] ?? [])
        .slice()
        .sort((a, b) => b.at - a.at)
        .slice(0, MAX_COMMENTS_PER_PLUGIN);
      const myRating = token ? null : null;
      send(200, { ...base, comments, myRating });
      return true;
    }

    // ---- 取包（官方优先，其次社区）----
    const pkgMatch = pathname.match(/^\/market\/plugins\/(.+)\.ccplugin$/);
    if (pkgMatch) {
      const id = decodeURIComponent(pkgMatch[1]);
      const official = packageById(id);
      if (official) {
        send(200, official);
        return true;
      }
      const db = readDb();
      const record = db.plugins[id];
      if (!record) {
        send(404, { error: '插件不存在' });
        return true;
      }
      send(200, communityPackage(record));
      return true;
    }

    // ---- 以下都是写操作 ----
    if (req.method !== 'POST') return false;

    const me = await identify(token);
    if (!me) {
      send(401, { error: '请先登录' });
      return true;
    }

    // ---- 上传 ----
    if (pathname === '/market/upload') {
      let body;
      try {
        body = await readJson(req);
      } catch {
        send(400, { error: '请求体无效或过大' });
        return true;
      }
      const officialIds = new Set(buildIndex().plugins.map((entry) => entry.id));
      const reason = validateUpload(body, officialIds);
      if (reason) {
        send(400, { error: reason });
        return true;
      }
      const db = readDb();
      const id = body.manifest.id;
      const existing = db.plugins[id];
      // 只有原作者能更新自己的插件。
      if (existing && existing.publisherId !== me.userId) {
        // 常见原因：照着文档示例用了 com.example.* 之类的通用 id。
        // 文案要说清怎么办，别让人以为市场不开放。
        send(403, {
          error: `id「${id}」已被其他作者占用。换成带你自己名字的唯一 id，例如 com.yourname.${id.split('.').pop()}。市场对所有登录用户开放，只是同一个 id 只能由原作者更新。`,
          code: 'ID_TAKEN',
          suggestedId: `${id.split('.').slice(0, -1).join('.')}.${me.login}`.replace(/^com\.example\./, `com.${me.login}.`)
        });
        return true;
      }
      ensureDirs();
      const shots = [];
      for (const [index, dataUrl] of body.screenshots.entries()) {
        const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
        const mime = /^data:image\/(\w+);/.exec(dataUrl)?.[1] ?? 'png';
        const ext = mime === 'jpeg' ? 'jpg' : mime;
        const name = `${id.replace(/[^A-Za-z0-9.-]/g, '_')}-${Date.now()}-${index}.${ext}`;
        fs.writeFileSync(path.join(SHOTS_DIR, name), Buffer.from(base64, 'base64'));
        shots.push(name);
      }
      // 更新时删掉旧截图，避免堆积。
      for (const old of existing?.shots ?? []) {
        const file = path.join(SHOTS_DIR, old);
        if (file.startsWith(SHOTS_DIR) && fs.existsSync(file)) fs.unlinkSync(file);
      }
      const manifest = {
        ...body.manifest,
        author: me.displayName || me.login,
        tags: Array.isArray(body.manifest.tags) ? body.manifest.tags.slice(0, 6) : []
      };
      const workerCode = String(body.workerCode ?? '');
      const uiCode = String(body.uiCode ?? '');
      const record = {
        manifest,
        workerCode,
        uiCode,
        sha256: sha256(`${JSON.stringify(manifest)}\n${workerCode}\n${uiCode}`),
        publisherId: me.userId,
        publisherName: me.displayName || me.login,
        category: String(body.category ?? 'other'),
        readme: String(body.readme ?? '').slice(0, 4000),
        shots,
        createdAt: existing?.createdAt ?? Date.now(),
        updatedAt: Date.now()
      };
      db.plugins[id] = record;
      await writeDb(db);
      send(200, { ok: true, id, updated: Boolean(existing) });
      return true;
    }

    // ---- 打分 ----
    if (pathname === '/market/rate') {
      const body = await readJson(req, 4096);
      const id = String(body.pluginId ?? '');
      const stars = Number(body.stars);
      if (!Number.isInteger(stars) || stars < 1 || stars > 5) {
        send(400, { error: '评分必须是 1~5 的整数' });
        return true;
      }
      const db = readDb();
      const known = buildIndex().plugins.some((entry) => entry.id === id) || db.plugins[id];
      if (!known) {
        send(404, { error: '插件不存在' });
        return true;
      }
      db.ratings[id] = db.ratings[id] ?? {};
      db.ratings[id][me.userId] = { stars, at: Date.now() };
      await writeDb(db);
      send(200, { ok: true, rating: ratingSummary(db, id), mine: stars });
      return true;
    }

    // ---- 评论 ----
    if (pathname === '/market/comment') {
      const body = await readJson(req, 16384);
      const id = String(body.pluginId ?? '');
      const text = String(body.text ?? '').trim();
      if (text.length < 2) {
        send(400, { error: '评论至少 2 个字' });
        return true;
      }
      if (text.length > 500) {
        send(400, { error: '评论最多 500 字' });
        return true;
      }
      const db = readDb();
      const known = buildIndex().plugins.some((entry) => entry.id === id) || db.plugins[id];
      if (!known) {
        send(404, { error: '插件不存在' });
        return true;
      }
      const list = db.comments[id] ?? [];
      const comment = {
        id: crypto.randomUUID(),
        userId: me.userId,
        author: me.displayName || me.login,
        text,
        at: Date.now()
      };
      db.comments[id] = [comment, ...list].slice(0, MAX_COMMENTS_PER_PLUGIN);
      await writeDb(db);
      send(200, { ok: true, comment });
      return true;
    }

    // ---- 删除自己的评论 ----
    if (pathname === '/market/comment-delete') {
      const body = await readJson(req, 4096);
      const id = String(body.pluginId ?? '');
      const commentId = String(body.commentId ?? '');
      const db = readDb();
      const list = db.comments[id] ?? [];
      const target = list.find((item) => item.id === commentId);
      if (!target) {
        send(404, { error: '评论不存在' });
        return true;
      }
      if (target.userId !== me.userId) {
        send(403, { error: '只能删自己的评论' });
        return true;
      }
      db.comments[id] = list.filter((item) => item.id !== commentId);
      await writeDb(db);
      send(200, { ok: true });
      return true;
    }

    // ---- 安装计数（同一账号同一插件只算一次）----
    if (pathname === '/market/install-report') {
      const body = await readJson(req, 4096);
      const id = String(body.pluginId ?? '');
      const db = readDb();
      const known = buildIndex().plugins.some((entry) => entry.id === id) || db.plugins[id];
      if (!known) {
        send(404, { error: '插件不存在' });
        return true;
      }
      db.installs[id] = db.installs[id] ?? {};
      const fresh = !db.installs[id][me.userId];
      if (fresh) {
        db.installs[id][me.userId] = Date.now();
        await writeDb(db);
      }
      send(200, { ok: true, installs: installCount(db, id), counted: fresh });
      return true;
    }

    // ---- 下架自己的插件 ----
    if (pathname === '/market/withdraw') {
      const body = await readJson(req, 4096);
      const id = String(body.pluginId ?? '');
      const db = readDb();
      const record = db.plugins[id];
      if (!record) {
        send(404, { error: '插件不存在或不是社区插件' });
        return true;
      }
      if (record.publisherId !== me.userId) {
        send(403, { error: '只能下架自己发布的插件' });
        return true;
      }
      for (const name of record.shots ?? []) {
        const file = path.join(SHOTS_DIR, name);
        if (file.startsWith(SHOTS_DIR) && fs.existsSync(file)) fs.unlinkSync(file);
      }
      delete db.plugins[id];
      await writeDb(db);
      send(200, { ok: true });
      return true;
    }

    return false;
  } catch (error) {
    send(500, { error: String(error?.message ?? error) });
    return true;
  }
}

/** 我的评分（供详情页回显）。 */
export async function myRatingFor(token, pluginId) {
  const me = await identify(token);
  if (!me) return null;
  const db = readDb();
  return db.ratings[pluginId]?.[me.userId]?.stars ?? null;
}
