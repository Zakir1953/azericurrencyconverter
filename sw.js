'use strict';
// Офлайн-работа: файлы приложения хранятся в телефоне и открываются сразу (свежие подкачиваются в фоне).
// Курсы (data/) - сначала из сети, без сети - последние сохранённые.
// publish-github.bat при каждой выкладке меняет VERSION - телефон заберёт новые файлы приложения.
const VERSION = 'azericurrency-20261126213934';
const FILES = ['./', 'index.html', 'app.js', 'app.css', 'strings.js', 'icons.js',
  'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png',
  'flags/AED.webp', 'flags/ARS.webp', 'flags/AUD.webp', 'flags/AZN.webp', 'flags/BGN.webp', 'flags/BRL.webp', 
  'flags/BYN.webp', 'flags/CAD.webp', 'flags/CHF.webp', 'flags/CLP.webp', 'flags/CNY.webp', 'flags/CZK.webp', 
  'flags/DKK.webp', 'flags/EGP.webp', 'flags/EUR.webp', 'flags/GBP.webp', 'flags/GEL.webp', 'flags/HKD.webp', 
  'flags/HUF.webp', 'flags/IDR.webp', 'flags/ILS.webp', 'flags/INR.webp', 'flags/IRR.webp', 'flags/JPY.webp', 
  'flags/KGS.webp', 'flags/KRW.webp', 'flags/KWD.webp', 'flags/KZT.webp', 'flags/LBP.webp', 'flags/MDL.webp', 
  'flags/MXN.webp', 'flags/MYR.webp', 'flags/NOK.webp', 'flags/NZD.webp', 'flags/PKR.webp', 'flags/PLN.webp', 
  'flags/QAR.webp', 'flags/RON.webp', 'flags/RSD.webp', 'flags/RUB.webp', 'flags/SAR.webp', 'flags/SEK.webp', 
  'flags/SGD.webp', 'flags/TJS.webp', 'flags/TMT.webp', 'flags/TRY.webp', 'flags/TWD.webp', 'flags/UAH.webp', 
  'flags/USD.webp', 'flags/UZS.webp', 'flags/ZAR.webp', 
];
const DATA = 'azericurrency-data';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== DATA).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.includes('/data/')) {
    // курсы: сеть, при ошибке - сохранённая копия
    e.respondWith(caches.open(DATA).then(async (cache) => {
      try {
        const res = await fetch(e.request, { cache: 'no-store' });
        if (res.ok) cache.put(url.pathname, res.clone());
        return res;
      } catch (err) {
        const cached = await cache.match(url.pathname);
        if (cached) return cached;
        throw err;
      }
    }));
    return;
  }
  e.respondWith(caches.open(VERSION).then(async (cache) => {
    const key = url.pathname.endsWith('/') ? './' : e.request;
    const cached = await cache.match(key, { ignoreSearch: true });
    const fresh = fetch(e.request).then((res) => {
      if (res.ok) cache.put(key, res.clone());
      return res;
    }).catch(() => cached);
    return cached || fresh;
  }));
});
