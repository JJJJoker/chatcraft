/**
 * search：消息搜索。
 *
 * 服务端要开 [search] 与 [search_provider]（已在 chatto.toml 启用）。
 * 结果带 roomId / eventId，点进去用时间线 store 的 jumpToMessage 定位。
 */

import type { Server } from '@chatto/client';
import {
  createMessageSearchAPI,
  MessageSearchOrder,
  MessageSearchState,
  type MessageSearchResult
} from '@chatto/client/api/messageSearch';
import type { Plugin } from '../kernel/plugins';

export type SearchService = {
  /** 搜索是否可用（服务端未开索引时返回 false）。 */
  available(server: Server): Promise<boolean>;
  /** 搜消息；roomId 省略则全站搜。 */
  query(
    server: Server,
    input: { text: string; roomId?: string; cursor?: string | null; pageSize?: number }
  ): Promise<{ results: MessageSearchResult[]; nextCursor: string | null }>;
  /** 跳到某条消息所在的时间线位置。 */
  jump(server: Server, roomId: string, eventId: string): Promise<string>;
};

export const search: Plugin = {
  manifest: { id: 'search', version: '0.1.0' },
  setup({ kernel, provide }) {
    const api = (server: Server) => createMessageSearchAPI(server.connection.apiConfig);

    provide('search', {
      async available(server: Server) {
        try {
          const status = await api(server).getStatus();
          return status.state === MessageSearchState.READY || status.state === MessageSearchState.DEGRADED;
        } catch {
          return false;
        }
      },
      async query(server: Server, input) {
        const text = input.text.trim();
        if (!text) return { results: [], nextCursor: null };
        const page = await api(server).searchMessages({
          query: text,
          ...(input.roomId ? { roomId: input.roomId } : {}),
          order: MessageSearchOrder.NEWEST,
          cursor: input.cursor ?? null,
          pageSize: input.pageSize ?? 30
        });
        kernel.events.emit('search.performed', { text, count: page.results.length });
        return { results: page.results, nextCursor: page.nextCursor };
      },
      async jump(server: Server, roomId: string, eventId: string) {
        kernel.call('rooms.open', [roomId]);
        const store = server.rooms.messages(roomId);
        const result = await store.jumpToMessage(eventId);
        return result.status;
      }
    } satisfies SearchService);
  }
};
