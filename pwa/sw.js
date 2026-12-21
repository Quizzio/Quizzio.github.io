// Offline support for the web/iPhone version. VERSION changes on every bake.
const VERSION = "dev";
const CACHE = "quizzio-" + VERSION;
const FILES = ["./", "./index.html", "./manifest.webmanifest", "./icons/icon-192.png", "./icons/icon-512.png", "./icons/apple-touch-icon.png", "./tour.mp4", "./music/academic-advantage.mp3", "./music/revision-blueprint.mp3"];
// Cache each file on its own so one failure never stops the app working offline.
self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(FILES.map(f => fetch(f, { cache: "reload" }).then(r => { if (r.ok) return c.put(f, r); }).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", e => {
  const rg = e.request.headers.get("range");
  if (rg && /\.(mp3|mp4)$/.test(new URL(e.request.url).pathname)) {
    e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(async r => {
      if (!r) return fetch(e.request);
      const buf = await r.arrayBuffer(), m = /bytes=(\d*)-(\d*)/.exec(rg) || [], a = +m[1] || 0, b = m[2] ? +m[2] : buf.byteLength - 1;
      return new Response(buf.slice(a, b + 1), { status: 206, headers: { "Content-Type": r.headers.get("Content-Type") || "audio/mpeg", "Content-Range": `bytes ${a}-${b}/${buf.byteLength}`, "Content-Length": String(b - a + 1), "Accept-Ranges": "bytes" } });
    }));
    return;
  }
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.endsWith("content.json") || /\/(version|whatsnew)\.json$/.test(u.pathname) || e.request.cache === "no-store" || (u.pathname.endsWith("index.html") && u.search)) return; // update checks always come from the network
  // Opening the app: always answer from the saved copy first, so it opens with no data.
  // other pages (repair, privacy) always come straight from the internet, never the app
  if (e.request.mode === "navigate" && /\.html$/.test(u.pathname) && !/\/index\.html$/.test(u.pathname)) { e.respondWith(fetch(e.request).catch(() => caches.match("./index.html"))); return; }
  if (e.request.mode === "navigate") {
    /* open instantly from the saved copy, and fetch the newest app in the background for next time */
    const net = fetch("./index.html", { cache: "no-store" }).then(res => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put("./index.html", copy)); } return res; });
    e.waitUntil(net.catch(() => {}));
    e.respondWith(caches.match("./index.html").then(r => r || caches.match("./")).then(r => r || net).catch(() => net));
    return;
  }
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match("./index.html"))));
});
