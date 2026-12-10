// Lets phones install the dashboard as an app. There is no offline mode on purpose:
// the family's lists live on the server, and a stale copy would be worse than a clear "offline" page.
const OFFLINE = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Offline</title><body style="font-family:system-ui;padding:40px 24px;color:#17212B">
<h1 style="font-size:26px">You're offline</h1><p style="color:#5A6573">The family dashboard needs a connection. It will load again when you're back online.</p>
<button onclick="location.reload()" style="font:inherit;font-weight:700;padding:12px 18px;border-radius:22px;border:0;background:#17212B;color:#fff">Try again</button></body>`;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(fetch(event.request).catch(() => new Response(OFFLINE, { headers: { "Content-Type": "text/html; charset=utf-8" } })));
});
