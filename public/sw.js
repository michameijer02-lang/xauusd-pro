const cacheName = 'xauusd-pro-v18';
const shell = ['/', '/app.css', '/app.js', '/icon-192.png'];
self.addEventListener('install', event => event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(shell))));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys => Promise.all(
  keys.filter(key => key.startsWith('xauusd-pro-') && key !== cacheName).map(key => caches.delete(key))))));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method === 'GET' && url.origin === location.origin && shell.includes(url.pathname))
    event.respondWith(fetch(event.request).catch(() => caches.match(event.request)));
});
self.addEventListener('push', event => {
  let message;
  try { message = event.data.json(); } catch { message = {}; }
  event.waitUntil(self.registration.showNotification(message.title || 'XAUUSD PRO', {
    body: message.body || 'Bekijk XAUUSD PRO.', icon: '/icon-192.png',
    data: { destination: message.destination === 'signalen' ? '/#signalen' : '/' }
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const destination = event.notification.data?.destination === '/#signalen' ? '/#signalen' : '/';
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({type:'window',includeUncontrolled:true});
    if (!clients.length) return self.clients.openWindow(destination);
    if (destination === '/#signalen') {
      const navigated = await clients[0].navigate(destination).catch(() => null);
      return (navigated ?? clients[0]).focus();
    }
    return clients[0].focus();
  })());
});
