/**
 * E2EE 官方插件：把加密接进消息收发与渲染。
 *
 * 三件事：
 * 1. 包装 messages.send —— 已开启加密的私聊里，正文先封成 CEP 信封再发
 * 2. 注册渲染器 —— 解密信封并显示明文；解不开就明确说「无法解密」
 * 3. 监听 offer 信封 —— 学到对端公钥；自己也在该私聊时回一个 offer
 *
 * 服务端只看到密文。它没有口令也没有私钥，所以读不了正文。
 */

import type { Server } from '@chatto/client';
import { RoomKind } from '@chatto/client/api/roomDirectory';
import type { Plugin } from '../kernel/plugins';
import { e2ee, E2EE_MESSAGE_TYPE, E2EE_OFFER_TYPE } from '../kernel/e2ee.svelte';
import { parseBody } from '../kernel/cep';

const FENCE = '```chatcraft';

/** setup 时记下内核引用，供辅助函数取当前登录者。 */
let kernelRef: { services: { resolve<T>(id: string): T } } | null = null;

/** 当前登录者 id（用于排除自己发的 offer）。 */
function currentViewerId(): string {
  try {
    const transport = kernelRef?.services.resolve<{ server: Server | null }>('transport');
    return transport?.server?.viewerId ?? '';
  } catch {
    return '';
  }
}



function envelope(type: string, payload: unknown): string {
  return `${FENCE}\n${JSON.stringify({ v: 1, type, payload })}\n\`\`\``;
}

/** 私聊且不是「与自己的私聊」（那个用来放同步快照）。 */
function isEncryptableDm(server: Server, roomId: string): boolean {
  const room = server.roomList.rooms.find((item) => item.id === roomId);
  if (!room || room.type !== RoomKind.DM) return false;
  const viewerId = server.viewerId;
  const others = room.members.filter((member) => member.id !== viewerId);
  // 自聊没有别人，不能加密（否则快照自己也读不了）。
  return others.length === 1;
}

export const e2eePlugin: Plugin = {
  manifest: { id: 'e2ee', version: '0.1.0' },
  setup({ kernel, wrap, on }) {
    kernelRef = kernel;
    // ---- 发送：包装内置 send ----
    // wrap 的 target 是 "service.method"，next 接参数数组。
    wrap('messages.send', async (next: (args: unknown[]) => unknown, args: unknown[]) => {
      const [server, roomId, body, assetIds] = args as [Server, string, string, string[]?];
      if (!e2ee.isEnabled(roomId) || !isEncryptableDm(server, roomId)) {
        return next(args);
      }
      // 密钥交换消息本身必须明文发送，否则先开启的一方永远发不出公钥。
      // 它只含公钥与指纹，没有正文，公开是安全的。
      if (body.includes(E2EE_OFFER_TYPE)) {
        return next(args);
      }
      if (!e2ee.canEncrypt(roomId)) {
        throw new Error('还没有对方的加密公钥，等对方也开启加密后再发');
      }
      const sealed = await e2ee.seal(roomId, body);
      // fallback 绝不泄露正文——这是 E2EE 的底线。
      const wire = `🔒 端到端加密消息\n\n${envelope(E2EE_MESSAGE_TYPE, sealed)}`;
      return next([server, roomId, wire, assetIds]);
    });

    // ---- 渲染：解密后显示 ----
    kernel.renderers.register({
      id: 'core.e2ee.message',
      pluginId: 'e2ee',
      types: [E2EE_MESSAGE_TYPE],
      priority: 80,
      render(part, context) {
        return {
          kind: 'card',
          rendererId: 'core.e2ee.message',
          type: part.type,
          title: '',
          // 明文由 ExtPartView 异步解密后替换；这里给出占位与所需数据。
          lines: ['正在解密…'],
          actions: [],
          e2ee: { roomId: context.roomId, payload: part.payload }
        };
      }
    });

    // ---- 学对端公钥 ----
    const learnFrom = (
      roomId: string,
      body: string | null | undefined,
      authorId?: string | null
    ) => {
      for (const part of parseBody(body)) {
        if (part.kind !== 'ext') continue;
        if (part.type === E2EE_OFFER_TYPE) {
          const payload = part.payload as { key?: string; fingerprint?: string };
          if (payload?.key && payload?.fingerprint) {
            // 绝不能把自己发的 offer 当成对端公钥——那会协商出错误的密钥。
            const viewer = currentViewerId();
            if (viewer && authorId === viewer) continue;
            e2ee.learnPeer(roomId, { key: payload.key, fingerprint: payload.fingerprint });
          }
        }
      }
    };

    on('message.received', (event) => {
      const payload = event.payload as {
        roomId?: string;
        body?: string;
        authorId?: string | null;
      };
      if (payload?.roomId) learnFrom(payload.roomId, payload.body, payload.authorId);
    });

    // 打开会话时扫一遍历史，补齐对端公钥（换设备后必需）。
    on('room.opened', (event) => {
      const { roomId } = event.payload as { roomId: string };
      void (async () => {
        const transport = kernel.services.resolve<{ server: Server | null }>('transport');
        const active = transport.server;
        if (!active || !isEncryptableDm(active, roomId)) return;
        try {
          const history = (await kernel.call('messages.history', [
            active,
            roomId,
            { pages: 3 }
          ])) as Array<{ body: string; authorId: string | null }>;
          for (const item of history) learnFrom(roomId, item.body, item.authorId);
        } catch {
          // 历史读不到不影响后续实时消息。
        }
      })();
    });

    return () => {
      e2ee.detach();
    };
  }
};

/** 供 UI 用：构造 offer 消息体。 */
export function offerBody(payload: { key: string; fingerprint: string }): string {
  return `🔐 已开启端到端加密\n\n${envelope(E2EE_OFFER_TYPE, payload)}`;
}
