// Widget Composer: serves the widgets loaded into the editor to its preview frames.
//
// The editor keeps each widget's files in Cache Storage under vfs/<widget>/<path>. Requests for
// those paths are answered from there; everything else goes to the network as usual.

const CACHE = "composer-vfs";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  const base = new URL("./", self.registration.scope);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname + "vfs/")) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(url.origin + url.pathname);
    return hit || new Response("Not loaded into the editor: " + decodeURIComponent(url.pathname), { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  })());
});
