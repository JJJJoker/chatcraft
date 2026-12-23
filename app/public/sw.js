/**
 * Service Worker：Web Push 与点击跳转。
 *
 * 由 vite 从 public/ 原样拷到 dist，作用域是前端 base（/chatcraft/）。
 * 服务端推送的 payload 由 Chatto 决定，这里只做兜底解析。
 */

// 新版本静态文件到位后立刻接管，配合页面侧的「有新版本」提示。
self.addEventListener('install', () => self.skipWaiting());

// 页面可以主动要求立刻启用新 worker。
self.addEventListener('message', (event) => {
  if (event.data && event.data.__chatcraftSkipWaiting) self.skipWaiting();
});
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'ChatCraft';
  const body = data.body || data.message || '你有一条新消息';
  const roomId = data.roomId || (data.data && data.data.roomId) || null;
  const tag = data.tag || roomId || 'chatcraft';

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      tag,
      icon: 'icons/icon-192.png',
      badge: 'icons/icon-192.png',
      data: { roomId, url: data.url || './' }
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || './';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ('focus' in client) {
          client.focus();
          client.postMessage({ __chatcraftPush: true, roomId: event.notification.data?.roomId ?? null });
          return;
        }
      }
      return self.clients.openWindow(target);
    })
  );
});
