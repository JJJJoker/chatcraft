/**
 * E2EE 会话管理：身份、解锁、密钥协商、加解密。
 *
 * 只用于**私聊**。群聊密钥分发（成员进出要轮换）复杂度高，不在本次范围。
 *
 * 状态机：
 *   absent   本账号还没有加密身份
 *   locked   有身份（本机或云端），但私钥还没解开
 *   unlocked 私钥在内存里，可以收发加密消息
 *
 * 私钥只存内存，绝不落盘。包裹后的私钥放「与自己的私聊」快照随账号同步，
 * 换设备输密码即可解开。忘记密码 = 历史永久不可读，没有后门。
 */

import type { Server } from '@chatto/client';
import {
  generateIdentity,
  wrapPrivateKey,
  unwrapPrivateKey,
  deriveConversationKey,
  encryptText,
  decryptText,
  fingerprintOf,
  type WrappedKey,
  type IdentityPublic
} from './e2ee-crypto';

export const E2EE_IDENTITY_TYPE = 'top.chatcraft.e2ee.identity';
export const E2EE_OFFER_TYPE = 'top.chatcraft.e2ee.offer';
export const E2EE_MESSAGE_TYPE = 'top.chatcraft.e2ee.message';

export type E2eeState = 'absent' | 'locked' | 'unlocked';

/** 随账号同步的身份记录。公钥明文，私钥被密码包裹。 */
export type IdentityRecord = {
  public: IdentityPublic;
  wrapped: WrappedKey;
  createdAt: number;
};

/** 对端公钥（从 offer 信封学到）。 */
export type PeerKey = { key: string; fingerprint: string; at: number };

const enc = new TextEncoder();

function toBase64(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (const byte of view) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export class E2eeManager {
  #state = $state<{ value: E2eeState }>({ value: 'absent' });
  #identity = $state<{ record: IdentityRecord | null }>({ record: null });
  /** 私钥只在内存。 */
  #privateKey: ArrayBuffer | null = null;
  /** roomId → 对端公钥。 */
  #peers = $state<{ map: Record<string, PeerKey> }>({ map: {} });
  /** 用户手动开启加密的私聊房间。 */
  #enabled = $state<{ rooms: Record<string, boolean> }>({ rooms: {} });
  /** roomId → 会话密钥缓存。 */
  #keys = new Map<string, CryptoKey>();
  #viewerId = '';
  /** 由 sync 层注入：读写云端身份记录。 */
  #loadRemote: (() => Promise<IdentityRecord | null>) | null = null;
  #saveRemote: ((record: IdentityRecord) => Promise<void>) | null = null;
  #onChange: (() => void) | null = null;

  get state(): E2eeState {
    return this.#state.value;
  }

  get identity(): IdentityRecord | null {
    return this.#identity.record;
  }

  get myFingerprint(): string {
    return this.#identity.record?.public.fingerprint ?? '';
  }

  /** 该私聊是否已开启加密。 */
  isEnabled(roomId: string): boolean {
    return this.#enabled.rooms[roomId] === true;
  }

  enabledRooms(): string[] {
    return Object.keys(this.#enabled.rooms).filter((id) => this.#enabled.rooms[id]);
  }

  peerOf(roomId: string): PeerKey | null {
    return this.#peers.map[roomId] ?? null;
  }

  onChange(handler: (() => void) | null): void {
    this.#onChange = handler;
  }

  #touch(): void {
    this.#onChange?.();
  }

  bindPersistence(
    load: () => Promise<IdentityRecord | null>,
    save: (record: IdentityRecord) => Promise<void>
  ): void {
    this.#loadRemote = load;
    this.#saveRemote = save;
  }

  /** 登录/登出时重置内存态。私钥必须清掉。 */
  async attach(viewerId: string): Promise<void> {
    this.detach();
    this.#viewerId = viewerId;
    // 先看本机有没有（同一设备再次登录不必重新输密码之外的东西）。
    const local = this.#readLocal(viewerId);
    if (local) {
      this.#identity.record = local;
      this.#state.value = 'locked';
      this.#touch();
      return;
    }
    const remote = await this.#loadRemote?.().catch(() => null);
    if (remote) {
      this.#identity.record = remote;
      this.#writeLocal(viewerId, remote);
      this.#state.value = 'locked';
    } else {
      this.#state.value = 'absent';
    }
    this.#touch();
  }

  detach(): void {
    this.#privateKey = null;
    this.#keys.clear();
    this.#identity.record = null;
    this.#peers.map = {};
    this.#enabled.rooms = {};
    this.#state.value = 'absent';
    this.#viewerId = '';
    this.#touch();
  }

  #localKey(viewerId: string): string {
    return `chatcraft.e2ee.identity:${viewerId}`;
  }

  #readLocal(viewerId: string): IdentityRecord | null {
    try {
      const raw = localStorage.getItem(this.#localKey(viewerId));
      if (!raw) return null;
      const parsed = JSON.parse(raw) as IdentityRecord;
      return parsed?.public?.key && parsed?.wrapped?.data ? parsed : null;
    } catch {
      return null;
    }
  }

  #writeLocal(viewerId: string, record: IdentityRecord): void {
    try {
      localStorage.setItem(this.#localKey(viewerId), JSON.stringify(record));
    } catch {
      // 存储不可用不影响本次会话，只是下次要重新从云端取。
    }
  }

  /** 首次启用：生成身份，用密码包裹私钥，写本机与云端。 */
  async createIdentity(password: string): Promise<void> {
    if (!this.#viewerId) throw new Error('尚未登录');
    if (password.length < 8) throw new Error('加密口令至少 8 位');
    const { publicKey, privateKeyPkcs8 } = await generateIdentity();
    const wrapped = await wrapPrivateKey(privateKeyPkcs8, password);
    const record: IdentityRecord = { public: publicKey, wrapped, createdAt: Date.now() };
    this.#identity.record = record;
    this.#privateKey = privateKeyPkcs8;
    this.#state.value = 'unlocked';
    this.#writeLocal(this.#viewerId, record);
    await this.#saveRemote?.(record);
    this.#touch();
  }

  /** 解锁：用密码解开私钥。解不开就抛错，不静默降级。 */
  async unlock(password: string): Promise<void> {
    const record = this.#identity.record;
    if (!record) throw new Error('本账号还没有加密身份');
    this.#privateKey = await unwrapPrivateKey(record.wrapped, password);
    this.#state.value = 'unlocked';
    this.#keys.clear();
    this.#touch();
  }

  lock(): void {
    this.#privateKey = null;
    this.#keys.clear();
    if (this.#identity.record) this.#state.value = 'locked';
    this.#touch();
  }

  /**
   * 改加密口令：重新包裹同一把私钥。
   * 公钥不变，所以已有会话与历史消息仍然可读。
   */
  async rewrap(oldPassword: string, newPassword: string): Promise<void> {
    const record = this.#identity.record;
    if (!record) throw new Error('本账号还没有加密身份');
    if (newPassword.length < 8) throw new Error('加密口令至少 8 位');
    const pkcs8 = await unwrapPrivateKey(record.wrapped, oldPassword);
    const wrapped = await wrapPrivateKey(pkcs8, newPassword);
    const next: IdentityRecord = { ...record, wrapped };
    this.#identity.record = next;
    this.#privateKey = pkcs8;
    this.#state.value = 'unlocked';
    this.#writeLocal(this.#viewerId, next);
    await this.#saveRemote?.(next);
    this.#touch();
  }

  /** 开启某个私聊的加密。需要已解锁。 */
  enableRoom(roomId: string): void {
    if (this.#state.value !== 'unlocked') throw new Error('请先解锁端到端加密');
    this.#enabled.rooms = { ...this.#enabled.rooms, [roomId]: true };
    this.#touch();
  }

  disableRoom(roomId: string): void {
    const next = { ...this.#enabled.rooms };
    delete next[roomId];
    this.#enabled.rooms = next;
    this.#keys.delete(roomId);
    this.#touch();
  }

  /** 学到对端公钥（来自 offer 信封）。已存在且不同则视为对端换了设备。 */
  learnPeer(roomId: string, peer: { key: string; fingerprint: string }): boolean {
    const known = this.#peers.map[roomId];
    if (known?.key === peer.key) return false;
    this.#peers.map = {
      ...this.#peers.map,
      [roomId]: { ...peer, at: Date.now() }
    };
    // 对端公钥变了，旧会话密钥必须作废。
    this.#keys.delete(roomId);
    this.#touch();
    return true;
  }

  /** 我方公钥的 offer 信封 payload。 */
  offerPayload(): { key: string; fingerprint: string } | null {
    const record = this.#identity.record;
    if (!record) return null;
    return { key: record.public.key, fingerprint: record.public.fingerprint };
  }

  async #conversationKey(roomId: string): Promise<CryptoKey> {
    const cached = this.#keys.get(roomId);
    if (cached) return cached;
    if (!this.#privateKey) throw new Error('端到端加密未解锁');
    const peer = this.#peers.map[roomId];
    if (!peer) throw new Error('还没有对方的加密公钥');
    const self = this.#identity.record?.public;
    if (!self) throw new Error('缺少本机加密身份');
    const key = await deriveConversationKey(
      this.#privateKey,
      peer.key,
      roomId,
      self.fingerprint,
      peer.fingerprint
    );
    this.#keys.set(roomId, key);
    return key;
  }

  /** 能否在该房间发加密消息。 */
  canEncrypt(roomId: string): boolean {
    return (
      this.isEnabled(roomId) &&
      this.#state.value === 'unlocked' &&
      Boolean(this.#peers.map[roomId])
    );
  }

  /** 加密正文，返回 CEP 信封 payload。 */
  async seal(roomId: string, plaintext: string): Promise<{ iv: string; data: string }> {
    return encryptText(await this.#conversationKey(roomId), plaintext);
  }

  /** 解密。失败返回 null，由 UI 显示「无法解密」而不是崩掉。 */
  async open(roomId: string, payload: { iv: string; data: string }): Promise<string | null> {
    try {
      return await decryptText(await this.#conversationKey(roomId), payload);
    } catch {
      return null;
    }
  }

  /** 双方共同的安全码：两个指纹排序后哈希，供口头核对。 */
  async safetyNumber(roomId: string): Promise<string | null> {
    const self = this.#identity.record?.public.fingerprint;
    const peer = this.#peers.map[roomId]?.fingerprint;
    if (!self || !peer) return null;
    const joined = [self, peer].sort().join('|');
    const digest = await crypto.subtle.digest('SHA-256', enc.encode(joined));
    const bytes = new Uint8Array(digest);
    // 取 30 位十进制，分 6 组，便于口头比对。
    const groups: string[] = [];
    for (let index = 0; index < 6; index++) {
      const chunk = (bytes[index * 4] << 16) | (bytes[index * 4 + 1] << 8) | bytes[index * 4 + 2];
      groups.push(String(chunk % 100000).padStart(5, '0'));
    }
    return groups.join(' ');
  }

  /** 导出身份记录（供 sync 快照写入）。 */
  exportIdentity(): IdentityRecord | null {
    return this.#identity.record;
  }

  /** 从快照导入身份（换设备）。导入后处于 locked。 */
  importIdentity(record: IdentityRecord): void {
    if (!record?.public?.key || !record?.wrapped?.data) return;
    const current = this.#identity.record;
    // 已是同一把公钥就不覆盖，避免把已解锁状态打回 locked。
    if (current?.public.key === record.public.key) return;
    this.#identity.record = record;
    this.#privateKey = null;
    this.#keys.clear();
    this.#state.value = 'locked';
    if (this.#viewerId) this.#writeLocal(this.#viewerId, record);
    this.#touch();
  }
}

export const e2ee = new E2eeManager();

/** 便于调试与测试：算指纹。 */
export { fingerprintOf, toBase64 };
