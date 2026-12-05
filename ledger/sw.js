// Offline shell: cache-first for same-origin assets, network-first for navigation.
// Bump CACHE whenever a shell asset changes, otherwise clients keep running the old code.
const CACHE = 'ledger-v56';
const SHELL = ['./', './index.html', './styles.css', './app.js', './backup-crypto.js', './sync.js', './applock.js', './sites.js', './query.js', './import-parse.js', './manifest.webmanifest', './icon.svg', './icon-192.png', './icon-256.png', './icon-512.png', './icon-maskable-512.png', './apple-touch-icon.png',
  './fonts/smiley-sans.woff2', './fonts/syne-700.woff2', './fonts/syne-800.woff2',
  './fonts/nunito-600.woff2', './fonts/nunito-700.woff2', './fonts/nunito-800.woff2',
  './fonts/instrument-sans-500.woff2', './fonts/instrument-sans-600.woff2', './fonts/instrument-sans-700.woff2'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put('./index.html', copy)); return r; }).catch(() => caches.match('./index.html')));
    return;
  }
  e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return r;
  })));
});
