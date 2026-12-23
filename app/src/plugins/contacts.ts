/**
 * contacts：好友服务。
 *
 * 状态在 contacts.svelte.ts；这里负责把好友协议接到 Chatto 上：
 * 私聊房间承载请求与回应，realtime 事件驱动接收。
 */

import type { Server } from '@chatto/client';
import { RoomKind } from '@chatto/client/api/roomDirectory';
import { isMessagePostedEvent } from '@chatto/client/timeline/timelineEvents';
import {
  addFriend,
  clearContacts,
  contacts,
  FRIEND_ACCEPT,
  FRIEND_DECLINE,
  FRIEND_REQUEST,
  ingest,
  initContacts,
  requestOf,
  setFriendRoom,
  setRequestStatus,
  upsertRequest,
  type FriendProfile
} from '../contacts.svelte';
import { encodeBody, parseBody } from '../kernel/cep';
import type { Plugin } from '../kernel/plugins';
import type { RoomsService } from './rooms';

export type ContactsService = {
  /** 好友库的响应式状态（好友、请求）。 */
  readonly state: typeof contacts;
  /** 登录后挂上：载入该账号的好友库并订阅 realtime 事件。 */
  attach(server: Server): void;
  /** 登出时清掉内存状态。 */
  detach(): void;
  /** 搜索用户（按用户名或昵称）。 */
  search(server: Server, query: string): Promise<FriendProfile[]>;
  /** 发送好友请求。 */
  sendRequest(server: Server, member: FriendProfile, note?: string): Promise<void>;
  accept(server: Server, requestId: string): Promise<void>;
  decline(server: Server, requestId: string): Promise<void>;
};

export const contactsPlugin: Plugin = {
  manifest: { id: 'contacts', version: '0.1.0' },
  setup({ kernel, provide }) {
    let attached: Server | null = null;
    let unsubscribe: (() => void) | null = null;

    const viewer = (server: Server) => ({
      fromUserId: server.viewerId ?? '',
      fromLogin: server.viewerUser?.login ?? '',
      fromName: server.viewerUser?.displayName ?? server.viewerUser?.login ?? ''
    });

    const post = (server: Server, roomId: string, body: string) =>
      kernel.call('messages.send', [server, roomId, body]) as Promise<{ id: string }>;

    /**
     * 补扫私聊历史：离线时到达的好友请求不会作为 realtime 事件重放，
     * 所以登录与每次新快照后读一遍各私聊的最近消息。
     * 串行、限量：时间线 store 按最近使用保留，扫太多会把彼此挤掉。
     */
    const scanDirectMessages = async (server: Server): Promise<void> => {
      const rooms = server.roomList.rooms
        .filter(
          (room) =>
            room.type === RoomKind.DM &&
            room.viewerIsMember !== false &&
            room.id !== kernel.sync.roomRef.id
        )
        .sort((a, b) => (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? ''))
        .slice(0, 8);
      for (const room of rooms) {
        try {
          // 房间级历史走时间线 store（readThread 只读线程）。等首读落定。
          const store = server.rooms.messages(room.id);
          for (let attempt = 0; attempt < 50 && !store.isCurrent && !store.loadError; attempt++) {
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          for (const row of store.events) {
            if (!isMessagePostedEvent(row.event)) continue;
            if (row.actorId && row.actorId === server.viewerId) continue;
            for (const part of parseBody(row.event.body)) {
              if (part.kind === 'ext') ingest(part, row.event.roomId);
            }
          }
        } catch (error) {
          console.warn('[contacts] scan of DM failed', room.id, error);
        }
      }
    };

    const service: ContactsService = {
      state: contacts,
      attach(server: Server) {
        if (attached === server) return;
        unsubscribe?.();
        attached = server;
        initContacts(kernel.storage(`contacts:${server.viewerId ?? server.serverId}`));
        const offEvent = server.onEvent((event) => {
          if (event.event.case !== 'messagePosted') return;
          const posted = event.event.value;
          if (!posted.bodyPlaintext) return;
          // 自己发的消息不回环处理。
          if (event.actorId && event.actorId === server.viewerId) return;
          for (const part of parseBody(posted.bodyPlaintext)) {
            if (part.kind === 'ext') ingest(part, posted.roomId);
          }
        });
        const offSnapshot = server.onSnapshot(() => {
          void scanDirectMessages(server);
        });
        // 首次快照可能在 attach 之前就到过；再补扫两次覆盖时序。
        const timers = [1000, 4000].map((delay) => setTimeout(() => void scanDirectMessages(server), delay));
        unsubscribe = () => {
          offEvent();
          offSnapshot();
          for (const timer of timers) clearTimeout(timer);
        };
        void scanDirectMessages(server);
      },
      detach() {
        unsubscribe?.();
        unsubscribe = null;
        attached = null;
        clearContacts();
      },
      async search(server: Server, query: string) {
        const rooms = kernel.services.resolve<RoomsService>('rooms');
        const members = await rooms.searchUsers(server, query);
        return members
          .filter((member) => member.id !== server.viewerId)
          .map((member) => ({
            userId: member.id,
            login: member.login,
            displayName: member.displayName || member.login
          }));
      },
      async sendRequest(server: Server, member: FriendProfile, note = '') {
        const rooms = kernel.services.resolve<RoomsService>('rooms');
        const room = await rooms.startDM(server, [member.userId]);
        if (!room) throw new Error('无法发起私聊');
        const requestId = crypto.randomUUID();
        const trimmedNote = note.trim();
        const fallback = `${member.displayName || member.login}，我想添加你为好友${trimmedNote ? `：${trimmedNote}` : ''}`;
        await post(
          server,
          room.id,
          encodeBody(fallback, {
            type: FRIEND_REQUEST,
            payload: { requestId, ...viewer(server), note: trimmedNote }
          })
        );
        upsertRequest({
          id: requestId,
          direction: 'outgoing',
          userId: member.userId,
          login: member.login,
          displayName: member.displayName || member.login,
          note: trimmedNote,
          roomId: room.id,
          status: 'pending',
          at: Date.now()
        });
      },
      async accept(server: Server, requestId: string) {
        const request = requestOf(requestId);
        if (!request || request.status !== 'pending') throw new Error('好友请求已处理');
        addFriend({
          userId: request.userId,
          login: request.login,
          displayName: request.displayName
        });
        setFriendRoom(request.userId, request.roomId);
        setRequestStatus(requestId, 'accepted');
        await reply(server, request.roomId, requestId, FRIEND_ACCEPT, '我接受了你的好友请求');
      },
      async decline(server: Server, requestId: string) {
        const request = requestOf(requestId);
        if (!request || request.status !== 'pending') throw new Error('好友请求已处理');
        setRequestStatus(requestId, 'declined');
        await reply(server, request.roomId, requestId, FRIEND_DECLINE, '我拒绝了你的好友请求');
      }
    };

    /** 回应发回请求所在的私聊房间，不再另开新私聊。 */
    async function reply(
      server: Server,
      roomId: string,
      requestId: string,
      type: string,
      fallback: string
    ): Promise<void> {
      if (!roomId) throw new Error('好友请求缺少会话');
      await post(server, roomId, encodeBody(fallback, { type, payload: { requestId, ...viewer(server) } }));
    }

    provide('contacts', service);
    // 让状态在插件注册表里可被检查。
    void contacts;
  }
};
