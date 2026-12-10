const CACHE = "noorlearn-v6";
const SHELL = ["./", "index.html", "style.css", "app.js", "manifest.json"];

self.addEventListener("install", e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL).catch(() => {})));
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", e => {
  if (e.request.url.includes("googleapis.com") || e.request.url.includes("gstatic.com")) return;
  e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
});