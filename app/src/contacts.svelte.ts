/**
 * 好友：本地联系人库 + CEP 好友协议。
 *
 * Chatto 没有好友概念，所以好友关系存在本地，两端通过 CEP 消息确认：
 *   chatcraft.friend.request  请求
 *   chatcraft.friend.accept   接受
 *   chatcraft.friend.decline  拒绝
 * 对方没装 ChatCraft 时只会看到 fallback 文本。
 *
 * 这个模块只管状态，不依赖内核单例（避免与插件注册形成循环导入）；
 * 持久化存储由 contacts 插件在 attach 时注入。
 */

import type { ExtPart } from './kernel/cep';
import type { KeyValueStore } from './kernel/storage';

export const FRIEND_REQUEST = 'chatcraft.friend.request';
export const FRIEND_ACCEPT = 'chatcraft.friend.accept';
export const FRIEND_DECLINE = 'chatcraft.friend.decline';

export type Friend = {
  userId: string;
  login: string;
  displayName: string;
  /** 备注名，为空表示不备注。 */
  remark: string;
  blocked: boolean;
  /** 与该好友的私聊房间 id（来自好友请求或首次发起私聊）。 */
  dmRoomId?: string;
  addedAt: number;
};

export type FriendRequest = {
  id: string;
  direction: 'incoming' | 'outgoing';
  userId: string;
  login: string;
  displayName: string;
  note: string;
  roomId: string;
  status: 'pending' | 'accepted' | 'declined';
  at: number;
};

export type FriendProfile = {
  userId: string;
  login: string;
  displayName: string;
};

export const contacts = $state<{ friends: Friend[]; requests: FriendRequest[] }>({
  friends: [],
  requests: []
});

let store: KeyValueStore | null = null;
let onChange: (() => void) | null = null;

/** 好友库变化时通知外部（账号同步用）。 */
export function onContactsChange(handler: (() => void) | null): void {
  onChange = handler;
}

/** 导出好友库，用于账号同步。 */
export function exportContacts(): { friends: Friend[]; requests: FriendRequest[] } {
  return {
    friends: contacts.friends.map((friend) => ({ ...friend })),
    requests: contacts.requests.map((request) => ({ ...request }))
  };
}

/**
 * 用远端快照替换好友库。只写存储、不触发变更通知，避免把刚拉下来的又推回去。
 */
export function importContacts(data: { friends?: Friend[]; requests?: FriendRequest[] }): void {
  contacts.friends = Array.isArray(data.friends) ? data.friends.map((friend) => ({ ...friend })) : [];
  contacts.requests = Array.isArray(data.requests) ? data.requests.map((request) => ({ ...request })) : [];
  store?.set('friends', contacts.friends);
  store?.set('requests', contacts.requests);
}

/** 按账号隔离的存储命名空间载入好友库。 */
export function initContacts(target: KeyValueStore): void {
  store = target;
  contacts.friends = target.get<Friend[]>('friends', []);
  contacts.requests = target.get<FriendRequest[]>('requests', []);
}

/** 登出时清掉内存里的状态（落盘数据按账号保留）。 */
export function clearContacts(): void {
  contacts.friends = [];
  contacts.requests = [];
  store = null;
  onChange = null;
}

function persist(): void {
  store?.set('friends', contacts.friends);
  store?.set('requests', contacts.requests);
  onChange?.();
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

export function friendOf(userId: string): Friend | undefined {
  return contacts.friends.find((friend) => friend.userId === userId);
}

/** 显示名：备注优先，其次昵称，最后用户名。 */
export function labelFor(userId: string, fallback: string): string {
  const friend = friendOf(userId);
  if (!friend) return fallback;
  return friend.remark || friend.displayName || friend.login || fallback;
}

export function addFriend(profile: FriendProfile, remark = ''): Friend {
  const existing = friendOf(profile.userId);
  if (existing) {
    existing.login = profile.login || existing.login;
    existing.displayName = profile.displayName || existing.displayName;
    persist();
    return existing;
  }
  const friend: Friend = {
    userId: profile.userId,
    login: profile.login,
    displayName: profile.displayName || profile.login,
    remark,
    blocked: false,
    addedAt: Date.now()
  };
  contacts.friends.push(friend);
  contacts.friends.sort((a, b) => labelOf(a).localeCompare(labelOf(b), 'zh-CN'));
  persist();
  return friend;
}

function labelOf(friend: Friend): string {
  return friend.remark || friend.displayName || friend.login;
}

export function removeFriend(userId: string): void {
  const index = contacts.friends.findIndex((friend) => friend.userId === userId);
  if (index >= 0) contacts.friends.splice(index, 1);
  persist();
}

export function setFriendRoom(userId: string, roomId: string): void {
  const friend = friendOf(userId);
  if (!friend || !roomId || friend.dmRoomId === roomId) return;
  friend.dmRoomId = roomId;
  persist();
}

export function setRemark(userId: string, remark: string): void {
  const friend = friendOf(userId);
  if (!friend) return;
  friend.remark = remark.trim();
  persist();
}

export function setBlocked(userId: string, blocked: boolean): void {
  const friend = friendOf(userId);
  if (!friend) return;
  friend.blocked = blocked;
  persist();
}

export function requestOf(id: string): FriendRequest | undefined {
  return contacts.requests.find((request) => request.id === id);
}

export function upsertRequest(request: FriendRequest): void {
  if (requestOf(request.id)) return;
  contacts.requests.unshift(request);
  persist();
}

export function setRequestStatus(id: string, status: FriendRequest['status']): void {
  const request = requestOf(id);
  if (!request) return;
  request.status = status;
  persist();
}

/** 处理收到的好友协议消息。 */
export function ingest(part: ExtPart, roomId: string): void {
  const payload = (part.payload ?? {}) as Record<string, unknown>;
  const userId = text(payload.fromUserId);
  if (!userId) return;
  const profile: FriendProfile = {
    userId,
    login: text(payload.fromLogin),
    displayName: text(payload.fromName) || text(payload.fromLogin)
  };
  const id = text(payload.requestId) || `${userId}:${roomId}`;

  if (part.type === FRIEND_REQUEST) {
    // 已屏蔽的人不产生好友请求。
    if (friendOf(userId)?.blocked) return;
    upsertRequest({
      id,
      direction: 'incoming',
      ...profile,
      note: text(payload.note),
      roomId,
      status: 'pending',
      at: Date.now()
    });
    return;
  }

  if (part.type === FRIEND_ACCEPT) {
    addFriend(profile);
    setFriendRoom(profile.userId, roomId);
    if (requestOf(id)) {
      setRequestStatus(id, 'accepted');
    } else {
      upsertRequest({
        id,
        direction: 'outgoing',
        ...profile,
        note: '',
        roomId,
        status: 'accepted',
        at: Date.now()
      });
    }
    return;
  }

  if (part.type === FRIEND_DECLINE) {
    setRequestStatus(id, 'declined');
  }
}
