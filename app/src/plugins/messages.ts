/**
 * messages：消息领域能力。
 *
 * timeline() 返回 Chatto 的实时时间线 store，UI 读它的 events 即自动跟随实时投递。
 * send() 走 kernel.call('messages.send', …)，因此可被任何插件包装或否决。
 */

import type { Server } from '@chatto/client';
import type { MessagesStore } from '@chatto/client/room/messages/MessagesStore';
import { MessageService } from '@chatto/client/types';
import type { Plugin } from '../kernel/plugins';

export type MessagesService = {
  /** 房间的实时时间线。 */
  timeline(server: Server, roomId: string): MessagesStore;
  /** 发送一条消息，返回消息 id。assetIds 非空时随消息带附件。 */
  send(server: Server, roomId: string, body: string, assetIds?: string[]): Promise<{ id: string }>;
  /**
   * 读一段历史消息，返回脱敏后的语义字段。
   * 插件用它做跨消息聚合（例如投票统计）——只给正文与作者，不给协议细节。
   */
  history(
    server: Server,
    roomId: string,
    options?: { pages?: number }
  ): Promise<Array<{ id: string; authorId: string | null; body: string; at: string }>>;
};

export const messages: Plugin = {
  manifest: { id: 'messages', version: '0.1.0' },
  setup({ kernel, provide }) {
    provide('messages', {
      timeline: (server: Server, roomId: string) => server.rooms.messages(roomId),
      async history(server: Server, roomId: string, options?: { pages?: number }) {
        const store = server.rooms.messages(roomId);
        // 等首屏就绪（realtime 首帧可能带隐私重置，这里只做有限等待）。
        for (let attempt = 0; attempt < 80 && !store.isCurrent && !store.loadError; attempt++) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        const pages = Math.min(Math.max(options?.pages ?? 1, 1), 10);
        for (let page = 1; page < pages; page++) {
          try {
            await store.loadMore();
          } catch {
            break;
          }
        }
        const result: Array<{ id: string; authorId: string | null; body: string; at: string }> = [];
        for (const row of store.events) {
          if (row.event.kind !== 'messagePosted') continue;
          const body = row.event.body;
          if (!body) continue;
          result.push({
            id: row.id,
            authorId: row.actorId ?? null,
            body,
            at: row.createdAt
          });
        }
        return result;
      },
      send: async (server: Server, roomId: string, body: string, assetIds?: string[]) => {
        const text = body.trim();
        const assets = assetIds ?? [];
        if (!text && assets.length === 0) throw new Error('empty message');
        kernel.events.emit('message.send.requested', { roomId, body: text, attachments: assets.length });
        // threadRootId 为空字符串表示房间级消息（不落在任何线程里）。
        // 附件先上传拿 assetId，再随 CreateMessage 一起提交。
        const response = await server.service(MessageService).createMessage({
          roomId,
          body: text,
          threadRootEventId: '',
          attachmentAssetIds: assets
        });
        const id = response.message?.id;
        if (!id) throw new Error('服务器没有返回消息 id');
        kernel.events.emit('message.sent', { roomId, id });
        return { id };
      }
    } satisfies MessagesService);
  }
};
