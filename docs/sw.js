// 電波が無い時も画面を開けるようにする。つながる時はいつも新しい方を使う
// 画面を直したら、NAME の番号と index.html の VERSION・prices.js?v= を一緒に上げる（テストで確かめている）
const NAME = 'page-9', FILES = ['./', './prices.js']
self.addEventListener('install', (e) => e.waitUntil(caches.open(NAME).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())))
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith('page-') && n !== NAME).map((n) => caches.delete(n)))).then(() => self.clients.claim())))
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url)
  if (e.request.method !== 'GET' || u.origin !== location.origin) return
  // 配信元は10分間の使い回しを許しているので、毎回新しいものがあるか聞く
  e.respondWith(fetch(u.href, { cache: 'no-cache' }).then((r) => {
    if (r.ok && !u.search) { const copy = r.clone(); e.waitUntil(caches.open(NAME).then((c) => c.put(e.request, copy))) }
    return r
  }).catch(async () => (await caches.match(e.request, { ignoreSearch: true })) ?? Response.error()))
})
