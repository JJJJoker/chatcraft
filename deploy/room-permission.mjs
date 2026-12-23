/**
 * 群权限代理：/chatcraft-api/room-permission
 *
 * 为什么需要它：Chatto 的 AdminPermissionService 用 room.manage 鉴权，
 * 而普通用户没有这个权限——所以群主无法自己设置群可见性。
 *
 * 直接给 everyone 授组级 room.manage 是**严重漏洞**：实测任何普通用户
 * 都能改掉整个分组的权限（把 room.list 设成 DENY 就能让全服群消失）。
 *
 * 所以由网关代为执行，并在服务端严格校验：
 *   1. 调用者必须是该房间的**成员**（用其 token 向 Chatto 核实）
 *   2. 只允许 ROOM 作用域，且 roomId 必须与校验过的房间一致
 *   3. 只允许白名单里的权限与决策组合
 *   4. 绝不接受 SERVER / GROUP 作用域
 *
 * 管理员凭据只存在于本进程的环境变量里，不下发给客户端。
 */

const CHATTO_HOST = process.env.CHATTO_HOST ?? '127.0.0.1';
const CHATTO_PORT = Number(process.env.CHATTO_PORT ?? 4000);
const ADMIN_LOGIN = process.env.CHATCRAFT_ADMIN_LOGIN ?? '';
const ADMIN_PASSWORD = process.env.CHATCRAFT_ADMIN_PASSWORD ?? '';

const BASE = `http://${CHATTO_HOST}:${CHATTO_PORT}`;
const ENDPOINT = '/chatcraft-api/room-permission';

/** 允许群主调整的权限，以及每个权限允许的决策。 */
const ALLOWED = {
  'room.list': ['PERMISSION_DECISION_ALLOW', 'PERMISSION_DECISION_DENY', 'PERMISSION_DECISION_NONE'],
  'room.join': ['PERMISSION_DECISION_ALLOW', 'PERMISSION_DECISION_DENY', 'PERMISSION_DECISION_NONE'],
  'room.manage': ['PERMISSION_DECISION_ALLOW', 'PERMISSION_DECISION_NONE'],
  'room.invite': ['PERMISSION_DECISION_ALLOW', 'PERMISSION_DECISION_NONE'],
  'room.remove-member': ['PERMISSION_DECISION_ALLOW', 'PERMISSION_DECISION_NONE']
};

const ROOM_ID_RE = /^[A-Za-z0-9_-]{6,40}$/;

/** 管理员 token 缓存；失效时重新登录。 */
let adminToken = null;
let adminTokenAt = 0;

async function rpc(path, body, token) {
  const response = await fetch(`${BASE}/api/connect/${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000)
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { status: response.status, data };
}

async function getAdminToken() {
  if (!ADMIN_LOGIN || !ADMIN_PASSWORD) throw new Error('服务端未配置管理凭据');
  // 十分钟内的 token 复用，避免每次请求都登录。
  if (adminToken && Date.now() - adminTokenAt < 600_000) return adminToken;
  const login = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login: ADMIN_LOGIN, password: ADMIN_PASSWORD }),
    signal: AbortSignal.timeout(15000)
  });
  if (!login.ok) throw new Error('管理凭据无效');
  const payload = await login.json();
  if (!payload?.token) throw new Error('管理登录未返回 token');
  // 管理员角色平时不生效，要先激活（shield mode）。
  await rpc(
    'chatto.api.v1.ViewerService/ActivatePrivilegedRoles',
    { roleNames: ['admin'] },
    payload.token
  );
  adminToken = payload.token;
  adminTokenAt = Date.now();
  return adminToken;
}

/**
 * 用调用者自己的 token 核实他是该房间成员。
 * 这一步不能省——否则任何人都能改别人群的可见性。
 */
async function assertMember(userToken, roomId) {
  const { status, data } = await rpc(
    'chatto.api.v1.RoomDirectoryService/ListRooms',
    { scope: 'ROOM_DIRECTORY_SCOPE_ALL' },
    userToken
  );
  if (status !== 200) return false;
  const rooms = data?.rooms ?? [];
  return rooms.some(
    (item) => item?.room?.id === roomId && item?.viewerState?.isMember === true
  );
}

async function readJson(req, limit = 4096) {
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
 * 请求：{ roomId, permission, decision }
 * 头：Authorization: Bearer <调用者自己的 token>
 * 响应：{ ok: true } 或 { error }
 */
export async function handleRoomPermission(req, res, pathname) {
  if (pathname !== ENDPOINT) return false;

  const send = (status, body) => {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    res.end(JSON.stringify(body));
  };

  if (req.method !== 'POST' && req.method !== 'GET') {
    send(405, { error: '只接受 GET 或 POST' });
    return true;
  }

  const auth = String(req.headers.authorization ?? '');
  const userToken = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!userToken) {
    send(401, { error: '缺少登录凭据' });
    return true;
  }

  // GET：读该群的可见性级别（同样要求是成员）。
  if (req.method === 'GET') {
    const url = new URL(req.url, 'http://localhost');
    const roomId = String(url.searchParams.get('roomId') ?? '');
    if (!ROOM_ID_RE.test(roomId)) {
      send(400, { error: '群号格式不对' });
      return true;
    }
    try {
      if (!(await assertMember(userToken, roomId))) {
        send(403, { error: '你不在这个群里' });
        return true;
      }
      const token = await getAdminToken();
      const { status, data } = await rpc(
        'chatto.admin.v1.AdminPermissionService/ListRolePermissionDecisions',
        { roleName: 'everyone' },
        token
      );
      if (status !== 200) {
        send(502, { error: '权限服务暂时不可用' });
        return true;
      }
      let listDenied = false;
      let joinDenied = false;
      for (const item of data?.decisions ?? []) {
        const scope = item?.scope;
        if (scope?.kind !== 'PERMISSION_SCOPE_KIND_ROOM' || scope.id !== roomId) continue;
        if (item.permission === 'room.list' && item.effective === 'PERMISSION_DECISION_DENY') listDenied = true;
        if (item.permission === 'room.join' && item.effective === 'PERMISSION_DECISION_DENY') joinDenied = true;
      }
      const visibility = listDenied && joinDenied ? 'secret' : listDenied ? 'private' : 'public';
      send(200, { visibility });
    } catch (error) {
      send(503, { error: error instanceof Error ? error.message : '服务不可用' });
    }
    return true;
  }

  let body;
  try {
    body = await readJson(req);
  } catch {
    send(400, { error: '请求体无效' });
    return true;
  }

  const roomId = String(body.roomId ?? '');
  const permission = String(body.permission ?? '');
  const decision = String(body.decision ?? '');

  if (!ROOM_ID_RE.test(roomId)) {
    send(400, { error: '群号格式不对' });
    return true;
  }
  if (!Object.hasOwn(ALLOWED, permission) || !ALLOWED[permission].includes(decision)) {
    send(400, { error: '不允许调整这个权限' });
    return true;
  }

  try {
    const isMember = await assertMember(userToken, roomId);
    if (!isMember) {
      send(403, { error: '你不在这个群里，不能修改它的设置' });
      return true;
    }

    const token = await getAdminToken();
    const { status, data } = await rpc(
      'chatto.admin.v1.AdminPermissionService/SetRolePermission',
      {
        roleName: 'everyone',
        permission,
        decision,
        // 作用域写死为 ROOM，绝不由客户端指定。
        scope: { kind: 'PERMISSION_SCOPE_KIND_ROOM', id: roomId }
      },
      token
    );
    if (status !== 200) {
      // token 可能过期，清掉缓存让下次重新登录。
      if (status === 401 || status === 403) adminToken = null;
      send(502, { error: data?.message ?? '权限服务暂时不可用' });
      return true;
    }
    send(200, { ok: true });
  } catch (error) {
    send(503, { error: error instanceof Error ? error.message : '服务不可用' });
  }
  return true;
}
