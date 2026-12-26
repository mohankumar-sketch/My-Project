const CACHE = "app-shell-v3";
const ASSETS = [
  "/",
  "/manifest.json",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  const url = new URL(e.request.url);
  // Let cross-origin requests (e.g. OSM map tiles, Open-Meteo, Nominatim, OSRM)
  // bypass the SW so they obey their proper CSP directive (img-src vs connect-src).
  if (url.origin !== self.location.origin) return;
  // Never replace live API calls with the cached app shell HTML.
  if (url.pathname.startsWith("/api/")) return;

  e.respondWith(
    fetch(e.request).catch(() =>
      caches.match(e.request).then(
        (r) =>
          r ||
          (e.request.mode === "navigate"
            ? caches.match("/")
            : Response.error())
      )
    )
  );
});

self.addEventListener("push", (e) => {
  console.info("[sw] push received", { hasData: Boolean(e.data) });
  let data = { title: "ALERTX", body: "New update" };
  if (e.data) {
    try {
      data = e.data.json();
    } catch {
      data = { title: "ALERTX", body: e.data.text() || "New update" };
    }
  }
  e.waitUntil(
    self.registration.showNotification(data.title || "ALERTX", {
      body: data.body || "New update",
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      requireInteraction: false,
    })
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.openWindow("/"));
});
