/**
 * transport.chatto：第一个 Transport Provider。
 *
 * 只负责连接 Chatto 服务器与暴露 Server 句柄；领域语义由 rooms / messages 插件提供。
 * 会话存在浏览器本地存储里（@chatto/client 的 device storage）。
 */

import { createClient, passwordLogin, type Server } from '@chatto/client';
import { RoomKind } from '@chatto/client/api/roomDirectory';
import {
  persistedBearerSession,
  type NewBearerSession
} from '@chatto/client/auth/bearerSession';
import { emptyServerSession } from '@chatto/client/server/sessions';
import type { Plugin } from '../kernel/plugins';

export type SignInInput = {
  serverUrl: string;
  login: string;
  password: string;
};

export type Transport = {
  /** 当前已连接的服务器，未登录为 null。 */
  readonly server: Server | null;
  readonly client: ReturnType<typeof createClient>;
  /** 从本地会话恢复；没有会话或凭据失效时返回 null。 */
  restore(): Promise<Server | null>;
  signIn(input: SignInInput): Promise<Server>;
  /** 用已有的 bearer 凭据接入服务器（注册完成后用）。 */
  adopt(serverUrl: string, credentials: NewBearerSession): Promise<Server>;
  signOut(): void;
};

/** 明确不可恢复的 ready() 失败：重试没有意义。 */
const FATAL_READY_ERRORS = [
  'Chatto rejected the API key',
  'The Chatto server version is not supported',
  'The Chatto server is closed'
];

/**
 * 等待服务器接受凭据。
 *
 * 首次连接时 realtime 流会先收到一帧带隐私重置的 reset，正在进行的 viewer 读取会被
 * 客户端丢弃，ready() 因此报「Could not load the viewer」。这是正常时序：客户端在后台
 * 带退避重试，这里跟着重试几次即可。凭据被拒等明确错误不重试。
 */
async function waitReady(server: Server, attempts = 8): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await server.ready();
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const fatal = FATAL_READY_ERRORS.some((text) => message.includes(text));
      if (fatal || attempt >= attempts - 1 || server.closed || server.realtimeUnsupported) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
    }
  }
}

export const transportChatto: Plugin = {
  manifest: { id: 'transport.chatto', version: '0.1.0' },
  setup({ kernel, provide }) {
    const client = createClient({ storage: 'device', keepRecent: { rooms: 20, threads: 20 } });
    // 本地会话恢复出来的服务器注册没有 store，启动前必须先 bootstrap。
    client.registry.init();
    client.start();
    let current: Server | null = null;

    const removeAll = () => {
      for (const registration of [...client.registry.registrations]) {
        client.registry.removeServer(registration.id);
      }
      current = null;
    };

    const transport: Transport = {
      get server() {
        return current;
      },
      client,
      async restore() {
        const registration = client.registry.registrations[0];
        if (!registration) return null;
        const server = client.registry.getStore(registration.id);
        try {
          await waitReady(server);
        } catch {
          return null;
        }
        current = server;
        return server;
      },
      async signIn({ serverUrl, login, password }) {
        const url = new URL(serverUrl);
        const credentials = await passwordLogin(url.origin, { login, password });
        return transport.adopt(url.origin, credentials);
      },
      async adopt(serverUrl, credentials) {
        const url = new URL(serverUrl);
        removeAll();
        const id = url.host;
        client.registry.addServer(
          { id, url: url.origin, name: url.host, iconUrl: null, addedAt: Date.now() },
          { ...emptyServerSession(), ...persistedBearerSession(credentials) }
        );
        const server = client.registry.getStore(id);
        await waitReady(server);
        // 把收到的消息转成内核事件（脱敏：只有语义字段，没有协议细节）。
        server.onEvent((event) => {
          if (event.event.case !== 'messagePosted') return;
          const posted = event.event.value;
          if (!posted.bodyPlaintext) return;
          kernel.events.emit('message.received', {
            roomId: posted.roomId,
            eventId: event.id,
            authorId: event.actorId ?? null,
            body: posted.bodyPlaintext,
            isDirect: posted.roomKind === RoomKind.DM,
            // 插件据此跳过自己的消息，避免自动回复自触发。
            isMine: Boolean(event.actorId && event.actorId === server.viewerId)
          });
        });
        current = server;
        kernel.events.emit('session.signed-in', { serverId: id, serverUrl: url.origin });
        return server;
      },
      signOut() {
        removeAll();
        kernel.events.emit('session.signed-out', {});
      }
    };

    provide('transport', transport);
    return () => client.stop();
  }
};
