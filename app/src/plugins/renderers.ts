/**
 * core.renderers：官方默认渲染器。
 *
 * - schema 驱动的通用渲染器：按 payload 的 JSON 结构直接呈现。
 * - 好友请求卡片：带「接受 / 拒绝」动作，是插件渲染器的第一个真实用例。
 * 具体插件渲染器（投票、看板等）优先级更高，会先被匹配到。
 */

import {
  contacts,
  FRIEND_ACCEPT,
  FRIEND_DECLINE,
  FRIEND_REQUEST
} from '../contacts.svelte';
import type { Plugin } from '../kernel/plugins';
import type { ContactsService } from './contacts';
import type { Transport } from './transport-chatto';

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

export const defaultRenderers: Plugin = {
  manifest: { id: 'core.renderers', version: '0.1.0' },
  setup({ kernel }) {
    kernel.renderers.register({
      id: 'core.schema-json',
      pluginId: 'core.renderers',
      types: '*',
      priority: -100,
      render(part, context) {
        // 整条消息只有信封、没有可见文本时，说明它是纯数据消息（如投票记录）。
        // 没装对应插件的人不该看到一堆 JSON——隐藏它，语义仍留在协议里。
        if (context.onlyEnvelope) return { kind: 'hidden', type: part.type };
        return { kind: 'json', type: part.type, payload: part.payload };
      }
    });

    kernel.renderers.register({
      id: 'core.friend-card',
      pluginId: 'core.renderers',
      types: [FRIEND_REQUEST, FRIEND_ACCEPT, FRIEND_DECLINE],
      priority: 50,
      render(part) {
        const payload = (part.payload ?? {}) as Record<string, unknown>;
        const name = text(payload.fromName) || text(payload.fromLogin) || '某人';
        const rendererId = 'core.friend-card';

        if (part.type === FRIEND_REQUEST) {
          const requestId = text(payload.requestId);
          const pending = contacts.requests.some(
            (request) =>
              request.id === requestId && request.direction === 'incoming' && request.status === 'pending'
          );
          const note = text(payload.note);
          return {
            kind: 'card',
            rendererId,
            type: part.type,
            title: `${name} 请求添加你为好友`,
            lines: note ? [note] : [],
            actions: pending
              ? [
                  { id: 'accept', label: '接受', mutating: true },
                  { id: 'decline', label: '拒绝', mutating: true }
                ]
              : []
          };
        }

        return {
          kind: 'card',
          rendererId,
          type: part.type,
          title: part.type === FRIEND_ACCEPT ? `${name} 接受了你的好友请求` : `${name} 拒绝了你的好友请求`,
          lines: [],
          actions: []
        };
      },
      invoke(action, part) {
        const transport = kernel.services.resolve<Transport>('transport');
        const server = transport.server;
        if (!server) throw new Error('未登录');
        const payload = (part.payload ?? {}) as Record<string, unknown>;
        const requestId = text(payload.requestId);
        const service = kernel.services.resolve<ContactsService>('contacts');
        return action === 'accept' ? service.accept(server, requestId) : service.decline(server, requestId);
      }
    });
  }
};
