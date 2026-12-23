import { readdirSync, writeFileSync, copyFileSync } from "node:fs";
import { createHash } from "node:crypto";
writeFileSync(
  "dist/writer.svg",
  '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 100 112"><circle cx="50" cy="12" r="9.5" fill="#ff9636"/><path fill="#90be62" d="M47 40C47 6 19 14 4 5c1 24 11 31 26 34 8 2 10 5 12 9C41 32 25 29 18 21c12 6 23 7 29 19Zm6 0C53 6 81 14 96 5 95 29 85 36 70 39c-8 2-10 5-12 9 1-16 17-19 24-27-12 6-23 7-29 19Z"/><path fill="#c392f5" d="M42 38q8 2 16 0c1 13 6 22 16 33q1 1 0 2C61 82 56 94 51 110V77a6 6 0 1 0-2 0v33C44 94 39 82 26 73q-1-1 0-2c10-11 15-20 16-33Z"/></svg>',
);
for (const size of [180, 192, 512])
  copyFileSync("server/icon-" + size + ".png", "dist/icon-" + size + ".png");
writeFileSync(
  "dist/manifest.webmanifest",
  JSON.stringify({
    name: "Script Orchard",
    short_name: "Script Orchard",
    start_url: "/",
    display: "standalone",
    theme_color: "#211e29",
    background_color: "#191a1e",
    id: "/",
    scope: "/",
    description:
      "Plan, write and revise novels, scripts and interactive stories.",
    icons: [192, 512].map((size) => ({
      src: "/icon-" + size + ".png",
      sizes: size + "x" + size,
      type: "image/png",
      purpose: "any maskable",
    })),
    shortcuts: [{ name: "Quick capture", url: "/#capture=" }],
    share_target: {
      action: "/share",
      method: "POST",
      enctype: "multipart/form-data",
      params: { title: "title", text: "text", url: "url" },
    },
  }),
);
const files = [
  "/",
  "/manifest.webmanifest",
  "/theme.js",
  "/writer.svg",
  "/icon-180.png",
  "/icon-192.png",
  "/icon-512.png",
  ...readdirSync("dist/assets").map((x) => "/assets/" + x),
];
const name =
  "nw-shell-" +
  createHash("sha256").update(JSON.stringify(files)).digest("hex").slice(0, 16);
writeFileSync(
  "dist/sw.js",
  [
    "const files=" + JSON.stringify(files) + ",name=" + JSON.stringify(name),
    "self.addEventListener('install',e=>e.waitUntil(caches.open(name).then(c=>c.addAll(files)).then(()=>self.skipWaiting())))",
    "self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('nw-shell-')&&k!==name).map(k=>caches.delete(k)))).then(()=>self.clients.claim())))",
    `self.addEventListener("fetch", event => {
      const url = new URL(event.request.url);
      // Only a preview. Shared content must never trigger a project write.
      if(url.origin===location.origin && url.pathname==="/share" && event.request.method==="POST" && event.request.mode==="navigate"){
        event.respondWith((async()=>{
          const data=await event.request.formData()
          const parts=["title","text","url"].map(k=>data.get(k)).filter(v=>typeof v==="string"&&v.trim())
          const value=[...new Set(parts)].join("\\n\\n")
          return Response.redirect(location.origin+"/#capture="+encodeURIComponent(value),303)
        })())
        return
      }
      if (event.request.method !== "GET" || url.origin !== location.origin || !files.includes(url.pathname)) return;
      event.respondWith((async () => {
        const cache = await caches.open(name);
        // Hashed modules are immutable. Offline lazy imports must not wait on the network.
        if (url.pathname.startsWith("/assets/")) {
          const saved = await cache.match(url.pathname);
          if (saved) return saved;
        }
        try { return await fetch(event.request) }
        catch { return (await cache.match(url.pathname)) || Response.error() }
      })());
    })`,
  ].join(";\n"),
);
