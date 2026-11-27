// Service Worker（ビルド時に vite.config.ts が版の名前とファイル一覧を埋め込んで dist/sw.js にする）
// 役目: オフラインで開けるようにすること、通知を押したときにアプリを前に出すこと。
// サーバーからの Web Push は使わない（docs/push-design.md）。
const VERSION = __VERSION__;
const PRECACHE = __PRECACHE__;

const scopeUrl = (path) => new URL(path, self.registration.scope).href;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      // HTTP キャッシュ（GitHub Pages は max-age=600）を通さず、必ず新しいファイルを取る。
      // 通すと、古い index.html や問題データが新しい版のキャッシュに入ることがある
      .then((cache) => cache.addAll(PRECACHE.map((path) => new Request(scopeUrl(path), { cache: "reload" }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k.startsWith("ichimon-") && k !== VERSION).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === "navigate") {
    // 画面はネットを先に（更新を早く届ける）、つながらなければキャッシュ
    event.respondWith(
      fetch(req).catch(() =>
        caches.match(scopeUrl("./"), { ignoreSearch: true }).then((r) => r || caches.match(scopeUrl("index.html"))),
      ),
    );
    return;
  }
  // それ以外はキャッシュを先に。無ければ取りに行き、取れたものはキャッシュに足す
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok && res.type === "basic") {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ("focus" in c) return c.focus();
      }
      return self.clients.openWindow(scopeUrl("./"));
    }),
  );
});
