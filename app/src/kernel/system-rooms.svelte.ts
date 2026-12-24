/**
 * 系统房间：服务端塞给所有人的公共空间，不是用户自己建的会话。
 *
 * 两个来源：
 * - Chatto 的 universal 群（announcements）：服务端自动把所有人拉进去
 * - 注册入口默认加的群（general）：让新人有地方说话
 *
 * 它们不该混在「群聊」里——新用户一进来看到两个陌生会话会困惑。
 * 所以单独归到可折叠的「系统」分区，默认收起。
 *
 * 判定不硬编码房间 id：按名字与 universal 标记识别，换部署也能用。
 */

import type { RoomListItem } from '@chatto/client/server/rooms';

export type SystemRoomKind = 'announce' | 'lobby';

export const SYSTEM_LABELS: Record<SystemRoomKind, string> = {
  announce: '公告',
  lobby: '大厅'
};

export const SYSTEM_HINTS: Record<SystemRoomKind, string> = {
  announce: '站点公告，所有人都会收到',
  lobby: '公共大厅，新人可以在这里说话'
};

/** 名字匹配：容忍大小写与常见别名。 */
const ANNOUNCE_NAMES = new Set(['announcements', 'announcement', '公告', '站点公告']);
const LOBBY_NAMES = new Set(['general', 'lobby', '大厅', '公共大厅']);

/**
 * 判断是否系统房间。
 *
 * universal 标记优先——那是服务端「所有人都在」的语义，最可靠。
 * 其次按名字兜底，因为 general 不是 universal 而是注册时加的。
 */
export function systemRoomKind(room: RoomListItem | null): SystemRoomKind | null {
  if (!room) return null;
  const name = (room.name ?? '').trim().toLowerCase();
  // universal 群一律算公告类：服务端强制全员可见。
  if (room.isUniversal === true) return 'announce';
  if (ANNOUNCE_NAMES.has(name)) return 'announce';
  if (LOBBY_NAMES.has(name)) return 'lobby';
  return null;
}

export function isSystemRoom(room: RoomListItem | null): boolean {
  return systemRoomKind(room) !== null;
}

/**
 * 「系统」分区是否展开。默认收起——新用户不该被两个陌生会话糊一脸。
 * 存 localStorage：这是纯界面偏好，不必随账号同步。
 */
const OPEN_KEY = 'chatcraft.system-rooms.open';

export const systemRoomsState = $state<{ open: boolean }>({ open: readOpen() });

function readOpen(): boolean {
  try {
    return localStorage.getItem(OPEN_KEY) === '1';
  } catch {
    return false;
  }
}

export function toggleSystemRooms(): void {
  systemRoomsState.open = !systemRoomsState.open;
  try {
    localStorage.setItem(OPEN_KEY, systemRoomsState.open ? '1' : '0');
  } catch {
    // 存储不可用不影响本次会话
  }
}
