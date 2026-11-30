// Network-first service worker: always tries for the latest version, and falls
// back to the last copy it saw so recipes you've opened still work offline.
const CACHE = "sss-v2";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  // /api/ is signing in, saving and members' cookbooks: always the network,
  // never a copy. So is a member's recipe page (recipe.html?mine=<slug>), whose
  // address names one of their recipes and which can't open without the
  // network anyway: nothing of a member's is kept here after Sign out
  // (tests/unit/service-worker.test.mjs).
  if (req.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/") || url.searchParams.has("mine")) return;
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: false }).then((hit) => hit || caches.match(req, { ignoreSearch: true })))
  );
});
