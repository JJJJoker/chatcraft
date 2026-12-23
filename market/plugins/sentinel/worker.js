// 关键词哨兵 · 逻辑侧
//
// 工具型插件示例：订阅消息事件，按规则匹配，命中后记日志 + 弹通知 + 可选自动回复。
// 全部逻辑在 Worker 里跑（没有 DOM、没有网络），界面只负责配置与展示。
//
// 规则字段：
//   id        规则标识
//   pattern   关键词或正则源码
//   mode      'contains' | 'word' | 'regex'
//   caseSensitive  是否区分大小写
//   rooms     限定房间 id 数组；空表示全部
//   skipMine  忽略自己发的消息（默认 true，避免自动回复自触发）
//   notify    命中时弹桌面通知
//   reply     命中后自动回复的文本；空表示不回复
//   enabled   是否启用

const PANEL = 'top.chatcraft.sentinel.panel';
const RULES_KEY = 'rules';
const HITS_KEY = 'hits';
const STATS_KEY = 'stats';
const CONFIG_KEY = 'config';
const APPLY_EVENT = 'top.chatcraft.sentinel.apply';
const HIT_EVENT = 'top.chatcraft.sentinel.hit';
const ENCRYPTED_EVENT = 'top.chatcraft.sentinel.encrypted';

const MAX_HITS = 200;
/** 自动回复的最小间隔，防止两条互相触发刷屏。 */
const REPLY_COOLDOWN_MS = 8000;

const DEFAULT_CONFIG = { master: true, notify: true, keepHits: true };

let rules = [];
let config = { ...DEFAULT_CONFIG };
/** roomId → 上次自动回复时间，用于冷却。 */
const lastReply = new Map();

/** 把一条规则编译成匹配函数；非法正则返回 null。 */
function compile(rule) {
  if (!rule || !rule.pattern) return null;
  const flags = rule.caseSensitive ? '' : 'i';
  if (rule.mode === 'regex') {
    try {
      const re = new RegExp(rule.pattern, flags);
      return (text) => re.test(text);
    } catch {
      return null;
    }
  }
  if (rule.mode === 'word') {
    // 词边界对中文无效，所以中文退化为包含匹配。
    const escaped = rule.pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const hasAsciiWord = /^[\x00-\x7F]+$/.test(rule.pattern);
    const re = hasAsciiWord ? new RegExp(`\\b${escaped}\\b`, flags) : new RegExp(escaped, flags);
    return (text) => re.test(text);
  }
  const needle = rule.caseSensitive ? rule.pattern : rule.pattern.toLowerCase();
  return (text) => (rule.caseSensitive ? text : text.toLowerCase()).includes(needle);
}

let compiled = [];

function rebuild() {
  compiled = rules
    .filter((rule) => rule.enabled !== false)
    .map((rule) => ({ rule, test: compile(rule) }))
    .filter((entry) => entry.test);
}

async function loadAll() {
  rules = await chatcraft.storage.get(RULES_KEY, []);
  config = await chatcraft.storage.get(CONFIG_KEY, DEFAULT_CONFIG);
  rebuild();
}

/** 记录命中并广播给面板。 */
async function record(entry, payload) {
  const hit = {
    at: Date.now(),
    ruleId: entry.rule.id,
    ruleName: entry.rule.name || entry.rule.pattern,
    pattern: entry.rule.pattern,
    roomId: payload.roomId,
    eventId: payload.eventId ?? null,
    authorId: payload.authorId ?? null,
    body: String(payload.body ?? '').slice(0, 300),
    replied: false
  };

  if (config.keepHits !== false) {
    const hits = await chatcraft.storage.get(HITS_KEY, []);
    hits.unshift(hit);
    await chatcraft.storage.set(HITS_KEY, hits.slice(0, MAX_HITS));
  }

  const stats = await chatcraft.storage.get(STATS_KEY, { total: 0, byRule: {} });
  stats.total = (stats.total ?? 0) + 1;
  stats.byRule = stats.byRule ?? {};
  stats.byRule[entry.rule.id] = (stats.byRule[entry.rule.id] ?? 0) + 1;
  stats.lastAt = hit.at;
  await chatcraft.storage.set(STATS_KEY, stats);

  // 通知面板刷新（ui 侧订阅这个事件）。
  await chatcraft.events.emit(HIT_EVENT, { hit, stats });

  if (config.notify !== false && entry.rule.notify !== false) {
    // 桌面通知走内核能力，插件不直接碰 Notification API。
    try {
      await chatcraft.call('notifications.notify', [
        `关键词命中：${hit.ruleName}`,
        hit.body.slice(0, 120),
        payload.roomId
      ]);
    } catch {
      /* 未授权或不支持时静默 */
    }
  }

  // 自动回复：有冷却，且默认跳过自己的消息。
  const reply = String(entry.rule.reply ?? '').trim();
  if (reply) {
    const now = Date.now();
    const previous = lastReply.get(payload.roomId) ?? 0;
    if (now - previous >= REPLY_COOLDOWN_MS) {
      lastReply.set(payload.roomId, now);
      try {
        await chatcraft.call('messages.send', [payload.roomId, reply]);
        hit.replied = true;
        // 回复成功后把标记写回已存的那条记录（上面先存是为了不丢命中）。
        if (config.keepHits !== false) {
          const stored = await chatcraft.storage.get(HITS_KEY, []);
          const index = stored.findIndex((item) => item.at === hit.at && item.ruleId === hit.ruleId);
          if (index >= 0) {
            stored[index] = { ...stored[index], replied: true };
            await chatcraft.storage.set(HITS_KEY, stored);
          }
        }
      } catch {
        /* 未授权 messages.send 时忽略 */
      }
    }
  }
}

chatcraft.modules.register({
  id: PANEL,
  // 设置面板归到「设置 → 插件 → 本插件详情」里，不占侧边栏一级 tab。
  slot: 'plugin.settings',
  title: '哨兵',
  order: 50,
  height: 640
});

// 面板改配置后发这个事件，逻辑侧重载。
chatcraft.events.on(APPLY_EVENT, async () => {
  await loadAll();
});

/**
 * 加密会话里的正文是密文，关键词匹配天然失效。
 *
 * 这里不静默跳过——那样用户会以为规则坏了。做法是：
 * 1. 认出加密信封就跳过匹配（拿密文去匹配只会产生假命中）
 * 2. 每个会话只提示一次，写进命中日志并弹通知，说明原因
 */
const E2EE_MESSAGE_TYPE = 'top.chatcraft.e2ee.message';
const notifiedRooms = new Set();

function isEncrypted(body) {
  return body.includes(E2EE_MESSAGE_TYPE);
}

async function noteEncrypted(roomId) {
  if (notifiedRooms.has(roomId)) return;
  notifiedRooms.add(roomId);
  const text = '这个会话开了端到端加密，哨兵读不到正文，关键词规则在此不生效。';
  try {
    await chatcraft.storage.set('encrypted-note', {
      roomId,
      at: Date.now(),
      text
    });
  } catch {
    /* 存储失败不影响提示 */
  }
  if (config.notify !== false) {
    try {
      await chatcraft.call('notifications.notify', [
        '哨兵在加密会话里不生效',
        text,
        roomId
      ]);
    } catch {
      /* 没有 notify 授权就只记日志 */
    }
  }
  // 广播给面板，让它显示横幅。
  await chatcraft.events.emit(ENCRYPTED_EVENT, { roomId, text });
}

// 核心：订阅消息。
chatcraft.events.on('message.received', async (payload) => {
  if (config.master === false) return;
  const body = String(payload.body ?? '');
  if (!body) return;
  // 加密正文不参与匹配：拿密文去匹配毫无意义，还会产生假命中。
  if (isEncrypted(body)) {
    await noteEncrypted(payload.roomId);
    return;
  }
  for (const entry of compiled) {
    const rule = entry.rule;
    if (rule.skipMine !== false && payload.isMine) continue;
    if (Array.isArray(rule.rooms) && rule.rooms.length > 0 && !rule.rooms.includes(payload.roomId)) continue;
    if (!entry.test(body)) continue;
    await record(entry, payload);
  }
});

(async () => {
  try {
    await loadAll();
    // 首次安装给两条示例规则，让用户立刻看到效果。
    if (rules.length === 0) {
      rules = [
        {
          id: 'r-mention',
          name: '有人叫我',
          pattern: '@全体|@all|紧急',
          mode: 'regex',
          caseSensitive: false,
          rooms: [],
          skipMine: true,
          notify: true,
          reply: '',
          enabled: true
        },
        {
          id: 'r-deploy',
          name: '发布相关',
          pattern: '上线|发布|deploy|release',
          mode: 'regex',
          caseSensitive: false,
          rooms: [],
          skipMine: true,
          notify: true,
          reply: '',
          enabled: true
        }
      ];
      await chatcraft.storage.set(RULES_KEY, rules);
      rebuild();
    }
  } catch (error) {
    console.error('[sentinel] 初始化失败', error);
  }
})();
