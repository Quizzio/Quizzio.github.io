// Puts your questions into the app and prepares every build target.
// Usage (needs Node.js 18+):   node tools/bake.mjs
// Reads  www/index.html            (the app)
//        content/content.json      (your exported pack; optional. Locked packs are fine)
// Writes android/app/src/main/assets/index.html   (Android app)
//        site/index.html, site/content.json, ...   (iPhone/web app + update link)
import fs from "fs";
import path from "path";
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
const p = (...a) => path.join(root, ...a);

let html = fs.readFileSync(p("www/index.html"), "utf8");
// Offline safety: when the phone has no data the questions download can hang, so it gives up after 8 seconds
// and the app opens with the questions it already saved.
{ const oldSeed = 'try{const r0=await fetch(st.ext,{cache:"no-cache"});if(!r0.ok)return;raw=await r0.text()}catch(e){return}';
  const newSeed = 'try{const ac=new AbortController(),tm=setTimeout(()=>ac.abort(),8000);const r0=await fetch(st.ext,{cache:"no-cache",signal:ac.signal});clearTimeout(tm);if(!r0.ok)return;raw=await r0.text();if(!raw.trim().startsWith("{"))return}catch(e){return}';
  if (html.includes(oldSeed)) { html = html.replace(oldSeed, newSeed); console.log("Offline fix: questions download now times out after 8 s."); }
  else if (!html.includes(newSeed)) console.log("WARNING: could not find the questions-download code to add the offline timeout."); }
const contentFile = p("content/content.json");
let content = null;
if (fs.existsSync(contentFile)) {
  content = fs.readFileSync(contentFile, "utf8").replace(/^﻿/, "");
  try { JSON.parse(content); } catch (e) { console.error("content/content.json is not valid JSON: " + e.message); process.exit(1); }
  const safe = JSON.stringify(JSON.parse(content)).replace(/<\//g, "<\\/");
  const re = /(<script id="seed" type="application\/json">)[\s\S]*?(<\/script>)/;
  if (!re.test(html)) { console.error("Could not find the built-in content block in www/index.html"); process.exit(1); }
  html = html.replace(re, (m, a, b) => a + safe + b);
  console.log("Baked content/content.json into the app (" + (safe.length / 1024).toFixed(0) + " KB).");
} else console.log("No content/content.json: the app keeps its current built-in questions.");

// version + "What's new": a new version on every GitHub build, so phones are asked to update
const VER = process.env.GITHUB_RUN_NUMBER ? "r" + process.env.GITHUB_RUN_NUMBER + "-" + String(process.env.GITHUB_SHA || "").slice(0, 7) : "local-" + Date.now();
let notes = [];
try { notes = JSON.parse(fs.readFileSync(p("whatsnew.json"), "utf8").replace(/^\uFEFF/, "")).notes || []; } catch (e) { console.log("No whatsnew.json (optional)."); }
html = html.replace('"__APPVER__"', JSON.stringify(VER)).replace('"__WHATSNEW__"', JSON.stringify(notes).replace(/<\//g, "<\\/"));
console.log("App version " + VER + ", " + notes.length + " new-feature notes.");

fs.mkdirSync(p("android/app/src/main/assets"), { recursive: true });
fs.writeFileSync(p("android/app/src/main/assets/index.html"), html);
// the walkthrough video as a separate file (Android WebView plays this most reliably)
if (fs.existsSync(p("www/tour.mp4"))) fs.copyFileSync(p("www/tour.mp4"), p("android/app/src/main/assets/tour.mp4"));
// background songs
for (const dest of ["android/app/src/main/assets/music", "site/music"]) { if (!fs.existsSync(p("www/music"))) break; fs.mkdirSync(p(dest), { recursive: true }); for (const f of fs.readdirSync(p("www/music"))) fs.copyFileSync(p("www/music", f), p(dest, f)); }

// web / iPhone version
fs.mkdirSync(p("site/icons"), { recursive: true });
const pwaHead = '<link rel="manifest" href="manifest.webmanifest"><link rel="icon" href="icons/icon-192.png"><link rel="apple-touch-icon" href="icons/apple-touch-icon.png">';
// web / iPhone: keep the page small so it opens fast. Big parts load only when needed.
let slim = html.replace("<!--PWA-->", pwaHead);
const cut = (id, file, stub) => { const re = new RegExp('(<script[^>]*id="' + id + '"[^>]*>)([\\s\\S]*?)(</script>)'); const m = slim.match(re); if (!m || m[2].trim().length < 1000) return; fs.writeFileSync(p("site", file), m[2].replace(/<\\\/script/g, "</script")); slim = slim.replace(re, (x, a, b, c) => a + stub + c); console.log("  moved " + id + " to site/" + file + " (" + (m[2].length / 1e6).toFixed(1) + " MB)"); };
fs.mkdirSync(p("site"), { recursive: true });
cut("tourframes", "tourframes.json", '{"ext":"tourframes.json"}');
cut("lib-pdf", "lib-pdf.js", "EXT:lib-pdf.js");
cut("lib-pdfw", "lib-pdfw.js", "EXT:lib-pdfw.js");
let contentCh = null;
if (content) { const h = contentCh = (await import("crypto")).createHash("md5").update(content).digest("hex").slice(0, 16); slim = slim.replace(/(<script id="seed" type="application\/json">)[\s\S]*?(<\/script>)/, (m, a, b) => a + JSON.stringify({ ext: "content.json", h }) + b); console.log("  questions load from site/content.json"); }
fs.writeFileSync(p("site/index.html"), slim);
console.log("  site/index.html is now " + (slim.length / 1e6).toFixed(1) + " MB");
for (const f of ["manifest.webmanifest", "sw.js", "privacy.html", "repair.html", "line-test.html"]) fs.copyFileSync(p("pwa", f), p("site", f));
for (const f of fs.readdirSync(p("pwa/icons"))) fs.copyFileSync(p("pwa/icons", f), p("site/icons", f));
// cache-busting: a new service-worker version every bake, so phones fetch the new app
const sw = fs.readFileSync(p("site/sw.js"), "utf8").replace(/const VERSION = "[^"]*"/, `const VERSION = "${Date.now()}"`);
fs.writeFileSync(p("site/sw.js"), sw);
if (content) fs.writeFileSync(p("site/content.json"), content);
if (fs.existsSync(p("www/tour.mp4"))) fs.copyFileSync(p("www/tour.mp4"), p("site/tour.mp4"));   // the "automatic question updates" link
fs.writeFileSync(p("site/.nojekyll"), "");
fs.writeFileSync(p("site/version.json"), JSON.stringify({ v: VER, ch: contentCh, notes: [], required: (() => { try { return !!JSON.parse(fs.readFileSync(p("whatsnew.json"), "utf8")).required; } catch (e) { return false; } })(), date: new Date().toISOString() }));
console.log("Ready: android/ (Android app) and site/ (web + iPhone app).");
