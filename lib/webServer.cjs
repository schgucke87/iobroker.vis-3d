'use strict';
/**
 * vis-3d's own web server (optional, instance settings): serves the app, a login
 * page and the ioBroker socket the app talks through – on its own port, so it can
 * be put behind a reverse proxy without the proxy's login.
 *
 *  - Login with the user/password of the instance settings; a session cookie
 *    (HttpOnly, SameSite=Lax, Secure on HTTPS) that stays valid for the set days
 *    since its last use. Sessions are kept in the instance's data folder.
 *  - Everything except the login page, icons and manifest needs a session – the
 *    socket too: its upgrade is only passed on with a valid session from the same origin.
 *  - Failed logins: after 5 within 15 minutes the address waits 15 minutes.
 *  - Frames: the app only inside pages of this server, the login page in none.
 *  - Behind a reverse proxy ("trust proxy"): client address and https from X-Forwarded-*
 *    (the last entry: the one the own proxy added).
 */
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');

const COOKIE = 'vis3d_session';
const MAX_FAILS = 5;
const FAIL_WINDOW = 15 * 60 * 1000;
/** A session's last use is written to disk at most this often. */
const TOUCH_EVERY = 60 * 60 * 1000;

const TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.avif': 'image/avif',
    '.ico': 'image/x-icon',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.ogv': 'video/ogg',
    '.glb': 'model/gltf-binary',
    '.gltf': 'model/gltf+json',
    '.wasm': 'application/wasm',
    '.woff2': 'font/woff2',
    '.txt': 'text/plain; charset=utf-8',
};
/** Without a session: what the login page and installing the app need. */
const PUBLIC = [/^\/icons\//, /^\/manifest\.webmanifest$/, /^\/login(\.html)?$/, /^\/favicon\.ico$/];
/** File storages the app shows pictures/videos from (notifications). */
const FILE_ROOTS = ['vis-3d.0', '0_userdata.0'];

class WebServer {
    /**
     * @param adapter  the vis-3d adapter (config: port, bind, secure, auth, username, password, loginDays, trustProxy)
     * @param opts     { wwwDir, dataDir, socketIoJs (client library), certificates? }
     */
    constructor(adapter, opts) {
        this.adapter = adapter;
        this.cfg = adapter.config;
        this.www = path.resolve(opts.wwwDir);
        this.sessionFile = path.join(opts.dataDir, 'web-sessions.json');
        this.socketIoJs = opts.socketIoJs;
        this.certificates = opts.certificates;
        this.sessions = new Map();
        this.fails = new Map();
        /** Hands authorised socket upgrades to the socket server (it listens here instead of on the HTTP server). */
        this.gate = new EventEmitter();
        this.server = null;
    }

    get days() {
        const d = Number(this.cfg.loginDays);
        return Number.isFinite(d) && d > 0 ? Math.min(d, 3650) : 30;
    }
    get authOn() {
        return this.cfg.auth !== false;
    }

    async start() {
        this.loadSessions();
        const handler = (req, res) => void this.handle(req, res).catch(e => this.fail(res, 500, `Fehler: ${e?.message ?? e}`));
        this.server = this.cfg.secure && this.certificates ? https.createServer(this.certificates, handler) : http.createServer(handler);
        this.server.on('upgrade', (req, socket, head) => {
            if (this.authorisedUpgrade(req)) this.gate.emit('upgrade', req, socket, head);
            else {
                socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
                socket.destroy();
            }
        });
        this.server.on('listening', () => this.gate.emit('listening'));
        this.server.on('error', e => this.gate.emit('error', e));
        await new Promise((resolve, reject) => {
            const onError = e => reject(e);
            this.server.once('error', onError);
            const bind = !this.cfg.bind || this.cfg.bind === '0.0.0.0' ? undefined : this.cfg.bind;
            this.server.listen(Number(this.cfg.port), bind, () => {
                this.server.off('error', onError);
                resolve();
            });
        });
        // the socket library expects a server: the gate stands in for it
        this.gate.address = () => this.server.address();
        this.gate.listening = true;
        this.timer = setInterval(() => this.prune(), 60 * 60 * 1000);
    }

    stop() {
        clearInterval(this.timer);
        this.saveSessions();
        if (this.server) this.server.close();
        this.server = null;
    }

    // ---------- requests ----------

    async handle(req, res) {
        const url = new URL(req.url || '/', 'http://x');
        let p;
        try {
            p = decodeURIComponent(url.pathname);
        } catch {
            return this.fail(res, 400, 'Ungültige Adresse');
        }
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Referrer-Policy', 'same-origin');
        // the app only inside frames of this server (no clickjacking by other sites); the login page: never
        res.setHeader('X-Frame-Options', 'SAMEORIGIN');
        res.setHeader('Content-Security-Policy', "frame-ancestors 'self'");

        if (p === '/login' || p === '/login.html') {
            if (req.method === 'POST') return this.login(req, res, url);
            return this.loginPage(req, res, url, '');
        }
        if (p === '/logout') return this.logout(req, res);
        if (p === '/vis3d-auth') {
            // for the app: whether this server asks for a login (shows "Abmelden")
            const s = this.session(req);
            return this.json(res, 200, { auth: this.authOn, user: s ? s.user : undefined });
        }

        const session = this.authOn ? this.session(req, res) : { user: 'anonymous' };
        if (!session && !PUBLIC.some(r => r.test(p))) {
            // a page: to the login; anything else: 401
            if ((req.headers.accept || '').includes('text/html') && req.method === 'GET') {
                return this.redirect(res, `/login?next=${encodeURIComponent(url.pathname + url.search)}`);
            }
            return this.fail(res, 401, 'Anmeldung erforderlich');
        }
        if (req.method !== 'GET' && req.method !== 'HEAD') return this.fail(res, 405, 'Nicht erlaubt');

        // the socket client library at the place the web adapter has it
        if (p === '/lib/js/socket.io.js') return this.send(req, res, 200, TYPES['.js'], this.socketIoJs, 'no-cache');
        // pictures and videos of notifications from the ioBroker file storage
        const root = FILE_ROOTS.find(r => p.startsWith(`/${r}/`));
        if (root) return this.storageFile(req, res, root, p.slice(root.length + 2));
        return this.staticFile(req, res, p === '/' ? '/index.html' : p);
    }

    staticFile(req, res, p) {
        const file = path.resolve(this.www, `.${p}`);
        if (!file.startsWith(this.www + path.sep)) return this.fail(res, 403, 'Nicht erlaubt');
        let stat;
        try {
            stat = fs.statSync(file);
        } catch {
            return this.fail(res, 404, 'Nicht gefunden');
        }
        if (!stat.isFile()) return this.fail(res, 404, 'Nicht gefunden');
        const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
        // build files carry a hash in their names: cached for long; everything else asked again
        const cache = p.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
        res.writeHead(200, { 'Content-Type': type, 'Content-Length': stat.size, 'Cache-Control': cache, 'Last-Modified': stat.mtime.toUTCString() });
        if (req.method === 'HEAD') return res.end();
        fs.createReadStream(file).pipe(res);
    }

    async storageFile(req, res, root, file) {
        if (!file || file.split('/').some(part => part === '..' || part === '')) return this.fail(res, 403, 'Nicht erlaubt');
        try {
            const r = await this.adapter.readFileAsync(root, file);
            const data = r?.file ?? r;
            const type = r?.mimeType || TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
            return this.send(req, res, 200, type, Buffer.isBuffer(data) ? data : Buffer.from(String(data)), 'private, max-age=86400');
        } catch {
            return this.fail(res, 404, 'Nicht gefunden');
        }
    }

    // ---------- login ----------

    clientIp(req) {
        if (this.cfg.trustProxy) {
            const fwd = lastForwarded(req.headers['x-forwarded-for']);
            if (fwd) return fwd;
        }
        return req.socket.remoteAddress || '?';
    }

    isHttps(req) {
        return !!req.socket.encrypted || (!!this.cfg.trustProxy && lastForwarded(req.headers['x-forwarded-proto']) === 'https');
    }

    blocked(ip) {
        const f = this.fails.get(ip);
        return !!f && f.count >= MAX_FAILS && Date.now() - f.first < FAIL_WINDOW;
    }

    async login(req, res, url) {
        const ip = this.clientIp(req);
        if (this.blocked(ip)) return this.loginPage(req, res, url, 'Zu viele Fehlversuche – bitte 15 Minuten warten.', 429);
        const body = await readBody(req, 8192);
        const form = new URLSearchParams(body);
        const ok = this.checkPassword(form.get('user') || '', form.get('password') || '');
        if (!ok) {
            const f = this.fails.get(ip);
            this.fails.set(ip, f && Date.now() - f.first < FAIL_WINDOW ? { first: f.first, count: f.count + 1 } : { first: Date.now(), count: 1 });
            this.adapter.log.warn(`Webserver: Anmeldung fehlgeschlagen von ${ip}`);
            // a little slower for wrong passwords
            await new Promise(r => setTimeout(r, 600));
            return this.loginPage(req, res, url, 'Benutzer oder Passwort falsch.', 401, form.get('user') || '');
        }
        this.fails.delete(ip);
        const token = crypto.randomBytes(32).toString('base64url');
        this.sessions.set(hash(token), { user: form.get('user'), created: Date.now(), used: Date.now(), ip });
        this.saveSessions();
        this.adapter.log.info(`Webserver: ${form.get('user')} angemeldet (${ip})`);
        this.setCookie(req, res, token);
        const next = form.get('next') || url.searchParams.get('next') || '/';
        // only paths on this server (no "//evil.example")
        return this.redirect(res, next.startsWith('/') && !next.startsWith('//') ? next : '/', 303);
    }

    checkPassword(user, password) {
        const want = String(this.cfg.password || '');
        const wantUser = String(this.cfg.username || '');
        if (!want || !wantUser) return false;
        // compared in constant time
        const a = crypto.createHash('sha256').update(`${user}\n${password}`).digest();
        const b = crypto.createHash('sha256').update(`${wantUser}\n${want}`).digest();
        return crypto.timingSafeEqual(a, b);
    }

    logout(req, res) {
        const t = cookieOf(req);
        if (t) this.sessions.delete(hash(t));
        this.saveSessions();
        res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${this.isHttps(req) ? '; Secure' : ''}`);
        return this.redirect(res, '/login');
    }

    setCookie(req, res, token) {
        res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; Max-Age=${this.days * 86400}; HttpOnly; SameSite=Lax${this.isHttps(req) ? '; Secure' : ''}`);
    }

    /** The session of a request (valid, not expired); renewed once a day while used. */
    session(req, res) {
        const t = cookieOf(req);
        if (!t) return null;
        const key = hash(t);
        const s = this.sessions.get(key);
        if (!s) return null;
        const now = Date.now();
        if (now - s.used > this.days * 86400000) {
            this.sessions.delete(key);
            return null;
        }
        if (now - s.used > TOUCH_EVERY) {
            s.used = now;
            this.saveSessions();
            if (res) this.setCookie(req, res, t);
        }
        return s;
    }

    /** A socket upgrade: with a session (or no login asked) and from a page of this server. */
    authorisedUpgrade(req) {
        const origin = req.headers.origin;
        if (origin) {
            let host;
            try {
                host = new URL(origin).host;
            } catch {
                return false;
            }
            const own = [req.headers.host, this.cfg.trustProxy ? lastForwarded(req.headers['x-forwarded-host']) : undefined].filter(Boolean).map(String);
            if (!own.includes(host)) {
                this.adapter.log.warn(`Webserver: Verbindung von fremder Seite abgelehnt (${origin})`);
                return false;
            }
        }
        return !this.authOn || !!this.session(req);
    }

    // ---------- sessions on disk ----------

    loadSessions() {
        try {
            const list = JSON.parse(fs.readFileSync(this.sessionFile, 'utf8'));
            this.sessions = new Map(Object.entries(list));
        } catch {
            this.sessions = new Map();
        }
        this.prune();
    }

    saveSessions() {
        try {
            const tmp = `${this.sessionFile}.tmp`;
            fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.sessions)), { mode: 0o600 });
            fs.renameSync(tmp, this.sessionFile);
        } catch (e) {
            this.adapter.log.warn(`Webserver: Sitzungen nicht gespeichert: ${e.message}`);
        }
    }

    prune() {
        const now = Date.now();
        let changed = false;
        for (const [k, s] of this.sessions) {
            if (!s || now - s.used > this.days * 86400000) {
                this.sessions.delete(k);
                changed = true;
            }
        }
        for (const [ip, f] of this.fails) if (now - f.first > FAIL_WINDOW) this.fails.delete(ip);
        if (changed) this.saveSessions();
    }

    // ---------- answers ----------

    send(req, res, status, type, body, cache) {
        res.writeHead(status, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body), ...(cache ? { 'Cache-Control': cache } : {}) });
        res.end(req.method === 'HEAD' ? undefined : body);
    }
    json(res, status, obj) {
        const body = JSON.stringify(obj);
        res.writeHead(status, { 'Content-Type': TYPES['.json'], 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) });
        res.end(body);
    }
    redirect(res, to, status = 302) {
        res.writeHead(status, { Location: to, 'Cache-Control': 'no-store' });
        res.end();
    }
    fail(res, status, text) {
        if (res.headersSent) return res.end();
        res.writeHead(status, { 'Content-Type': TYPES['.txt'], 'Cache-Control': 'no-store' });
        res.end(text);
    }

    loginPage(req, res, url, error, status = 200, user = '') {
        const next = url.searchParams.get('next') || '';
        const html = loginHtml(error, next.startsWith('/') && !next.startsWith('//') ? next : '/', user);
        res.writeHead(status, {
            'Content-Type': TYPES['.html'],
            'Cache-Control': 'no-store',
            // the login is not shown inside other sites' frames
            'X-Frame-Options': 'DENY',
            'Content-Security-Policy': "default-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'",
        });
        res.end(req.method === 'HEAD' ? undefined : html);
    }
}

/**
 * The entry the own proxy added to an X-Forwarded-… header: the last one. Many proxies
 * (Nginx Proxy Manager, Traefik, Caddy, nginx with $proxy_add_x_forwarded_for) append to
 * what the client sent – the first entries can be made up, the last one is the proxy's.
 */
function lastForwarded(header) {
    const list = String(Array.isArray(header) ? header.join(',') : header || '')
        .split(',')
        .map(x => x.trim())
        .filter(Boolean);
    return list.length ? list[list.length - 1] : '';
}

function hash(token) {
    return crypto.createHash('sha256').update(token).digest('hex');
}

function cookieOf(req) {
    const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]+)`).exec(req.headers.cookie || '');
    return m ? m[1] : null;
}

function readBody(req, max) {
    return new Promise((resolve, reject) => {
        let size = 0;
        const chunks = [];
        req.on('data', c => {
            size += c.length;
            if (size > max) {
                reject(new Error('zu groß'));
                req.destroy();
            } else chunks.push(c);
        });
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        req.on('error', reject);
    });
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function loginHtml(error, next, user = '') {
    return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#3b74e8">
<title>vis-3d – Anmelden</title>
<link rel="icon" href="/icons/logo.svg">
<link rel="manifest" href="/manifest.webmanifest">
<style>
:root { color-scheme: light dark; --bg: #eef1f6; --card: #fff; --text: #1d2330; --muted: #6b7280; --border: #d8dee9; --accent: #3b74e8; }
@media (prefers-color-scheme: dark) { :root { --bg: #15171c; --card: #1f232b; --text: #e7eaf0; --muted: #9aa3b2; --border: #343a46; } }
* { box-sizing: border-box; }
body { margin: 0; min-height: 100dvh; display: grid; place-items: center; background: var(--bg); color: var(--text); font: 16px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; padding: 16px; }
form { width: min(360px, 100%); background: var(--card); border: 1px solid var(--border); border-radius: 16px; padding: 28px 24px; box-shadow: 0 12px 40px rgba(0,0,0,.12); display: flex; flex-direction: column; gap: 14px; }
.head { display: flex; align-items: center; gap: 12px; margin-bottom: 4px; }
.head img { width: 48px; height: 48px; }
h1 { font-size: 20px; margin: 0; }
.head span { color: var(--muted); font-size: 13px; }
label { display: flex; flex-direction: column; gap: 6px; font-size: 14px; color: var(--muted); }
input { font: inherit; color: var(--text); background: transparent; border: 1px solid var(--border); border-radius: 10px; padding: 11px 12px; }
input:focus { outline: 2px solid var(--accent); outline-offset: 1px; border-color: transparent; }
button { font: inherit; font-weight: 600; color: #fff; background: var(--accent); border: none; border-radius: 10px; padding: 12px; cursor: pointer; margin-top: 4px; }
.error { color: #d9534f; font-size: 14px; }
</style>
</head>
<body>
<form method="post" action="/login">
  <div class="head"><img src="/icons/logo.svg" alt=""><div><h1>vis-3d</h1><span>Bitte anmelden</span></div></div>
  ${error ? `<div class="error" role="alert">${esc(error)}</div>` : ''}
  <label>Benutzer<input name="user" autocomplete="username" autocapitalize="none" required ${user ? `value="${esc(user)}"` : 'autofocus'}></label>
  <label>Passwort<input name="password" type="password" autocomplete="current-password" required ${user ? 'autofocus' : ''}></label>
  <input type="hidden" name="next" value="${esc(next)}">
  <button type="submit">Anmelden</button>
</form>
</body>
</html>`;
}

module.exports = { WebServer, COOKIE, lastForwarded };
