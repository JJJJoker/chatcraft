/** 房间显示名：群用群名，私聊用对方名字（好友备注优先）。 */
import { RoomKind } from '@chatto/client/api/roomDirectory';
import type { RoomListItem } from '@chatto/client/server/rooms';
import { labelFor } from '../contacts.svelte';
import { currentServer } from '../session.svelte';

export function roomTitle(room: RoomListItem | null, viewerId: string): string {
  if (!room) return '';
  if (room.type !== RoomKind.DM) return room.name;
  const other = room.members.find((member) => member.id !== viewerId) ?? room.members[0];
  if (!other) return room.name || '私聊';
  // room.members 是建房时的快照，对方后来改了昵称不会更新。
  // 投影里的资料由 realtime 驱动，优先用它。
  const live = currentServer()?.projection.users.view(other.id);
  const fallback = live?.displayName || other.displayName || live?.login || other.login;
  return labelFor(other.id, fallback);
}

/** 当前房间是否是群（频道）。 */
export function isChannelRoom(room: RoomListItem | null): boolean {
  return room?.type === RoomKind.CHANNEL;
}

/** 一对一私聊（不含「与自己的私聊」，那个用来放同步快照）。 */
export function isDirectRoom(room: RoomListItem | null, viewerId: string): boolean {
  if (room?.type !== RoomKind.DM) return false;
  return room.members.filter((member) => member.id !== viewerId).length === 1;
}
