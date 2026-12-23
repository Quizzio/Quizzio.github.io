// Offline support for the web/iPhone version. VERSION changes on every bake.
// Rule: once Quizzio has been opened online one time, it must always open with no data.
const VERSION = "dev";
const CACHE = "quizzio-" + VERSION;
const CORE = ["./index.html"]; // must be saved, or this version is not installed (the old one keeps working)
const EXTRA = ["./", "./manifest.webmanifest", "./icons/icon-192.png", "./icons/icon-512.png", "./icons/apple-touch-icon.png", "./content.json", "./tour.mp4", "./music/academic-advantage.mp3", "./music/revision-blueprint.mp3"];

// fetch that gives up after ms (phones with no data often hang instead of failing)
const timed = (req, ms, opt) => new Promise((ok, no) => {
  const ac = new AbortController(); const t = setTimeout(() => { ac.abort(); no(new Error("timeout")); }, ms);
  fetch(req, Object.assign({}, opt || {}, { signal: ac.signal })).then(r => { clearTimeout(t); ok(r); }, e => { clearTimeout(t); no(e); });
});

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(async c => {
    // the app itself: if it can't be saved, fail the install so the old saved app stays in charge
    for (const f of CORE) { const r = await fetch(f, { cache: "reload" }); if (!(await realApp(r))) throw new Error("core " + f); await c.put(f, r); }
    // everything else is best effort
    await Promise.all(EXTRA.map(f => fetch(f, { cache: "reload" }).then(async r => {
      if (f === "./" ? await realApp(r) : f.endsWith(".json") ? await realJson(r) : r.ok) return c.put(f, r);
    }).catch(() => {})));
  }).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    // only remove older saved copies once this version really has the app saved
    const mine = await caches.open(CACHE);
    if (await mine.match("./index.html")) {
      const ks = await caches.keys();
      await Promise.all(ks.filter(k => /^quizzio-/.test(k) && k !== CACHE).map(k => caches.delete(k)));
    }
    await self.clients.claim();
  })());
});

// a data-less phone can get a network "buy a bundle" page instead of the app: never save that
const realApp = async res => { try { if (!res.ok) return false; const t = await res.clone().text(); return t.length > 200000 && t.includes('id="seed"'); } catch (e) { return false; } };
const realJson = async res => { try { if (!res.ok) return false; const t = (await res.clone().text()).trim(); return t.startsWith("{") && t.length > 100; } catch (e) { return false; } };

// find a saved copy in any Quizzio cache
const saved = req => caches.match(req, { ignoreSearch: true });

self.addEventListener("fetch", e => {
  const req = e.request, u = new URL(req.url);
  if (req.method !== "GET" || u.origin !== location.origin) return;

  // songs and the tour video: answer byte ranges from the saved copy
  const rg = req.headers.get("range");
  if (rg && /\.(mp3|mp4)$/.test(u.pathname)) {
    e.respondWith(saved(req).then(async r => {
      if (!r) return fetch(req);
      const buf = await r.arrayBuffer(), m = /bytes=(\d*)-(\d*)/.exec(rg) || [], a = +m[1] || 0, b = m[2] ? +m[2] : buf.byteLength - 1;
      return new Response(buf.slice(a, b + 1), { status: 206, headers: { "Content-Type": r.headers.get("Content-Type") || "audio/mpeg", "Content-Range": `bytes ${a}-${b}/${buf.byteLength}`, "Content-Length": String(b - a + 1), "Accept-Ranges": "bytes" } });
    }));
    return;
  }

  // version checks always come from the internet (the app only asks when online, and handles failure)
  if (/\/(version|whatsnew)\.json$/.test(u.pathname) || req.cache === "no-store" || (u.pathname.endsWith("index.html") && u.search)) return;

  // questions file: newest from the internet, but give up quickly and use the saved copy when there is no data
  if (u.pathname.endsWith("content.json")) {
    e.respondWith(timed(req, 6000).then(async res => {
      if (await realJson(res)) { const copy = res.clone(); caches.open(CACHE).then(c => c.put("./content.json", copy)); return res; }
      throw new Error("not the questions file");
    }).catch(async () => (await saved("./content.json")) || new Response("{}", { status: 503, headers: { "Content-Type": "application/json" } })));
    return;
  }

  // other pages (repair, privacy) come from the internet, with the app as the offline fallback
  if (req.mode === "navigate" && /\.html$/.test(u.pathname) && !/\/index\.html$/.test(u.pathname)) {
    e.respondWith(timed(req, 6000).catch(() => saved("./index.html")));
    return;
  }

  // opening the app: always the saved copy first, so it opens instantly with no data;
  // the newest app is fetched in the background for next time
  if (req.mode === "navigate") {
    const net = timed("./index.html", 30000, { cache: "no-store" }).then(async res => {
      if (await realApp(res)) { const copy = res.clone(); await caches.open(CACHE).then(c => c.put("./index.html", copy)); }
      return res;
    });
    e.waitUntil(net.catch(() => {}));
    e.respondWith(saved("./index.html").then(r => r || saved("./")).then(r => r || net).catch(() => net));
    return;
  }

  // everything else: saved copy first, otherwise the internet (and save it for next time)
  e.respondWith(saved(req).then(r => r || timed(req, 15000).then(res => {
    if (res.ok && !/text\/html/.test(res.headers.get("Content-Type") || "")) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  })).catch(() => saved("./index.html")));
});
