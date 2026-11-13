/**
 * Service Worker —— 承载「后台到前端」的推送能力
 *
 * 两条通路：
 *  1. 真实 Web Push：浏览器 Push 服务 → push 事件 → 弹系统通知（需服务器配 VAPID，HTTPS/localhost）。
 *  2. 本地演示通路：页面在后台时，主页面 postMessage 给 SW，由 SW 弹系统通知并转发给所有页面。
 *
 * 注意：Service Worker 不适合持有长连接（空闲会被浏览器回收），所以长连接仍由「主」标签页持有，
 *       SW 只负责在后台弹出系统通知 + 通知点击后回前台。
 */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(clients.claim());
});

// 真实 Web Push（需 VAPID；localhost 演示可略过）
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {}
  const title = data.title || '新推送';
  const options = {
    body: data.body || '',
    icon: data.icon || '/icon.png',
    badge: data.badge || '/icon.png',
    data: { url: data.url || '/', payload: data },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

// 页面在后台时，主页面通过 postMessage 让 SW 弹系统通知（本地演示用）
self.addEventListener('message', (event) => {
  const msg = event.data || {};
  if (msg.type === 'show-notification') {
    self.registration.showNotification(msg.title || '新推送', {
      body: msg.body || '',
      data: { url: msg.url || '/', payload: msg.payload || {} },
      vibrate: [200, 100, 200],
    });
  }
  if (msg.type === 'broadcast-to-clients') {
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((list) => list.forEach((c) => c.postMessage({ type: 'sw-push', payload: msg.payload })));
  }
});

// 点击通知 → 回到页面，并把消息转给前台
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const url = event.notification.data?.url || '/';
      const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of list) {
        if ('focus' in client) {
          await client.focus();
          client.postMessage({ type: 'sw-push-click', payload: event.notification.data?.payload });
          return;
        }
      }
      if (self.clients.openWindow) await self.clients.openWindow(url);
    })(),
  );
});
