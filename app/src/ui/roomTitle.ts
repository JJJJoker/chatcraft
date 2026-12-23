/** 房间显示名：群用群名，私聊用对方名字（好友备注优先）。 */
import { RoomKind } from '@chatto/client/api/roomDirectory';
import type { RoomListItem } from '@chatto/client/server/rooms';
import { labelFor } from '../contacts.svelte';

export function roomTitle(room: RoomListItem | null, viewerId: string): string {
  if (!room) return '';
  if (room.type !== RoomKind.DM) return room.name;
  const other = room.members.find((member) => member.id !== viewerId) ?? room.members[0];
  if (!other) return room.name || '私聊';
  return labelFor(other.id, other.displayName || other.login);
}

/** 当前房间是否是群（频道）。 */
export function isChannelRoom(room: RoomListItem | null): boolean {
  return room?.type === RoomKind.CHANNEL;
}
