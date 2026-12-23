/**
 * 显示名解析：群名片 → 好友备注 → 账号昵称。
 *
 * 这是「我怎么称呼这个人」，属于个人视角：
 * - 我在某个群设了群名片，我自己看到的自己是那个名字；
 * - 我给好友设了备注，我看到的是备注；
 * - 都没有就用对方的账号昵称。
 *
 * 注意：群名片目前只影响自己的显示。要让群成员互相看到名片，
 * 需要服务端支持 per-room display name（Chatto 的 Room 没有这个字段）。
 */

import { contacts } from '../contacts.svelte';
import { prefOf } from './room-prefs.svelte';
import { ui } from './ui.svelte';

/** 在指定房间里，某个人对我显示的名字。 */
export function nameInRoom(roomId: string | null, userId: string, fallback: string): string {
  if (roomId && userId) {
    const viewerCard = prefOf(roomId).myCard;
    // 自己的群名片
    if (viewerCard && userId === currentViewerId) return viewerCard;
  }
  const friend = contacts.friends.find((item) => item.userId === userId);
  if (friend?.remark) return friend.remark;
  return fallback;
}

/** 当前会话里的显示名。 */
export function displayNameFor(userId: string, fallback: string): string {
  return nameInRoom(ui.currentRoomId, userId, fallback);
}

// 由 session 在登录时写入，避免这里反向依赖 server 实例。
let currentViewerId = '';

export function setViewerIdForNames(userId: string): void {
  currentViewerId = userId;
}
