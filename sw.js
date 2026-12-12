// Wir — service worker: aplikacja działa od razu i bez sieci (sama strona; pobieranie wymaga serwera).
const WERSJA = '1.0.1';
const CACHE = 'wir-' + WERSJA;
const PLIKI = ['./', 'index.html', 'css/app.css?v=' + WERSJA, 'js/app.js?v=' + WERSJA, 'manifest.webmanifest',
  'ikony/ikona-32.png', 'ikony/ikona-180.png', 'ikony/ikona-192.png', 'ikony/ikona-512.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PLIKI)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x.startsWith('wir-') && x !== CACHE).map((x) => caches.delete(x)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // serwer API zawsze na żywo
  if (e.request.mode === 'navigate') {
    // udostępniony link (Android/Windows) przychodzi jako ?url=… – zawsze ta sama strona
    e.respondWith(fetch(e.request).catch(() => caches.match('index.html')));
    return;
  }
  e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request)));
});
