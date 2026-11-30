// Service Worker de refu_cam: permite que el player siga funcionando sin wifi.
// - Fotos (también las de Vercel Blob) y estáticos: caché primero (no cambian nunca).
// - Lista de fotos y páginas: red primero (con timeout), caché si no hay conexión.
const CACHE = "refu-cam-v1";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req, { ignoreVary: true });
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === "opaque") cache.put(req, res.clone());
  return res;
}

async function networkFirst(req, timeoutMs = 5000) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(req, { signal: AbortSignal.timeout(timeoutMs) });
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req);
    if (!hit) throw err;
    // marca la respuesta para que la app sepa que está sin conexión
    const headers = new Headers(hit.headers);
    headers.set("X-RC-Offline", "1");
    return new Response(hit.body, { status: hit.status, statusText: hit.statusText, headers });
  }
}

const isPhoto = (url) =>
  url.hostname.endsWith(".blob.vercel-storage.com") || url.pathname.startsWith("/api/files/");

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // solo las cargas de <img> (no-cors); las descargas del ZIP (cors) van directas a la red
  if (isPhoto(url)) return req.mode === "no-cors" ? e.respondWith(cacheFirst(req)) : undefined;
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/_next/static/")) e.respondWith(cacheFirst(req));
  // la lista del player (src=player), no la del admin, que incluye las ocultas
  else if (url.pathname === "/player" || (url.pathname === "/api/photos" && url.searchParams.get("src") === "player"))
    e.respondWith(networkFirst(req));
});
