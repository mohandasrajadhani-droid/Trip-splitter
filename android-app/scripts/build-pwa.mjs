// Build the web app (for iPhone and any browser) into ../app, which GitHub Pages serves at /app/.
// Adds the install manifest, iPhone home-screen tags, icons and an offline service worker.
import { build } from 'vite';
import { readFileSync, writeFileSync, mkdirSync, cpSync, readdirSync, statSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), appDir = join(here, '..'), out = join(appDir, '..', 'app');
const version = (readFileSync(join(appDir, 'android/app/build.gradle'), 'utf8').match(/versionName\s+"([^"]+)"/) || [])[1] || '0';

await build({ configFile: join(appDir, 'vite.config.js'), build: { outDir: out, emptyOutDir: true }, logLevel: 'warn' });

mkdirSync(join(out, 'icons'), { recursive: true });
cpSync(join(appDir, 'pwa/icons'), join(out, 'icons'), { recursive: true });
writeFileSync(join(out, 'manifest.webmanifest'), JSON.stringify({
  name: 'Trip Splitter', short_name: 'Trip Splitter', description: 'Trip fund: advances, expenses, fair splits and settling up. Works offline.',
  id: './', start_url: './', scope: './', display: 'standalone', orientation: 'portrait', background_color: '#111111', theme_color: '#111111',
  icons: [
    { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
  ],
  shortcuts: [{ name: 'Quick expense', url: './#quick', icons: [{ src: 'icons/icon-192.png', sizes: '192x192' }] }]
}, null, 2));

const idx = join(out, 'index.html');
writeFileSync(idx, readFileSync(idx, 'utf8').replace('<title>', `<link rel="manifest" href="manifest.webmanifest">
<meta name="theme-color" content="#111111">
<link rel="icon" href="icons/icon-192.png">
<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="Trip Splitter">
<meta name="format-detection" content="telephone=no">
<title>`));

// Offline: cache every file of this version on install.
const files = [];
const walk = d => { for (const n of readdirSync(d)) { const p = join(d, n); statSync(p).isDirectory() ? walk(p) : files.push(relative(out, p).split('\\').join('/')); } };
walk(out);
const h = createHash('sha256'); for (const f of files.sort()) h.update(f).update(readFileSync(join(out, f)));
const cache = `ts-app-${version}-${h.digest('hex').slice(0, 10)}`;
writeFileSync(join(out, 'sw.js'), `// Trip Splitter web app: works offline; a new version is picked up the next time the app is opened online.
const CACHE = ${JSON.stringify(cache)};
const FILES = ${JSON.stringify(['./', ...files.map(f => './' + f)])};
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
`);
console.log(`Web app ${version} built into app/ (${files.length} files, cache ${cache})`);
