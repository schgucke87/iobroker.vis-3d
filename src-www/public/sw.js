/*
 * Service worker of the vis-3d web app: the app shell (HTML, scripts,
 * styles, icons) is cached, so the app starts quickly and also opens when
 * ioBroker is briefly unreachable. Live data (socket.io), the ioBroker
 * libraries and project files are never cached.
 */
const CACHE = 'vis3d-v2';
const scopePath = new URL(self.registration.scope).pathname;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => {
    event.waitUntil(
        caches
            .keys()
            .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
            .then(() => self.clients.claim()),
    );
});

self.addEventListener('fetch', event => {
    const req = event.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);
    // only the app itself: not socket.io, not ../lib, not other hosts (AI, weather services)
    if (url.origin !== self.location.origin || !url.pathname.startsWith(scopePath) || url.pathname.includes('/_socket/')) return;

    if (url.pathname.startsWith(scopePath + 'assets/')) {
        // hashed build files never change: cache first
        event.respondWith(
            caches.match(req).then(
                hit =>
                    hit ||
                    fetch(req).then(res => {
                        if (res.ok) caches.open(CACHE).then(c => c.put(req, res.clone()));
                        return res;
                    }),
            ),
        );
        return;
    }
    // everything else (index.html, manifest, icons): network first, the cache when offline
    event.respondWith(
        fetch(req)
            .then(res => {
                if (res.ok) {
                    const copy = res.clone();
                    caches.open(CACHE).then(c => c.put(req, copy));
                }
                return res;
            })
            .catch(() => caches.match(req, { ignoreSearch: true }).then(hit => hit || caches.match(scopePath + 'index.html'))),
    );
});
