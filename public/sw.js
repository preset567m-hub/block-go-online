const CACHE_NAME = "block-go-v23-mp-1";

self.addEventListener("install", (event) => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  if (event.request.url.includes("/socket.io/")) return;
  event.respondWith(fetch(event.request).catch(() => caches.match(event.request)));
});
