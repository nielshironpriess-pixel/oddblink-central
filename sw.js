// Service worker: viser push-notifikationer og åbner Centralen, når man trykker på dem.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'OddBlink', body: e.data?.text() || '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'OddBlink', {
    body: d.body || '', tag: d.tag, renotify: !!d.tag, icon: '/assets/logo-192.png', badge: '/assets/favicon-64.png', data: { url: d.url || '/' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || '/', self.location.origin).href;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = all.find((c) => new URL(c.url).origin === self.location.origin);
    if (open) { await open.focus(); return open.navigate(url).catch(() => {}); }
    return self.clients.openWindow(url);
  })());
});
