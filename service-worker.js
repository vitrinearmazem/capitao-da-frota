/* Capitão da Frota — service worker (PWA)
   Estratégia: rede primeiro (sempre pega a versão mais nova quando há internet),
   e usa o cache só como reserva quando está offline. Dados do Supabase nunca são
   cacheados (são de outra origem). */

var CACHE = 'capitao-da-frota-v10';
var APP_SHELL = [
  './',
  './index.html',
  './styles.css?v=20261217g',
  './app.js?v=20261217g',
  './config.js',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) { return c.addAll(APP_SHELL); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; })
        .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  // só cuida de arquivos do próprio site; Supabase e CDNs vão direto pra rede
  if (url.origin !== self.location.origin) return;

  e.respondWith(
    fetch(req).then(function (resp) {
      var copy = resp.clone();
      caches.open(CACHE).then(function (c) { try { c.put(req, copy); } catch (_) { } });
      return resp;
    }).catch(function () {
      return caches.match(req).then(function (hit) { return hit || caches.match('./index.html'); });
    })
  );
});
