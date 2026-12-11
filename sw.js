// Speichert nur die App-Dateien zwischen, nie Daten von GitHub.
// Mini-Vorschaubilder (Cache "vb-minis") legt die App selbst ab, sie bleiben bei neuen Versionen erhalten.
// Die App startet sofort aus dem Speicher; neue Versionen werden im Hintergrund geholt und gelten ab dem nächsten Öffnen.
const CACHE = "videobot-v35";
const DATEIEN = ["./", "index.html", "app.js", "style.css", "manifest.json", "icon-180.png", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "schnipp.jpg", "schnipp-kopf.jpg", "schrift/nunito.woff2", "schrift/fredoka.woff2"];
self.addEventListener("install", e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(DATEIEN)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(
  caches.keys().then(k => Promise.all(k.filter(n => n !== CACHE && n !== "vb-minis").map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || e.request.method !== "GET") return; // GitHub-API immer live
  e.respondWith(caches.open(CACHE).then(async c => {
    const gemerkt = await c.match(e.request, { ignoreSearch: true });
    const live = fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; });
    if (gemerkt) { e.waitUntil(live.catch(() => {})); return gemerkt; }
    return live;
  }));
});
