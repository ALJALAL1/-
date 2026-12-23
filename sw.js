/* مرافق عمدة الأحكام — Service Worker
   يخزّن قشرة التطبيق فقط، والردود الناجحة فقط، مع بديل دون اتصال للتنقّل. */
const CACHE = 'umdat-app-v24';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './tasmee.js',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './apple-touch-icon.png',
  './privacy.html',
  './name-gate.js'
]; // audio-segments.json خارج القشرة عمدًا: تحديث المقاطع يصل فورًا دون رفع الكاش
const SHELL_PATHS = new Set(SHELL.map(function (p) { return new URL(p, self.registration.scope).pathname; }));

self.addEventListener('install', function (e) {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // خارجي (مشغّل السماع مثلًا): الشبكة مباشرة
  if (req.headers.has('range')) return;

  const isNavigation = req.mode === 'navigate';
  const isShell = SHELL_PATHS.has(url.pathname);
  if (!isShell) return; // لا نخزّن ولا نعترض شيئًا خارج قشرة التطبيق

  e.respondWith(
    fetch(req).then(function (res) {
      if (res.ok && res.type === 'basic' && isShell) {
        // الردود الناجحة فقط من قشرة التطبيق: لا 404 ولا صفحات أخرى تدخل الكاش
        const copy = res.clone();
        const key = isNavigation ? './index.html' : req;
        caches.open(CACHE).then(function (c) { return c.put(key, copy); }).catch(function () {});
        return res;
      }
      if (isNavigation) {
        // تنقّل فاشل من الخادم: القشرة المخزنة أولى من صفحة خطأ
        return caches.match('./index.html').then(function (cached) { return cached || res; });
      }
      return res;
    }).catch(function () {
      // دون اتصال
      if (isNavigation) {
        return caches.match('./index.html').then(function (cached) {
          return cached || new Response('غير متصل بالإنترنت', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
        });
      }
      return caches.match(req, { ignoreSearch: true }).then(function (cached) {
        return cached || new Response('', { status: 504 });
      });
    })
  );
});

self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: 'window' }).then(function (list) {
    for (let c of list) { if ('focus' in c) return c.focus(); }
    if (clients.openWindow) return clients.openWindow('./');
  }));
});
