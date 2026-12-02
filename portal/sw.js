// ER Portal service worker: shows the portal's notifications and opens the right page when one is tapped.
// The portal bot sends them through the relay (discord-bot/, discord-relay/), encrypted for this device.
// It caches nothing: the portal itself always loads fresh from the site.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

const portalUrl = (hash) => new URL(typeof hash === 'string' && hash.startsWith('#/') ? hash : '#/', self.registration.scope).href;

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data ? event.data.text() : '' }; }
  const scope = self.registration.scope;
  event.waitUntil((async () => {
    await self.registration.showNotification(String(data.title || 'ER Portal').slice(0, 200), {
      body: String(data.body || '').slice(0, 500),
      tag: data.tag ? String(data.tag).slice(0, 100) : undefined,
      renotify: !!data.tag,
      icon: new URL('assets/icon-192.png', scope).href,
      badge: new URL('assets/badge-96.png', scope).href,
      timestamp: Date.now(),
      data: { url: portalUrl(data.url), kind: String(data.kind || '') },
    });
    // An open portal can say the test worked, even if the system kept the banner quiet
    if (data.kind === 'test') {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      windows.forEach((w) => w.postMessage({ type: 'er-push-test' }));
    }
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || portalUrl('#/');
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = windows.find((w) => w.url.startsWith(self.registration.scope));
    if (open) {
      open.postMessage({ type: 'er-open', url });
      try { await open.focus(); } catch { /* the browser decides */ }
      return;
    }
    await self.clients.openWindow(url);
  })());
});
