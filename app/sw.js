// Trip Splitter web app: works offline; a new version is picked up the next time the app is opened online.
const CACHE = "ts-app-1.2.0-7058cb4966";
const FILES = ["./","./assets/defineProperty-D755ObLz.js","./assets/html2canvas-WxqwbuVl.js","./assets/index-Bh8qVBcW.js","./assets/index-qK_PzUFj.css","./assets/index.es-xYClZb3k.js","./assets/jspdf.es.min-Dr9OfVmi.js","./assets/jspdf.plugin.autotable-DQa99QE2.js","./assets/purify.es-BCmAlDOR.js","./assets/sql-wasm-Bu87Kycj.wasm","./assets/sql-wasm-DF8Vv8Va.js","./assets/sql-wasm-ddSUZjLa.js","./assets/web-Biy2TKHg.js","./assets/web-CJid6q6E.js","./assets/web-C_rS893m.js","./assets/web-gntxZn1-.js","./assets/web-mZcMtSq0.js","./fonts/DejaVuSans-Bold.ttf","./fonts/DejaVuSans.ttf","./fonts/LICENSE-DejaVu.txt","./icons/apple-touch-icon.png","./icons/icon-192.png","./icons/icon-512.png","./icons/maskable-512.png","./index.html","./manifest.webmanifest"];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('ts-app-') && k !== CACHE).slice(0, -1).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const r = e.request; if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return;
  if (r.mode === 'navigate') {
    e.respondWith(fetch(r).then(res => { const c = res.clone(); caches.open(CACHE).then(x => x.put('./index.html', c)); return res; })
      .catch(() => caches.match('./index.html', { ignoreSearch: true }).then(x => x || caches.match('./'))));
    return;
  }
  e.respondWith(caches.match(r, { ignoreSearch: true }).then(hit => hit || fetch(r)));
});
