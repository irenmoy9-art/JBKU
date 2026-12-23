/* =========================================================
   JB KU · service worker
   Aplikasi (index.html, 16 MB) disimpan di HP setelah dibuka pertama kali.
   Buka berikutnya langsung dari HP: tidak mengunduh ulang, tidak menunggu sinyal.
   Versi baru diperiksa diam-diam di belakang. Kalau ada, diunduh sekali,
   lalu halaman diberi tahu {jbku:"update"} dan versi baru dipakai saat dibuka lagi.
   Data akun, login, dan API (/api/...) TIDAK pernah disimpan di sini.
   ========================================================= */
const SHELL_CACHE = "jbku-shell-v2";
const ASSET_CACHE = "jbku-asset-v2";
const FONT_CACHE = "jbku-font-v1";
const KEEP = [SHELL_CACHE, ASSET_CACHE, FONT_CACHE];
const SHELL_KEY = "/index.html";
const META_KEY = "/__jbku_shell_meta";
const CHECK_EVERY = 10 * 60 * 1000; // periksa versi baru paling sering tiap 10 menit

self.addEventListener("install", (e) => {
  self.skipWaiting();
  // halaman baru saja diunduh browser: permintaan bersyarat (ETag) biasanya dijawab 304 dari cache HTTP, tanpa unduh ulang
  e.waitUntil(refreshShell(false).catch(() => {}));
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (!KEEP.includes(k)) await caches.delete(k);
    try { if (self.registration.navigationPreload) await self.registration.navigationPreload.disable(); } catch (_) {}
    await self.clients.claim();
  })());
});

const isShellPath = (p) => p === "/" || p === "/index.html" || p === "";
const isApi = (u) => u.pathname.startsWith("/api/") || u.pathname.includes("/rest/v1/") || u.pathname.includes("/auth/v1/");

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  if (url.origin === self.location.origin) {
    // status server harus selalu dari jaringan, bukan salinan
    if (isApi(url) || url.pathname === "/sw.js" || url.pathname === "/jbku-status.json") return;
    if (req.mode === "navigate" || isShellPath(url.pathname)) {
      e.respondWith(shell(e));
      return;
    }
    e.respondWith(staleWhileRevalidate(req, ASSET_CACHE, e));
    return;
  }
  // font Google: berkas tidak pernah berubah, simpan selamanya
  if (url.hostname === "fonts.gstatic.com" || url.hostname === "fonts.googleapis.com") {
    e.respondWith(cacheFirst(req, FONT_CACHE));
  }
});

async function shell(e) {
  const cache = await caches.open(SHELL_CACHE);
  const hit = await cache.match(SHELL_KEY);
  if (hit) {
    e.waitUntil(maybeCheck().catch(() => {}));
    return hit;
  }
  // belum tersimpan: ambil dari jaringan, simpan salinannya
  try {
    const res = await fetch(e.request.mode === "navigate" ? new Request(SHELL_KEY, { cache: "no-cache", credentials: "same-origin" }) : e.request);
    if (res.ok && res.status === 200 && !res.redirected) {
      e.waitUntil(store(cache, res.clone()).catch(() => {}));
    }
    return res;
  } catch (err) {
    return new Response(
      '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#07080a;color:#f4f5f7;font:600 15px/1.5 system-ui,sans-serif;text-align:center;padding:24px">Tidak ada internet.<br>Nyalakan data atau Wi-Fi lalu buka lagi JB KU.</body>',
      { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } }
    );
  }
}

async function store(cache, res) {
  const meta = {
    etag: res.headers.get("ETag") || "",
    lm: res.headers.get("Last-Modified") || "",
    len: res.headers.get("Content-Length") || "",
    at: Date.now(),
  };
  // simpan tanpa header Set-Cookie dsb.; isi persis sama
  const body = await res.blob();
  if (body.size < 100000) return false; // jaga-jaga: jangan simpan halaman error/kosong
  const h = new Headers({ "Content-Type": res.headers.get("Content-Type") || "text/html; charset=utf-8" });
  if (meta.etag) h.set("ETag", meta.etag);
  if (meta.lm) h.set("Last-Modified", meta.lm);
  await cache.put(SHELL_KEY, new Response(body, { status: 200, headers: h }));
  await cache.put(META_KEY, new Response(JSON.stringify({ ...meta, size: body.size }), { headers: { "Content-Type": "application/json" } }));
  return true;
}

let checking = null;
async function maybeCheck() {
  const cache = await caches.open(SHELL_CACHE);
  let meta = {};
  try { const m = await cache.match(META_KEY); if (m) meta = await m.json(); } catch (_) {}
  if (meta.checked && Date.now() - meta.checked < CHECK_EVERY) return;
  return refreshShell(true);
}

function refreshShell(announce) {
  if (checking) return checking;
  checking = (async () => {
    const cache = await caches.open(SHELL_CACHE);
    let meta = {};
    try { const m = await cache.match(META_KEY); if (m) meta = await m.json(); } catch (_) {}
    const head = {};
    if (meta.etag) head["If-None-Match"] = meta.etag;
    else if (meta.lm) head["If-Modified-Since"] = meta.lm;
    const res = await fetch(new Request(SHELL_KEY, { cache: "no-store", credentials: "same-origin", headers: head }));
    const mark = async () => {
      meta.checked = Date.now();
      await cache.put(META_KEY, new Response(JSON.stringify(meta), { headers: { "Content-Type": "application/json" } }));
    };
    if (res.status === 304) return mark();
    if (!res.ok || res.status !== 200 || res.redirected) return mark();
    const etag = res.headers.get("ETag") || "";
    const had = !!(await cache.match(SHELL_KEY));
    if (had && etag && etag === meta.etag) return mark();
    const saved = await store(cache, res);
    if (saved && had && announce) {
      const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const c of list) c.postMessage({ jbku: "update" });
    }
    try {
      const m2 = await cache.match(META_KEY);
      if (m2) { meta = await m2.json(); await mark(); }
    } catch (_) {}
  })().finally(() => { checking = null; });
  return checking;
}

async function staleWhileRevalidate(req, name, e) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  const net = fetch(req).then((res) => {
    if (res.ok && res.status === 200 && res.type === "basic") cache.put(req, res.clone()).catch(() => {});
    return res;
  }).catch(() => null);
  if (hit) { e.waitUntil(net); return hit; }
  return (await net) || Response.error();
}

async function cacheFirst(req, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === "opaque") cache.put(req, res.clone()).catch(() => {});
  return res;
}

// halaman bisa meminta pemeriksaan versi sekarang juga
self.addEventListener("message", (e) => {
  const d = e.data || {};
  if (d.jbku === "check") e.waitUntil(refreshShell(true).catch(() => {}));
  if (d.jbku === "skip") self.skipWaiting();
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of list) { if ("focus" in c) return c.focus(); }
    if (self.clients.openWindow) return self.clients.openWindow("/");
  })());
});
