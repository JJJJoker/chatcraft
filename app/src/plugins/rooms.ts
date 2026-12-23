/**
 * rooms：房间与成员领域能力。
 *
 * 列表数据是响应式的，UI 直接读 `server.roomList.rooms`；
 * 这里提供命令与读取，并把状态变化写成事件。
 */

import type { Server } from '@chatto/client';
import type { DirectoryMember } from '@chatto/client/api/memberDirectory';
import { createMemberDirectoryAPI } from '@chatto/client/api/memberDirectory';
import {
  createRoomCommandAPI,
  type PublicRoom
} from '@chatto/client/api/rooms';
import {
  createRoomDirectoryAPI,
  RoomKind,
  RoomDirectoryScope,
  type DirectoryRoomDetails,
  type DirectoryRoomGroup,
  type DirectoryRoomSummary
} from '@chatto/client/api/roomDirectory';
import type { RoomListItem } from '@chatto/client/server/rooms';
import type { RoomMembersStore } from '@chatto/client/room/members';
import type { Plugin } from '../kernel/plugins';
import {
  grantRoomOwnership,
  setVisibility,
  getVisibility,
  type RoomVisibility
} from '../kernel/room-visibility';

export type CreateRoomInput = {
  name: string;
  description?: string;
  /** 房间分组；省略时用第一个分组。 */
  groupId?: string;
  /** 创建后直接邀请的成员。 */
  memberIds?: string[];
  /** 可见性级别，默认公开。 */
  visibility?: RoomVisibility;
};

export type UpdateRoomInput = {
  name?: string;
  description?: string;
};

export type RoomsService = {
  /** 房间快照（非响应式；UI 读 store 更好）。 */
  list(server: Server): RoomListItem[];
  /** 打开房间：发 `room.opened` 事件，UI 状态据此切换。 */
  open(roomId: string): void;
  directory(server: Server): Promise<DirectoryRoomSummary[]>;
  groups(server: Server): Promise<DirectoryRoomGroup[]>;
  details(server: Server, roomId: string): Promise<DirectoryRoomDetails | null>;
  /** 房间成员的响应式 store。 */
  members(server: Server, roomId: string): RoomMembersStore;
  create(server: Server, input: CreateRoomInput): Promise<PublicRoom>;
  update(server: Server, roomId: string, input: UpdateRoomInput): Promise<PublicRoom | null>;
  /** 读群可见性级别。 */
  visibility(server: Server, roomId: string): Promise<RoomVisibility>;
  /** 改群可见性级别（需要该群的管理权）。 */
  setVisibility(server: Server, roomId: string, level: RoomVisibility): Promise<void>;
  join(server: Server, roomId: string): Promise<void>;
  leave(server: Server, roomId: string): Promise<void>;
  addMember(server: Server, roomId: string, userId: string): Promise<void>;
  removeMember(server: Server, roomId: string, userId: string): Promise<void>;
  /** 打开与某人的私聊，返回私聊房间 id。 */
  startDM(server: Server, userIds: string[]): Promise<{ id: string } | null>;
  searchUsers(server: Server, query: string): Promise<DirectoryMember[]>;
  userByLogin(server: Server, login: string): Promise<DirectoryMember | null>;
};

const SEARCH_LIMIT = 20;

export const rooms: Plugin = {
  manifest: { id: 'rooms', version: '0.1.0' },
  setup({ kernel, provide }) {
    const config = (server: Server) => server.connection.apiConfig;
    const commands = (server: Server) => createRoomCommandAPI(config(server));
    const directory = (server: Server) => createRoomDirectoryAPI(config(server));
    const members = (server: Server) => createMemberDirectoryAPI(config(server));

    provide('rooms', {
      list: (server: Server) => server.roomList.rooms.slice(),
      open: (roomId: string) => {
        kernel.events.emit('room.opened', { roomId });
      },
      directory: (server: Server) => directory(server).listRooms(RoomDirectoryScope.ALL),
      groups: (server: Server) => directory(server).listRoomGroups(),
      details: (server: Server, roomId: string) => directory(server).getRoom(roomId),
      members: (server: Server, roomId: string) => server.rooms.members(roomId),
      async create(server: Server, input: CreateRoomInput) {
        const name = input.name.trim();
        if (!name) throw new Error('群名称不能为空');
        // 只挑自己真的能建群的分组；直接取第一个会撞上没权限的组。
        const groups = await directory(server).listRoomGroups();
        const usable = groups.filter((group) => group.canCreateRoom !== false);
        const groupId = input.groupId ?? usable[0]?.id;
        if (!groupId) {
          throw new Error(
            groups.length === 0
              ? '服务器没有可用的房间分组'
              : '你没有在任意分组里建群的权限，请联系管理员'
          );
        }
        const room = await commands(server).createRoom({
          name,
          description: input.description?.trim() || null,
          groupId
        });
        if (!room) throw new Error('创建群失败');
        // Chatto 建房不自动入房：不 join 的话自己都不是成员，发不了言。
        try {
          await commands(server).joinRoom(room.id);
        } catch (error) {
          console.warn('[rooms] join after create failed', error);
        }
        // 把管理权授到这个房间，群主才能改设置与可见性。
        // 只授房间作用域——绝不授分组级，否则任何人都能改全服权限。
        await grantRoomOwnership(server, room.id);
        const level = input.visibility ?? 'public';
        if (level !== 'public') {
          try {
            await setVisibility(server, room.id, level);
          } catch (error) {
            console.warn('[rooms] set visibility failed', error);
          }
        }
        for (const userId of input.memberIds ?? []) {
          try {
            await commands(server).addMember({ roomId: room.id, userId });
          } catch (error) {
            // 成员邀请失败不影响群本身；界面会从成员列表看到差异。
            console.warn('[rooms] addMember failed', userId, error);
          }
        }
        kernel.events.emit('room.created', { roomId: room.id, name });
        return room;
      },
      async visibility(server: Server, roomId: string) {
        return getVisibility(server, roomId);
      },
      async setVisibility(server: Server, roomId: string, level: RoomVisibility) {
        await setVisibility(server, roomId, level);
        kernel.events.emit('room.visibility-changed', { roomId, visibility: level });
      },
      async update(server: Server, roomId: string, input: UpdateRoomInput) {
        const room = await commands(server).updateRoom({
          roomId,
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.description !== undefined ? { description: input.description.trim() } : {})
        });
        kernel.events.emit('room.updated', { roomId });
        return room;
      },
      async join(server: Server, roomId: string) {
        await commands(server).joinRoom(roomId);
        kernel.events.emit('room.joined', { roomId });
      },
      async leave(server: Server, roomId: string) {
        await commands(server).leaveRoom(roomId);
        kernel.events.emit('room.left', { roomId });
      },
      async addMember(server: Server, roomId: string, userId: string) {
        await commands(server).addMember({ roomId, userId });
        kernel.events.emit('room.member-added', { roomId, userId });
      },
      async removeMember(server: Server, roomId: string, userId: string) {
        await commands(server).removeMember({ roomId, userId });
        kernel.events.emit('room.member-removed', { roomId, userId });
      },
      async startDM(server: Server, userIds: string[]) {
        // 单人私聊先复用本地已知的房间：直接调服务端会另开一个私聊。
        if (userIds.length === 1) {
          const viewerId = server.viewerId;
          const existing = server.roomList.rooms.find(
            (room) =>
              room.type === RoomKind.DM &&
              room.viewerIsMember !== false &&
              room.members.some((member) => member.id === userIds[0]) &&
              room.members.every((member) => member.id === userIds[0] || member.id === viewerId)
          );
          if (existing) return { id: existing.id };
        }
        const room = await commands(server).startDM(userIds);
        return room ? { id: room.id } : null;
      },
      async searchUsers(server: Server, query: string) {
        const page = await members(server).listUsers(query.trim(), SEARCH_LIMIT, 0);
        return page.members;
      },
      userByLogin: (server: Server, login: string) => members(server).getUserByLogin(login.trim())
    } satisfies RoomsService);
  }
};
