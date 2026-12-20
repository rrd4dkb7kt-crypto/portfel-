// Service worker: network-first dla wszystkiego – przy dostępie do sieci zawsze najnowsza
// wersja aplikacji i kursów; pamięć podręczna służy do pracy offline.
// Zmień VERSION przy każdej zmianie plików aplikacji (odświeża zapis offline).
const VERSION = 'portfel-v5';
const SHELL = [
  './',
  'index.html',
  'css/app.css',
  'js/app.js',
  'js/calc.js',
  'js/store.js',
  'js/demo.js',
  'vendor/chart.umd.min.js',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
  'data/instruments.json',
  'data/prices.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const key = url.origin + url.pathname; // bez ?query
  event.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then((res) => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(key, copy));
        }
        return res;
      })
      .catch(() => caches.match(key).then((r) => r || (req.mode === 'navigate' ? caches.match(url.origin + new URL('./', self.location).pathname) : null)).then((r) => r || Response.error()))
  );
});
