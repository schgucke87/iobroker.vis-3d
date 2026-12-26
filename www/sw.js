/*
 * Service worker of the vis-3d web app: the app shell (HTML, scripts,
 * styles, icons) is cached, so the app starts quickly and also opens when
 * ioBroker is briefly unreachable. Live data (socket.io), the ioBroker
 * libraries and project files are never cached.
 */
const CACHE = 'vis3d-v8';
/** A mark for the app: "open the notification list" (see notificationclick). */
const SIGNAL = 'vis3d-signal';
const scopePath = new URL(self.registration.scope).pathname;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => {
    event.waitUntil(
        caches
            .keys()
            .then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== SIGNAL).map(k => caches.delete(k))))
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

/*
 * Web Push from the vis-3d adapter (lib/push.cjs): shown by the operating system,
 * also when vis-3d is closed. A tap opens vis-3d with the bell's list.
 */
self.addEventListener('push', event => {
    let m = {};
    try {
        m = event.data ? event.data.json() : {};
    } catch {
        m = { title: 'vis-3d', body: event.data ? event.data.text() : '' };
    }
    const abs = p => (typeof p === 'string' && p ? new URL(p, self.location.origin).href : undefined);
    const options = {
        body: m.body || '',
        icon: scopePath + 'icons/icon-192.png',
        // Android's small icon (status bar, always-on display): only its shape counts – white on transparent
        badge: scopePath + 'icons/badge-96.png',
        tag: m.id || undefined,
        timestamp: m.ts || Date.now(),
        // an alarm stays until it is swiped away
        requireInteraction: m.level === 'alarm',
        renotify: m.level === 'alarm',
        // ?benachrichtigungen survives a login page in between (the server never sees the #)
        data: { url: scopePath + 'index.html?benachrichtigungen#benachrichtigungen', link: m.url, id: m.id },
    };
    // quick actions ("Haustür öffnen") as buttons – Android and desktop browsers show them
    if (Array.isArray(m.actions) && m.actions.length) options.actions = m.actions.slice(0, 2);
    const image = abs(m.image);
    if (image) options.image = image;
    event.waitUntil(self.registration.showNotification(m.title || 'vis-3d', options));
});

self.addEventListener('notificationclick', event => {
    event.notification.close();
    // a quick action's button: the app runs it (through its connection to ioBroker)
    const action = event.action && event.notification.data?.id ? { id: event.notification.data.id, action: Number(event.action) } : null;
    const target = new URL(event.notification.data?.url || scopePath + 'index.html', self.location.origin).href;
    const ts = Date.now();
    event.waitUntil(
        (async () => {
            // Several ways to the app, each enough on its own (Android may keep the app asleep
            // and drop a message): a mark in the cache, a message, and the address of the window.
            try {
                const c = await caches.open(SIGNAL);
                await c.put(scopePath + '__open-notifications', new Response(JSON.stringify({ ts, action })));
            } catch {
                /* the other ways still try */
            }
            const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
            const list = all.filter(c => new URL(c.url).pathname.startsWith(scopePath));
            if (!list.length) return self.clients.openWindow(target);
            // the window to bring to the front: the one in front already, else the last used
            const best = list.find(c => c.focused) || list.find(c => c.visibilityState === 'visible') || list[0];
            // every vis-3d window gets the message (a phone may have the app and a browser tab)
            for (const c of list) c.postMessage({ type: 'vis3d-open-notifications', action, ts });
            let focused = best;
            try {
                focused = (await best.focus()) || best;
            } catch {
                /* not allowed: still try the address below */
            }
            // the same page with #benachrichtigungen: only the address changes, no reload
            try {
                const u = new URL(focused.url);
                if (u.hash !== '#benachrichtigungen' && 'navigate' in focused) {
                    u.hash = 'benachrichtigungen';
                    await focused.navigate(u.href);
                }
            } catch {
                /* a window this service worker does not control: the mark and the message remain */
            }
        })(),
    );
});
