/**
 * notifications：未读、@提及与浏览器通知。
 *
 * 三层：
 * 1. 服务端通知投影（server.notifications）——未读计数、@我、邀请。
 * 2. 页面内桌面通知（Notification API）——页面开着但不在前台时弹。
 * 3. Web Push（PushNotificationService + Service Worker）——页面关掉也能收。
 *
 * Web Push 需要服务端配好 VAPID（已在 chatto.toml 启用）。
 */

import type { Server } from '@chatto/client';
import { PushNotificationService } from '@chatto/client/types';
import { shell } from '../kernel/shell';
import type { Plugin } from '../kernel/plugins';

export type NotificationSummary = {
  unread: number;
  important: number;
  roomUnread: Record<string, number>;
};

export type NotificationsService = {
  /** 读未读汇总（响应式数据在 server.notifications 上，这里是快照）。 */
  summary(server: Server): NotificationSummary;
  /** 拉一次通知投影。 */
  refresh(server: Server): Promise<void>;
  /** 标记某条通知已读。 */
  markRead(server: Server, notificationId: string): Promise<void>;
  /** 当前浏览器是否支持并已授权桌面通知。 */
  desktopState(): 'unsupported' | 'default' | 'granted' | 'denied';
  /** 请求桌面通知权限。 */
  requestDesktop(): Promise<boolean>;
  /**
   * 弹一条页面内桌面通知。
   * 首参是 server（与其他服务调用一致，宿主会前置传入）；这里只用来判断是否登录。
   */
  notify(server: Server, title: string, body: string, roomId?: string): void;
  /** 注册 Web Push（需要 https 或 localhost + Service Worker）。 */
  enablePush(server: Server): Promise<void>;
  /** 取消 Web Push。 */
  disablePush(server: Server): Promise<void>;
  /** 当前是否已订阅 Web Push。 */
  pushEnabled(): Promise<boolean>;
  /** 是否跑在客户端壳里（可用原生通知与角标）。 */
  isNative(): boolean;
  /** 更新 Dock / 任务栏角标；web 上退化为改标题。 */
  syncBadge(server: Server): Promise<void>;
  /** 客户端：关窗最小化到托盘。 */
  minimizeToTray(enabled: boolean): Promise<boolean>;
  /** 客户端：开机自启。 */
  autostart(enabled: boolean): Promise<void>;
};

/** base64url → Uint8Array，applicationServerKey 要用。 */
function urlBase64ToBytes(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function bytesToBase64Url(buffer: ArrayBuffer | null): string {
  if (!buffer) return '';
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const notifications: Plugin = {
  manifest: { id: 'notifications', version: '0.1.0' },
  setup({ kernel, provide }) {
    let offMessage: (() => void) | null = null;

    const service: NotificationsService = {
      summary(server: Server) {
        const store = server.notifications;
        return {
          unread: store.unreadNotificationCount,
          important: store.importantUnreadNotificationCount,
          roomUnread: { ...store.roomUnreadCounts }
        };
      },
      async refresh(server: Server) {
        await server.notifications.fetch();
      },
      async markRead(server: Server, notificationId: string) {
        await server.notifications.markOccurrenceRead(notificationId);
      },
      desktopState() {
        if (typeof Notification === 'undefined') return 'unsupported';
        return Notification.permission;
      },
      async requestDesktop() {
        if (typeof Notification === 'undefined') return false;
        const result = await Notification.requestPermission();
        return result === 'granted';
      },
      notify(_server: Server, title: string, body: string, roomId?: string) {
        // 客户端：原生通知。窗口隐藏或在后台都能弹，这是相对 web 的核心优势。
        if (shell.available()) {
          void shell.notify(title, body, roomId).catch(() => {});
          return;
        }
        if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
        // 网页在前台时不打扰。
        if (typeof document !== 'undefined' && document.visibilityState === 'visible') return;
        const notification = new Notification(title, { body, tag: roomId ?? 'chatcraft' });
        notification.onclick = () => {
          window.focus();
          if (roomId) kernel.call('rooms.open', [roomId]);
          notification.close();
        };
      },
      isNative() {
        return shell.available();
      },
      async syncBadge(server: Server) {
        const count = server.notifications.unreadNotificationCount;
        if (shell.available()) {
          await shell.setBadge(count).catch(() => {});
          return;
        }
        // 网页退化方案：标题前缀。
        if (typeof document !== 'undefined') {
          const base = document.title.replace(/^\(\d+\)\s*/, '');
          document.title = count > 0 ? `(${count > 99 ? '99+' : count}) ${base}` : base;
        }
      },
      async minimizeToTray(enabled: boolean) {
        if (!shell.available()) throw new Error('这个设置只在客户端里可用');
        return shell.setMinimizeToTray(enabled);
      },
      async autostart(enabled: boolean) {
        if (!shell.available()) throw new Error('这个设置只在客户端里可用');
        await shell.autostart(enabled);
      },
      async pushEnabled() {
        if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return false;
        const registration = await navigator.serviceWorker.getRegistration();
        return Boolean(await registration?.pushManager.getSubscription());
      },
      async enablePush(server: Server) {
        if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
          throw new Error('这个浏览器不支持后台推送');
        }
        const key = server.serverInfo.vapidPublicKey;
        if (!key) throw new Error('服务器未开启 Web Push');
        const granted = await service.requestDesktop();
        if (!granted) throw new Error('通知权限被拒绝');

        // Service Worker 与页面同目录：用 document.baseURI 解析，
        // 这样部署在子路径（/chatcraft/）下也能拿到正确的作用域。
        const swUrl = new URL('sw.js', document.baseURI);
        const scope = new URL('./', document.baseURI).pathname;
        const registration = await navigator.serviceWorker.register(swUrl.pathname, { scope });
        await navigator.serviceWorker.ready;
        const subscription =
          (await registration.pushManager.getSubscription()) ??
          (await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToBytes(key) as BufferSource
          }));
        const json = subscription.toJSON();
        await server.service(PushNotificationService).subscribe({
          endpoint: subscription.endpoint,
          p256dh: json.keys?.p256dh ?? '',
          auth: json.keys?.auth ?? '',
          userAgent: navigator.userAgent,
          clientHost: window.location.host,
          cleanupToken: bytesToBase64Url(crypto.getRandomValues(new Uint8Array(16)).buffer)
        });
        kernel.events.emit('push.enabled', {});
      },
      async disablePush(server: Server) {
        if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
        const registration = await navigator.serviceWorker.getRegistration();
        const subscription = await registration?.pushManager.getSubscription();
        if (!subscription) return;
        await server.service(PushNotificationService).unsubscribe({ endpoint: subscription.endpoint });
        await subscription.unsubscribe();
        kernel.events.emit('push.disabled', {});
      }
    };

    provide('notifications', service);

    // 收到别人的消息时弹桌面通知（页面不在前台才弹）。
    offMessage = kernel.events.on('message.received', (event) => {
      const payload = event.payload as { roomId: string; authorId: string | null; body: string };
      const server = kernel.services.resolve<{ server: Server | null }>('transport').server;
      if (!server || payload.authorId === server.viewerId) return;
      const room = server.roomList.rooms.find((item) => item.id === payload.roomId);
      service.notify(server, room?.name ?? '新消息', payload.body.slice(0, 120), payload.roomId);
      void service.syncBadge(server);
    });

    return () => offMessage?.();
  }
};
