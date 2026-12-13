/* JBKu · service worker
   1. Menyimpan halaman aplikasi (index.html) di perangkat, jadi buka berikutnya langsung tampil
      tanpa menunggu server. Versi baru diunduh di belakang dan dipakai saat aplikasi dibuka lagi.
   2. Notifikasi: ketuk notifikasi untuk membuka aplikasi.
   Permintaan ke /api tidak pernah disimpan. */
const SHELL = "jbku-shell-v1";
const KEY = "/__jbku_shell__";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim().then(prime).catch(() => {})));

/* kunjungan pertama: halaman yang baru saja dibuka langsung disimpan, jadi buka kedua sudah cepat */
async function prime() {
  const cache = await caches.open(SHELL);
  if (await cache.match(KEY)) return;
  await refresh(new URL("./", self.location.href).href, cache, null, "default");
}

function isShell(req) {
  if (req.method !== "GET" || req.mode !== "navigate") return false;
  const u = new URL(req.url);
  if (u.origin !== self.location.origin) return false;
  const base = new URL("./", self.location.href).pathname;
  return u.pathname === base || u.pathname === base + "index.html";
}

async function refresh(url, cache, had, mode) {
  const u = new URL(url);
  const res = await fetch(u.origin + u.pathname, { cache: mode || "no-cache", credentials: "same-origin" });
  const type = res.headers.get("content-type") || "";
  if (!res.ok || res.type !== "basic" || type.indexOf("text/html") < 0) return res;
  const copy = res.clone();
  const blob = await copy.blob();
  /* halaman aplikasi berukuran besar; halaman galat atau portal wifi tidak ikut tersimpan */
  if (blob.size < 500000) return res;
  const tag = res.headers.get("etag") || res.headers.get("last-modified") || String(blob.size);
  const old = had ? (had.headers.get("x-jbku-tag") || "") : "";
  if (tag !== old) {
    const h = new Headers({ "content-type": "text/html; charset=utf-8", "x-jbku-tag": tag });
    await cache.put(KEY, new Response(blob, { status: 200, headers: h }));
    if (had) {
      const cs = await self.clients.matchAll({ type: "window" });
      cs.forEach(c => c.postMessage({ jbku: "update" }));
    }
  }
  return res;
}

self.addEventListener("fetch", e => {
  if (!isShell(e.request)) return;
  e.respondWith((async () => {
    const cache = await caches.open(SHELL);
    const hit = await cache.match(KEY);
    if (hit) {
      e.waitUntil(refresh(e.request.url, cache, hit).catch(() => {}));
      return hit;
    }
    try {
      return await refresh(e.request.url, cache, null);
    } catch (err) {
      return fetch(e.request);
    }
  })());
});

self.addEventListener("message", e => {
  if (e.data && e.data.jbku === "clear") e.waitUntil(caches.delete(SHELL));
});

self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil((async () => {
    const cs = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of cs) { if ("focus" in c) return c.focus(); }
    if (self.clients.openWindow) return self.clients.openWindow("./");
  })());
});
