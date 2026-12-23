// 群投票 · 逻辑侧
//
// 协议设计（全部承载于 Chatto 消息体的 CEP 信封）：
//
//   top.chatcraft.poll.create   发起投票。payload 是完整题目定义。
//   top.chatcraft.poll.vote     投一票。payload 只带 pollId + 选项下标。
//   top.chatcraft.poll.close    发起人提前结束。
//
// 统计方式：**读历史消息重放**。没有服务端状态，谁装了插件谁就能自己算出结果，
// 换设备、后进群的人也能看到完整票数。这也是「需要装插件才能参与」的自然结果。
//
// 规则：
// - 一人一票（单选）或多选至多 N 项；重复投票以最后一次为准。
// - 匿名投票只公布票数，不公布谁投了什么（但原始消息里仍有作者，见 README 说明）。
// - 截止时间到点后不再接受新票；发起人可提前结束。
// - 只有发起人能关闭。

const ID = 'top.chatcraft.poll';
const T_CREATE = `${ID}.create`;
const T_VOTE = `${ID}.vote`;
const T_CLOSE = `${ID}.close`;
const REFRESH_EVENT = `${ID}.refresh`;

const PANEL = `${ID}.panel`;
/** 渲染器缓存：pollId → 统计结果，避免每个 iframe 都重算。 */
const cache = new Map();
const CACHE_TTL_MS = 4000;

let me = null;

/** 从消息正文里抽出本插件的信封。 */
function envelopes(body) {
  const out = [];
  const re = /```chatcraft[ \t]*\r?\n([\s\S]*?)\r?\n```/g;
  let match;
  while ((match = re.exec(body)) !== null) {
    try {
      const value = JSON.parse(match[1]);
      if (value && typeof value.type === 'string' && value.type.startsWith(`${ID}.`)) {
        out.push({ type: value.type, payload: value.payload ?? {} });
      }
    } catch {
      /* 坏信封忽略 */
    }
  }
  return out;
}

function isRecord(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}

/** 校验题目定义，返回规范化后的题目或 null。 */
function normalizeCreate(payload, authorId, at, messageId) {
  if (!isRecord(payload)) return null;
  const question = String(payload.question ?? '').trim();
  const rawOptions = Array.isArray(payload.options) ? payload.options : [];
  const options = rawOptions.map((item) => String(item).trim()).filter(Boolean).slice(0, 20);
  if (!question || options.length < 2) return null;
  const maxChoices = Math.max(1, Math.min(Number(payload.maxChoices ?? 1) || 1, options.length));
  const deadline = Number(payload.deadline ?? 0) || 0;
  return {
    pollId: String(payload.pollId ?? messageId),
    question: question.slice(0, 300),
    options,
    multi: maxChoices > 1,
    maxChoices,
    anonymous: Boolean(payload.anonymous),
    deadline,
    creatorId: authorId,
    createdAt: Date.parse(at) || Date.now(),
    messageId
  };
}

/**
 * 重放历史算出某个投票的当前状态。
 * 只信「同一房间里、时间上晚于发起消息」的票。
 */
async function tally(roomId, pollId) {
  const key = `${roomId}:${pollId}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.value;

  let history = [];
  try {
    history = await chatcraft.history(roomId, { pages: 4 });
  } catch {
    return null;
  }

  // 先找发起消息，确定题目与起始时间。
  let poll = null;
  for (const row of history) {
    for (const env of envelopes(row.body)) {
      if (env.type !== T_CREATE) continue;
      const normalized = normalizeCreate(env.payload, row.authorId, row.at, row.id);
      if (normalized && normalized.pollId === pollId) {
        poll = normalized;
        break;
      }
    }
    if (poll) break;
  }
  if (!poll) return null;

  /**
   * 会话中途开启加密后，新消息的正文变成密文信封，这里读不到票。
   * 已发起的投票仍显示历史结果，但要告诉用户「后续投票收不到了」，
   * 否则票数停住会被当成 bug。
   */
  let encryptedAfterStart = false;
  for (const row of history) {
    const at = Date.parse(row.at) || 0;
    if (at <= poll.createdAt) continue;
    if (String(row.body ?? '').includes('top.chatcraft.e2ee.message')) {
      encryptedAfterStart = true;
      break;
    }
  }

  /** userId → 选项下标数组（最后一次投票覆盖之前的） */
  const ballots = new Map();
  let closedAt = 0;
  let closedBy = null;

  for (const row of history) {
    const at = Date.parse(row.at) || 0;
    if (at < poll.createdAt) continue;
    for (const env of envelopes(row.body)) {
      if (!isRecord(env.payload) || String(env.payload.pollId ?? '') !== pollId) continue;
      if (env.type === T_VOTE) {
        if (!row.authorId) continue;
        // 截止后与已关闭后的票不算。
        if (poll.deadline && at > poll.deadline) continue;
        if (closedAt && at > closedAt) continue;
        const raw = Array.isArray(env.payload.choices) ? env.payload.choices : [];
        const choices = [...new Set(raw.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 0 && n < poll.options.length))];
        if (choices.length === 0) {
          ballots.delete(row.authorId); // 空数组视为撤票
          continue;
        }
        ballots.set(row.authorId, choices.slice(0, poll.maxChoices));
      } else if (env.type === T_CLOSE) {
        // 只有发起人能关闭。
        if (row.authorId !== poll.creatorId) continue;
        if (!closedAt || at < closedAt) {
          closedAt = at;
          closedBy = row.authorId;
        }
      }
    }
  }

  const counts = poll.options.map(() => 0);
  /** 每个选项的投票人（匿名时不外露） */
  const voters = poll.options.map(() => []);
  for (const [userId, choices] of ballots) {
    for (const index of choices) {
      counts[index] += 1;
      voters[index].push(userId);
    }
  }

  const now = Date.now();
  const expired = Boolean(poll.deadline && now > poll.deadline);
  const myChoices = me?.userId ? (ballots.get(me.userId) ?? []) : [];

  const value = {
    ...poll,
    counts,
    voters: poll.anonymous ? poll.options.map(() => []) : voters,
    totalVoters: ballots.size,
    totalVotes: counts.reduce((sum, n) => sum + n, 0),
    closed: Boolean(closedAt),
    closedAt,
    closedBy,
    expired,
    ended: Boolean(closedAt) || expired,
    myChoices,
    isCreator: Boolean(me?.userId && me.userId === poll.creatorId),
    canVote: Boolean(me?.userId) && !closedAt && !expired && !encryptedAfterStart,
    encryptedAfterStart
  };
  cache.set(key, { at: now, value });
  return value;
}

/** 让所有已渲染的投票卡片刷新。 */
async function broadcastRefresh(roomId, pollId) {
  cache.delete(`${roomId}:${pollId}`);
  await chatcraft.events.emit(REFRESH_EVENT, { roomId, pollId });
}

// ---------- 渲染器：把三种信封都交给自己的 iframe ----------
chatcraft.renderers.register({
  id: 'card',
  types: [T_CREATE, T_VOTE, T_CLOSE],
  // 票与结束消息是纯数据：参与统计但不在时间线占位，避免刷屏。
  hiddenTypes: [T_VOTE, T_CLOSE],
  priority: 60
});

// ---------- 发起面板 ----------
chatcraft.modules.register({
  id: PANEL,
  // 设置面板归到「设置 → 插件 → 本插件详情」里，不占侧边栏一级 tab。
  slot: 'plugin.settings',
  title: '投票',
  order: 52,
  height: 560
});

// ---------- 事件 ----------

// 收到新票或关闭消息 → 失效缓存并通知界面刷新。
chatcraft.events.on('message.received', async (payload) => {
  const body = String(payload.body ?? '');
  if (!body.includes(ID)) return;
  for (const env of envelopes(body)) {
    const pollId = isRecord(env.payload) ? String(env.payload.pollId ?? '') : '';
    if (!pollId) continue;
    if (env.type === T_CREATE) {
      // 新投票：也存一份便于面板列出
      const normalized = normalizeCreate(env.payload, payload.authorId, new Date().toISOString(), payload.eventId);
      if (normalized) await rememberPoll(normalized, payload.roomId);
    }
    await broadcastRefresh(payload.roomId, pollId);
  }
});

// 界面请求刷新（投票后自己也发一条消息，但保险起见主动失效）。
chatcraft.events.on(REFRESH_EVENT, () => {
  /* 广播由宿主转发到 iframe，这里无需额外处理 */
});

const POLLS_KEY = 'polls';

async function rememberPoll(poll, roomId) {
  const list = await chatcraft.storage.get(POLLS_KEY, []);
  if (list.some((item) => item.pollId === poll.pollId)) return;
  list.unshift({ ...poll, roomId });
  await chatcraft.storage.set(POLLS_KEY, list.slice(0, 60));
}

// ---------- 供界面调用的动作（经命名空间事件解耦） ----------

const ACTION_EVENT = `${ID}.action`;
const RESULT_EVENT = `${ID}.result`;

chatcraft.events.on(ACTION_EVENT, async (payload) => {
  const action = String(payload.action ?? '');
  const requestId = String(payload.requestId ?? '');
  const reply = async (ok, data) => {
    await chatcraft.events.emit(RESULT_EVENT, { requestId, ok, data });
  };
  try {
    if (action === 'tally') {
      const value = await tally(String(payload.roomId), String(payload.pollId));
      await reply(Boolean(value), value);
      return;
    }
    if (action === 'whoami') {
      await reply(true, me);
      return;
    }
    if (action === 'create') {
      const input = payload.input ?? {};
      // 加密会话里不能发起投票：题目与选项会以明文信封发出去，
      // 那等于把用户以为受保护的内容泄露给服务端。直接拒绝并说明原因。
      const roomId = String(input.roomId ?? '');
      if (roomId) {
        try {
          const status = await chatcraft.e2eeStatus(roomId);
          if (status?.enabled) {
            throw new Error(
              '这个会话开了端到端加密，不能在里面发起投票——投票的题目与选项需要被统计，会以明文发送。请在未加密的群里发起。'
            );
          }
        } catch (error) {
          // e2eeStatus 本身失败（老宿主没这个接口）时不阻断，
          // 但上面主动抛的业务错误要原样传出去。
          if (error instanceof Error && error.message.includes('端到端加密')) throw error;
        }
      }
      const pollId = `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      const options = (input.options ?? []).map((s) => String(s).trim()).filter(Boolean);
      const envelope = {
        v: 1,
        type: T_CREATE,
        payload: {
          pollId,
          question: String(input.question ?? '').trim(),
          options,
          maxChoices: Number(input.maxChoices ?? 1) || 1,
          anonymous: Boolean(input.anonymous),
          deadline: Number(input.deadline ?? 0) || 0
        }
      };
      const fallback = `📊 投票：${envelope.payload.question}\n${options.map((o, i) => `${i + 1}. ${o}`).join('\n')}`;
      const body = `${fallback}\n\n\`\`\`chatcraft\n${JSON.stringify(envelope)}\n\`\`\``;
      const sent = await chatcraft.call('messages.send', [String(input.roomId), body]);
      await reply(true, { pollId, messageId: sent?.id ?? null });
      return;
    }
    if (action === 'vote') {
      const envelope = {
        v: 1,
        type: T_VOTE,
        payload: { pollId: String(payload.pollId), choices: payload.choices ?? [] }
      };
      // 纯数据消息：只发信封，不带可见文本，整条消息不在时间线占位。
      const body = `\`\`\`chatcraft\n${JSON.stringify(envelope)}\n\`\`\``;
      await chatcraft.call('messages.send', [String(payload.roomId), body]);
      await broadcastRefresh(String(payload.roomId), String(payload.pollId));
      await reply(true, null);
      return;
    }
    if (action === 'close') {
      const envelope = { v: 1, type: T_CLOSE, payload: { pollId: String(payload.pollId) } };
      const body = `\`\`\`chatcraft\n${JSON.stringify(envelope)}\n\`\`\``;
      await chatcraft.call('messages.send', [String(payload.roomId), body]);
      await broadcastRefresh(String(payload.roomId), String(payload.pollId));
      await reply(true, null);
      return;
    }
    if (action === 'list') {
      const list = await chatcraft.storage.get(POLLS_KEY, []);
      await reply(true, list);
      return;
    }
    await reply(false, `未知动作：${action}`);
  } catch (error) {
    await reply(false, String(error?.message ?? error));
  }
});

(async () => {
  try {
    me = await chatcraft.whoami();
  } catch {
    me = null;
  }
})();
