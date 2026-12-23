/**
 * 账号同步：安装记录与设置跨设备跟随账号。
 *
 * Chatto 没有通用 KV 接口，所以用「与自己的私聊」当账号私有存储：
 * 每条同步快照是一条 CEP 消息（type `chatcraft.sync.snapshot`），
 * 登录后读最近一条、本地改动后写新的一条。自聊只有自己能看，天然按账号隔离。
 *
 * 合并规则：整份快照带 revision（单调递增）与 deviceId。
 * - 拉取：远端 revision 更新则采用；相同则按 updatedAt 取较晚者。
 * - 推送：本地改动后防抖写入；写之前先比对远端，避免覆盖别的设备的新改动。
 * - 回环：自己刚写的那条消息不再触发一次拉取（记 lastPushedEventId）。
 */

import type { Server } from '@chatto/client';
import { RoomService } from '@chatto/client/types';
import { isMessagePostedEvent } from '@chatto/client/timeline/timelineEvents';
import { encodeBody, parseBody } from './cep';
import type { KeyValueStore } from './storage';

export const SYNC_TYPE = 'chatcraft.sync.snapshot';
/** 分片传输：单条消息体上限约 8000 字符，留出信封余量。 */
export const SYNC_CHUNK_TYPE = 'chatcraft.sync.chunk';
const CHUNK_SIZE = 5000;

type ChunkPayload = {
  /** 同一份快照的分片共享一个 id。 */
  transferId: string;
  index: number;
  total: number;
  revision: number;
  deviceId: string;
  updatedAt: number;
  data: string;
};

/** 同步载荷：插件安装记录 + 设置。 */
export type SyncPayload = {
  /** 单调递增版本号。 */
  revision: number;
  /** 写入设备标识，用于诊断与打破平局。 */
  deviceId: string;
  updatedAt: number;
  /** 已安装插件（含源码，换设备可直接恢复，不必再下载）。 */
  plugins: unknown[];
  /** 主题 token 覆盖。 */
  theme: Record<string, string>;
  /** 各插件的本地数据（界面方案等）。 */
  pluginData: Record<string, unknown>;
  /** 好友库（好友与请求），核心社交数据也要跨设备。 */
  contacts?: { friends: unknown[]; requests: unknown[] };
  /** 群备注 / 群名片 / 群头像（个人视角的本地偏好）。 */
  roomPrefs?: Record<string, unknown>;
  /**
   * E2EE 身份：公钥明文 + 被口令包裹的私钥。
   * 服务端拿不到口令，所以解不开私钥，也就读不了加密正文。
   */
  e2eeIdentity?: unknown;
};

export type SyncState = {
  status: 'idle' | 'syncing' | 'synced' | 'error';
  lastSyncAt: number | null;
  revision: number;
  message: string | null;
};



const SYNC_NOTICE = 'ChatCraft 账号同步快照（自动生成的系统消息，可忽略）';
const DEVICE_KEY = 'device-id';
const LOCAL_KEY = 'snapshot';
const PUSH_DEBOUNCE_MS = 1200;

/**
 * 首次连接时 realtime 的首帧带隐私重置，正在进行的读取会被客户端丢弃。
 * 这类错误是时序问题、不是失败，重试即可（与 transport 的 waitReady 同理）。
 */
function isTransient(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /permission reset|Response discarded|canceled/i.test(message);
}

async function retry<T>(action: () => Promise<T>, attempts = 6): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await action();
    } catch (error) {
      if (!isTransient(error) || attempt >= attempts - 1) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
    }
  }
}

function emptyPayload(deviceId: string): SyncPayload {
  return { revision: 0, deviceId, updatedAt: 0, plugins: [], theme: {}, pluginData: {} };
}

function isPayload(value: unknown): value is SyncPayload {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return typeof record.revision === 'number' && Array.isArray(record.plugins);
}

/** 本机设备标识：首次生成后固定。 */
export function deviceId(store: KeyValueStore): string {
  let id = store.get<string>(DEVICE_KEY, '');
  if (!id) {
    id = `dev-${Math.random().toString(36).slice(2, 10)}`;
    store.set(DEVICE_KEY, id);
  }
  return id;
}

export class AccountSync {
  /** 同步状态（响应式）。界面读它，不读模块级变量。 */
  readonly state: SyncState = $state({ status: 'idle', lastSyncAt: null, revision: 0, message: null });
  /** 承载同步快照的自聊房间 id；会话列表要把它藏起来。 */
  readonly roomRef = $state<{ id: string | null }>({ id: null });
  #server: Server | null = null;
  #store: KeyValueStore | null = null;
  #roomId: string | null = null;
  #device = '';
  #local: SyncPayload = emptyPayload('');
  #timer: ReturnType<typeof setTimeout> | null = null;
  #offEvent: (() => void) | null = null;
  #lastPushedEventId: string | null = null;
  #applying = false;
  /** 应用远端快照时的回调，由宿主注入（避免循环依赖）。 */
  #apply: ((payload: SyncPayload) => Promise<void>) | null = null;
  /** 收集本地状态的回调。 */
  #collect: (() => Omit<SyncPayload, 'revision' | 'deviceId' | 'updatedAt'>) | null = null;

  /** 绑定账号：读本地快照、找自聊房间、拉远端、订阅后续变更。 */
  async attach(
    server: Server,
    store: KeyValueStore,
    hooks: {
      apply: (payload: SyncPayload) => Promise<void>;
      collect: () => Omit<SyncPayload, 'revision' | 'deviceId' | 'updatedAt'>;
    }
  ): Promise<void> {
    this.detach();
    this.#server = server;
    this.#store = store;
    this.#apply = hooks.apply;
    this.#collect = hooks.collect;
    this.#device = deviceId(store);
    this.#local = store.get<SyncPayload>(LOCAL_KEY, emptyPayload(this.#device));

    this.state.status = 'syncing';
    this.state.message = null;
    try {
      const viewerId = server.viewerId;
      if (!viewerId) throw new Error('尚未取得账号');
      // 与自己的私聊：Chatto 会复用同一间，不会每次新建。
      const room = await retry(() => server.service(RoomService).startDM({ participantIds: [viewerId] }));
      const roomId = room.room?.id;
      if (!roomId) throw new Error('无法建立账号同步空间');
      this.#roomId = roomId;
      this.roomRef.id = roomId;

      await retry(() => this.pull());

      // 别的设备推了新快照 → 本地跟进。自己刚写的那条跳过。
      this.#offEvent = server.onEvent((event) => {
        if (event.event.case !== 'messagePosted') return;
        const posted = event.event.value;
        if (posted.roomId !== this.#roomId) return;
        // 本机自己发的消息一律不回拉：分片推送有多条，只记最后一条不够。
        if (event.actorId && event.actorId === server.viewerId) return;
        const text = posted.bodyPlaintext ?? '';
        if (!text.includes(SYNC_TYPE) && !text.includes(SYNC_CHUNK_TYPE)) return;
        void this.pull();
      });

      this.state.status = 'synced';
      this.state.lastSyncAt = Date.now();
      this.state.revision = this.#local.revision;
    } catch (error) {
      this.state.status = 'error';
      this.state.message = error instanceof Error ? error.message : String(error);
    }
  }

  detach(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    this.#offEvent?.();
    this.#offEvent = null;
    this.#server = null;
    this.#roomId = null;
    this.roomRef.id = null;
    this.#store = null;
    this.#apply = null;
    this.#collect = null;
    this.#lastPushedEventId = null;
    this.state.status = 'idle';
    this.state.message = null;
  }

  /** 读远端最新快照并按需应用。 */
  async pull(): Promise<void> {
    const server = this.#server;
    const roomId = this.#roomId;
    if (!server || !roomId) return;
    const remote = await retry(() => this.#readLatest(roomId));
    if (!remote) return;
    if (!this.#shouldAdopt(remote)) return;
    this.#applying = true;
    try {
      this.#local = remote;
      this.#store?.set(LOCAL_KEY, remote);
      await this.#apply?.(remote);
      this.state.revision = remote.revision;
      this.state.lastSyncAt = Date.now();
    } finally {
      this.#applying = false;
    }
  }

  /** 本地有改动：防抖后推送。应用远端期间不推，避免回环。 */
  /**
   * 云端快照里的 E2EE 身份。
   *
   * attach 时 pull 已经把远端快照合并进 #local，所以这里直接读它。
   * 私钥是被口令包裹的密文，服务端解不开。
   */
  remoteE2eeIdentity(): import('./e2ee.svelte').IdentityRecord | null {
    const value = this.#local.e2eeIdentity as
      | import('./e2ee.svelte').IdentityRecord
      | undefined;
    return value?.public?.key && value?.wrapped?.data ? value : null;
  }

  schedulePush(): void {
    if (this.#applying || !this.#server || !this.#roomId) return;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#timer = null;
      void this.push();
    }, PUSH_DEBOUNCE_MS);
  }

  /** 立即推送当前本地状态。 */
  async push(): Promise<void> {
    const server = this.#server;
    const roomId = this.#roomId;
    if (!server || !roomId || !this.#collect) return;
    this.state.status = 'syncing';
    try {
      // 先看远端有没有更新的版本，有则先合并，避免覆盖别的设备。
      const remote = await retry(() => this.#readLatest(roomId));
      if (remote && this.#shouldAdopt(remote)) {
        this.#applying = true;
        try {
          this.#local = remote;
          this.#store?.set(LOCAL_KEY, remote);
          await this.#apply?.(remote);
        } finally {
          this.#applying = false;
        }
      }

      const snapshot: SyncPayload = {
        ...this.#collect(),
        revision: this.#local.revision + 1,
        deviceId: this.#device,
        updatedAt: Date.now()
      };
      const json = JSON.stringify(snapshot);
      let lastId = '';
      if (json.length <= CHUNK_SIZE) {
        const body = encodeBody(SYNC_NOTICE, { type: SYNC_TYPE, payload: snapshot });
        const { id } = await retry(() => server.createMessage({ roomId, threadRootId: '' }, body));
        lastId = id;
      } else {
        // 分片：每片一条消息，读侧按 transferId 重组。
        const transferId = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
        const total = Math.ceil(json.length / CHUNK_SIZE);
        for (let index = 0; index < total; index++) {
          const chunk: ChunkPayload = {
            transferId,
            index,
            total,
            revision: snapshot.revision,
            deviceId: snapshot.deviceId,
            updatedAt: snapshot.updatedAt,
            data: json.slice(index * CHUNK_SIZE, (index + 1) * CHUNK_SIZE)
          };
          const body = encodeBody(`${SYNC_NOTICE}（分片 ${index + 1}/${total}）`, {
            type: SYNC_CHUNK_TYPE,
            payload: chunk
          });
          const { id } = await retry(() => server.createMessage({ roomId, threadRootId: '' }, body));
          lastId = id;
        }
      }
      this.#lastPushedEventId = lastId;
      this.#local = snapshot;
      this.#store?.set(LOCAL_KEY, snapshot);
      this.state.status = 'synced';
      this.state.revision = snapshot.revision;
      this.state.lastSyncAt = Date.now();
      this.state.message = null;
    } catch (error) {
      this.state.status = 'error';
      this.state.message = error instanceof Error ? error.message : String(error);
    }
  }

  /** 远端是否比本地新。 */
  #shouldAdopt(remote: SyncPayload): boolean {
    if (remote.revision > this.#local.revision) return true;
    if (remote.revision < this.#local.revision) return false;
    // 版本相同：取更新时间较晚者；仍相同则不是自己的那份优先。
    if (remote.updatedAt !== this.#local.updatedAt) return remote.updatedAt > this.#local.updatedAt;
    return remote.deviceId !== this.#device && this.#local.updatedAt === 0;
  }

  /** 从自聊里找最近一条同步快照。 */
  async #readLatest(roomId: string): Promise<SyncPayload | null> {
    const server = this.#server;
    if (!server) return null;
    const store = server.rooms.messages(roomId);
    for (let attempt = 0; attempt < 60 && !store.isCurrent && !store.loadError; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    // 从新到旧扫：整份快照直接采用；分片则按 transferId 收集后重组。
    const events = [...store.events].reverse();
    const chunks = new Map<string, ChunkPayload[]>();
    for (const row of events) {
      if (!isMessagePostedEvent(row.event)) continue;
      for (const part of parseBody(row.event.body)) {
        if (part.kind !== 'ext') continue;
        if (part.type === SYNC_TYPE) {
          if (isPayload(part.payload)) return part.payload;
          continue;
        }
        if (part.type !== SYNC_CHUNK_TYPE) continue;
        const chunk = part.payload as ChunkPayload;
        if (!chunk?.transferId || typeof chunk.data !== 'string') continue;
        const list = chunks.get(chunk.transferId) ?? [];
        list.push(chunk);
        chunks.set(chunk.transferId, list);
        // 收齐一组就重组（events 是新→旧，所以最先收齐的就是最新那份）。
        if (list.length === chunk.total) {
          const ordered = [...list].sort((a, b) => a.index - b.index);
          try {
            const parsed: unknown = JSON.parse(ordered.map((item) => item.data).join(''));
            if (isPayload(parsed)) return parsed;
          } catch {
            /* 这组不完整或损坏，继续找下一组 */
          }
        }
      }
    }
    return null;
  }
}
