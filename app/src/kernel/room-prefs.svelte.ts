/**
 * 本地偏好：群名片、群备注、群头像。
 *
 * 这三样是「我怎么看这个群」，属于个人视角，不是群的公共属性——
 * Chatto 的 Room 没有这些字段，所以存在本地并纳入账号同步，换设备跟着走。
 *
 * 好友备注在 contacts.svelte.ts（Friend.remark），同样是个人视角。
 */

import type { KeyValueStore } from './storage';

export type RoomPreference = {
  /** 群备注：只有我自己看到的名字。 */
  remark: string;
  /** 群名片：我在这个群里的显示名。 */
  myCard: string;
  /** 群头像：本地图片 data URL（小尺寸）。 */
  avatar: string;
};

const EMPTY: RoomPreference = { remark: '', myCard: '', avatar: '' };

export const roomPrefs = $state<{ byRoom: Record<string, RoomPreference> }>({ byRoom: {} });

let store: KeyValueStore | null = null;
let onChange: (() => void) | null = null;

export function initRoomPrefs(target: KeyValueStore): void {
  store = target;
  roomPrefs.byRoom = target.get<Record<string, RoomPreference>>('rooms', {});
}

export function clearRoomPrefs(): void {
  roomPrefs.byRoom = {};
  store = null;
  onChange = null;
}

export function onRoomPrefsChange(handler: (() => void) | null): void {
  onChange = handler;
}

export function prefOf(roomId: string): RoomPreference {
  return roomPrefs.byRoom[roomId] ?? EMPTY;
}

/** 列表与标题用的显示名：群备注优先。 */
export function roomLabel(roomId: string, fallback: string): string {
  return prefOf(roomId).remark || fallback;
}

export function setRoomPref(roomId: string, patch: Partial<RoomPreference>): void {
  const current = prefOf(roomId);
  const next: RoomPreference = {
    remark: patch.remark ?? current.remark,
    myCard: patch.myCard ?? current.myCard,
    avatar: patch.avatar ?? current.avatar
  };
  roomPrefs.byRoom = { ...roomPrefs.byRoom, [roomId]: next };
  store?.set('rooms', roomPrefs.byRoom);
  onChange?.();
}

export function exportRoomPrefs(): Record<string, RoomPreference> {
  return JSON.parse(JSON.stringify(roomPrefs.byRoom)) as Record<string, RoomPreference>;
}

export function importRoomPrefs(data: Record<string, RoomPreference>): void {
  roomPrefs.byRoom = data && typeof data === 'object' ? { ...data } : {};
  store?.set('rooms', roomPrefs.byRoom);
}

/**
 * 把图片压成小尺寸 data URL 存本地。
 * 群头像是个人偏好，不上传服务端，所以限制尺寸避免同步载荷膨胀。
 */
export async function fileToAvatarDataUrl(file: File, size = 128): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('头像必须是图片');
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('无法处理图片');
  // 居中裁方
  const side = Math.min(bitmap.width, bitmap.height);
  const sx = (bitmap.width - side) / 2;
  const sy = (bitmap.height - side) / 2;
  context.drawImage(bitmap, sx, sy, side, side, 0, 0, size, size);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', 0.82);
}
