// アプリ本体をキャッシュして完全オフラインで起動できるようにする
const CACHE = 'flowtask-v8';
const ASSETS = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest', 'icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png',
  'js/app.js', 'js/db.js', 'js/store.js', 'js/parser.js', 'js/widgets.js', 'js/sync.js', 'js/voice.js', 'js/dbview.js', 'js/gallery.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  // Google API/認証は常にネットワーク(キャッシュしない)
  if (url.origin !== location.origin || e.request.method !== 'GET') return;
  // ネットワーク優先 → 失敗したらキャッシュ(更新がすぐ反映され、オフラインでも動く)
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }) // 毎回サーバーに更新を確認(変更なしなら304で軽い)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html')))
  );
});
