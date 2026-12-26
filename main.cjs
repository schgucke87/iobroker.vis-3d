'use strict';
/**
 * vis-3d adapter process. The visualisation itself runs in the browser (served by
 * the web adapter from www/); this process only takes notifications:
 *
 *   sendTo('vis-3d.0', 'notify', { title, text, level, icon, url, image, video }, res => …)
 *   sendTo('vis-3d.0', 'notify', 'Nur ein Text')
 *   sendTo('vis-3d.0', 'notify', { …, actions: [{ label: 'Haustür öffnen', stateId: '…', value: true }] })
 *   sendTo('vis-3d.0', 'clear')
 *   setState('vis-3d.0.notifications.enabled', false)   – switches all notifications off
 *   setState('vis-3d.0.notifications.send', 'Text' | '{"title":"…","image":"…"}')
 *
 * Pictures and videos (a file on this server, a Buffer, base64, an http(s) address or a
 * camera of the cameras adapter) are copied into the instance's file storage, where the
 * browser loads them from the web adapter; they are deleted when their message drops out.
 *
 * Every message also goes out as Web Push to the devices that switched push on in
 * vis-3d (lib/push.cjs). It also watches the system status (lib/statusWatcher.cjs) and sends its problems as
 * notifications, also when no vis-3d screen is open.
 *
 * Optionally it serves the app itself on its own port, with a login (lib/webServer.cjs) –
 * for a reverse proxy without the proxy's login.
 */
const fs = require('node:fs');
const crypto = require('node:crypto');
const utils = require('@iobroker/adapter-core');
const N = require('./lib/notifications.cjs');
const { StatusWatcher } = require('./lib/statusWatcher.cjs');
const { Push, deviceId } = require('./lib/push.cjs');
const { WebServer } = require('./lib/webServer.cjs');
const { removeAppFiles, restoreAppFiles, serveMode } = require('./lib/webFiles.cjs');

/** The list written by the helper script of vis-3d 0.75.0 (taken over once). */
const HELPER_LIST = '0_userdata.0.vis3d.notifications';

class Vis3d extends utils.Adapter {
    constructor(options = {}) {
        super({ ...options, name: 'vis-3d' });
        /** One change of the list at a time. */
        this.queue = Promise.resolve();
        /** The list as last written (see change). */
        this.current = null;
        /** Notifications on (vis-3d.0.notifications.enabled). */
        this.enabled = true;
        /** Messages sent with a "dedupe" key (e.g. by every screen showing the system status): sent once. */
        this.sent = { start: 0, keys: [] };
        this.on('ready', () => this.onReady());
        this.on('message', obj => this.onMessage(obj));
        this.on('stateChange', (id, state) => this.onStateChange(id, state));
        this.on('unload', cb => this.onUnload(cb));
        // the own web server's socket: changes to the browsers that subscribed them
        this.on('objectChange', (id, obj) => this.web?.io?.publishAll('objectChange', id, obj));
        this.on('fileChange', (id, fileName, size) => this.web?.io?.publishFileAll(id, fileName, size));
        this.on('log', obj => this.web?.io?.sendLog(obj));
    }

    get listId() {
        return 'notifications.list';
    }

    async onReady() {
        await this.ensureObjects();
        await this.subscribeStatesAsync('notifications.*');
        await this.takeOverHelperList().catch(e => this.log.warn(`Übernahme der alten Benachrichtigungen: ${e.message ?? e}`));
        this.push = new Push(this, utils.getAbsoluteInstanceDataDir(this));
        await this.push.init().catch(e => {
            this.log.warn(`Push nicht verfügbar: ${e.message ?? e}`);
            this.push = null;
        });
        this.watcher = new StatusWatcher(this, msg => this.notify(msg));
        await this.watcher.start().catch(e => this.log.warn(`Systemstatus: ${e.message ?? e}`));
        await this.setupServing().catch(e => this.log.warn(`Webserver: ${e.message ?? e}`));
        this.log.info('bereit – Benachrichtigungen mit sendTo(\'' + this.namespace + '\', \'notify\', …)');
    }

    async ensureObjects() {
        await this.setObjectNotExistsAsync('notifications', { type: 'channel', common: { name: { en: 'Notifications', de: 'Benachrichtigungen' } }, native: {} });
        await this.setObjectNotExistsAsync('notifications.list', {
            type: 'state',
            common: { name: { en: 'Notifications (newest first)', de: 'Benachrichtigungen (neueste zuerst)' }, type: 'string', role: 'json', read: true, write: true, def: '[]' },
            native: {},
        });
        await this.setObjectNotExistsAsync('notifications.send', {
            type: 'state',
            common: { name: { en: 'Send a notification (text or JSON)', de: 'Benachrichtigung senden (Text oder JSON)' }, type: 'string', role: 'text', read: true, write: true, def: '' },
            native: {},
        });
        await this.setObjectNotExistsAsync('notifications.clear', {
            type: 'state',
            common: { name: { en: 'Delete all notifications', de: 'Alle Benachrichtigungen löschen' }, type: 'boolean', role: 'button', read: false, write: true },
            native: {},
        });
        await this.setObjectNotExistsAsync('notifications.enabled', {
            type: 'state',
            common: { name: { en: 'Notifications on', de: 'Benachrichtigungen an' }, type: 'boolean', role: 'switch.enable', read: true, write: true, def: true },
            native: {},
        });
        await this.setObjectNotExistsAsync('notifications.action', {
            type: 'state',
            common: {
                name: { en: 'Last quick action used (JSON)', de: 'Zuletzt benutzte Schnellaktion (JSON)' },
                type: 'string',
                role: 'json',
                read: true,
                write: false,
                def: '',
            },
            native: {},
        });
        await this.setObjectNotExistsAsync('notifications.sent', {
            type: 'state',
            common: { name: { en: 'Keys of notifications sent once', de: 'Schlüssel einmalig gesendeter Benachrichtigungen' }, type: 'string', role: 'json', read: true, write: false, def: '' },
            native: {},
        });
        await this.setObjectNotExistsAsync('info', { type: 'channel', common: { name: { en: 'Information', de: 'Information' } }, native: {} });
        await this.setObjectNotExistsAsync('info.connected', {
            type: 'state',
            common: { name: { en: 'Browsers connected to the own web server', de: 'Mit dem eigenen Webserver verbundene Browser' }, type: 'string', role: 'info.clients', read: true, write: false, def: '' },
            native: {},
        });
        await this.setObjectNotExistsAsync('push', { type: 'channel', common: { name: { en: 'Push to devices', de: 'Push an Geräte' } }, native: {} });
        await this.setObjectNotExistsAsync('push.devices', {
            type: 'state',
            common: { name: { en: 'Devices with push', de: 'Geräte mit Push' }, type: 'number', role: 'value', read: true, write: false, def: 0 },
            native: {},
        });
        const list = await this.getStateAsync(this.listId);
        if (!list) await this.setStateAsync(this.listId, '[]', true);
        const on = await this.getStateAsync('notifications.enabled');
        if (!on || on.val === null) await this.setStateAsync('notifications.enabled', true, true);
        this.enabled = on?.val !== false;
        this.sent = N.parseSent((await this.getStateAsync('notifications.sent'))?.val);
        // problems that began before the first start are not sent afterwards (no flood when switching on)
        if (!this.sent.start) {
            this.sent.start = Date.now();
            await this.saveSent();
        }
    }

    /** vis-3d 0.75.0 kept the list with a helper script: its messages come along once. */
    async takeOverHelperList() {
        const obj = await this.getObjectAsync(this.listId);
        if (obj?.native?.helperChecked) return;
        const old = await this.getForeignStateAsync(HELPER_LIST);
        const oldList = N.parseList(old?.val);
        if (oldList.length) {
            await this.change(list => {
                const ids = new Set(list.map(e => e.id));
                return [...list, ...oldList.filter(e => !ids.has(e.id))];
            });
            this.log.info(`${oldList.length} Benachrichtigungen aus ${HELPER_LIST} übernommen – das globale Hilfsskript wird nicht mehr gebraucht`);
        }
        await this.extendObjectAsync(this.listId, { native: { helperChecked: true } });
    }

    /**
     * Changes the list (one at a time); files of messages that drop out are deleted.
     * The list as last written is kept here: when it is changed from outside, the
     * datapoint already holds the new one, and the files of the old one must be known.
     */
    change(fn) {
        const run = async () => {
            if (!this.current) this.current = N.parseList((await this.getStateAsync(this.listId))?.val);
            const before = this.current;
            const { list, removed } = N.trimList(fn(before), this.namespace);
            this.current = list;
            await this.setStateAsync(this.listId, JSON.stringify(list), true);
            for (const f of new Set([...removed, ...N.orphanFiles(before, list, this.namespace)])) await this.deleteMedia(f);
            return list;
        };
        const p = this.queue.then(run, run);
        this.queue = p.catch(() => undefined);
        return p;
    }

    async deleteMedia(file) {
        try {
            await this.delFileAsync(this.namespace, file);
        } catch (e) {
            this.log.debug(`${file} nicht gelöscht: ${e.message ?? e}`);
        }
    }

    /** Stores a message; returns its id and what went wrong with its media (the text arrives anyway). */
    async notify(raw) {
        if (!this.enabled) return { result: 'off' };
        const { message, media, dedupe, since } = N.normalizeMessage(raw);
        if (dedupe) {
            const seen = N.markSent(this.sent, dedupe, since);
            if (seen === 'duplicate') return { result: seen };
            if (seen === 'old') {
                await this.saveSent();
                return { result: seen };
            }
        }
        const id = N.newId();
        const entry = { id, ts: Date.now(), ...message };
        const warnings = [];
        for (const [kind, src] of Object.entries(media)) {
            try {
                entry[kind] = await this.storeMedia(id, kind, src);
            } catch (e) {
                warnings.push(`${kind === 'image' ? 'Bild' : 'Video'}: ${e.message ?? e}`);
            }
        }
        if (!entry.title && !entry.text && !entry.image && !entry.video) {
            throw new Error(warnings.length ? warnings.join('; ') : 'Leere Benachrichtigung (kein Text, Bild oder Video)');
        }
        await this.change(list => [entry, ...list]);
        if (dedupe) await this.saveSent();
        // to the phones and tablets (in the background: the answer does not wait for the push services)
        if (this.push) void this.push.send(entry).catch(e => this.log.warn(`Push: ${e.message ?? e}`));
        for (const w of warnings) this.log.warn(`Benachrichtigung ${entry.title || entry.text || id}: ${w}`);
        return { result: 'ok', id, ...(warnings.length ? { warnings } : {}) };
    }

    /** Copies a picture/video into the file storage; returns the address the browser loads it from. */
    async storeMedia(id, kind, src) {
        const { data, mime, name } = await this.loadMedia(src);
        if (!data?.length) throw new Error('leer');
        if (data.length > N.MAX_MEDIA) throw new Error(`zu groß (${Math.round(data.length / 1048576)} MB, höchstens ${N.MAX_MEDIA / 1048576} MB)`);
        const file = `${N.MEDIA_DIR}/${id}-${kind}.${N.mediaExt(kind, { mime, name, data })}`;
        await this.writeFileAsync(this.namespace, file, data);
        return `/${this.namespace}/${file}`;
    }

    async loadMedia(src) {
        switch (src.kind) {
            case 'buffer':
                return { data: src.data, mime: src.mime };
            case 'file': {
                if (!fs.existsSync(src.path)) throw new Error(`Datei nicht gefunden: ${src.path}`);
                const stat = await fs.promises.stat(src.path);
                if (!stat.isFile()) throw new Error(`keine Datei: ${src.path}`);
                if (stat.size > N.MAX_MEDIA) throw new Error(`zu groß (${Math.round(stat.size / 1048576)} MB)`);
                return { data: await fs.promises.readFile(src.path), name: src.path };
            }
            case 'url': {
                if (typeof fetch !== 'function') throw new Error('Herunterladen braucht Node.js 18 oder neuer');
                const res = await fetch(src.url, { signal: AbortSignal.timeout(20000), redirect: 'follow' });
                if (!res.ok) throw new Error(`${src.url}: HTTP ${res.status}`);
                const len = Number(res.headers.get('content-length'));
                if (len > N.MAX_MEDIA) throw new Error(`zu groß (${Math.round(len / 1048576)} MB)`);
                return { data: Buffer.from(await res.arrayBuffer()), mime: res.headers.get('content-type') ?? undefined, name: new URL(src.url).pathname };
            }
            case 'camera': {
                const res = await this.sendToAsync(src.instance, 'image', { name: src.name, noCache: true }, { timeout: 15000 });
                if (!res || res.error || !res.data) throw new Error(`${src.instance}.${src.name}: ${res?.error ? (typeof res.error === 'string' ? res.error : JSON.stringify(res.error)) : 'kein Bild'}`);
                return { data: Buffer.from(res.data, 'base64'), mime: res.contentType || 'image/jpeg' };
            }
            default:
                throw new Error('unbekannte Quelle');
        }
    }

    /**
     * A quick action of a message (from vis-3d: list, pop-up or push): sets the datapoint the
     * script gave – only that one – and reports it in notifications.action; once per message.
     */
    async runAction(msg) {
        const id = msg?.id;
        const index = Number(msg?.action);
        let result = null;
        await this.change(list => {
            const entry = list.find(e => e.id === id);
            const why = N.actionBlocked(entry, index);
            if (why) {
                result = { error: why };
                return list;
            }
            const a = entry.actions[index];
            result = { result: 'ok', entry, action: a };
            return list.map(e => (e.id === id ? { ...e, done: { action: index, label: a.label, ts: Date.now(), ...(msg.device ? { by: String(msg.device).slice(0, 60) } : {}) } } : e));
        });
        if (result.error) return result;
        const { entry, action } = result;
        if (action.stateId) await this.setForeignStateAsync(action.stateId, action.value, false);
        await this.setStateAsync(
            'notifications.action',
            JSON.stringify({ id, action: index, actionId: action.id, label: action.label, title: entry.title, stateId: action.stateId, device: msg.device, ts: Date.now() }),
            true,
        );
        this.log.info(`Schnellaktion „${action.label}“ (${entry.title || entry.text || id})${action.stateId ? ` → ${action.stateId} = ${JSON.stringify(action.value)}` : ''}${msg.device ? ` von ${msg.device}` : ''}`);
        return { result: 'ok' };
    }

    async saveSent() {
        await this.setStateAsync('notifications.sent', JSON.stringify(this.sent), true);
    }

    async clear() {
        await this.change(() => []);
        return { result: 'ok' };
    }

    async onMessage(obj) {
        if (!obj || typeof obj !== 'object' || !obj.command) return;
        let res;
        try {
            if (obj.command === 'notify' || obj.command === 'send') res = await this.notify(obj.message);
            else if (obj.command === 'clear') res = await this.clear();
            else if (obj.command === 'action') res = await this.runAction(obj.message);
            else if (obj.command === 'im') {
                // an instance message to a browser on the own web server's socket
                this.web?.io?.publishInstanceMessageAll(obj.from, obj.message?.m, obj.message?.s, obj.message?.d);
                return;
            }
            else if (obj.command.startsWith('push')) res = await this.onPushCommand(obj.command, obj.message);
            else res = { error: `Unbekannter Befehl "${obj.command}" (notify, clear)` };
        } catch (e) {
            res = { error: e.message ?? String(e) };
            this.log.warn(`sendTo ${obj.command}: ${res.error}`);
        }
        if (obj.callback) this.sendTo(obj.from, obj.command, res, obj.callback);
    }

    /**
     * Where vis-3d is served (instance settings): the web adapter (/vis-3d/), the own web
     * server, or both. With the own server alone the app files leave the web adapter – but only
     * once that server runs, so vis-3d never becomes unreachable through a wrong setting.
     */
    async setupServing() {
        const mode = serveMode(this.config);
        const own = mode !== 'web' && (await this.startWeb());
        if (mode === 'own' && own) {
            const n = await removeAppFiles(this);
            if (n) this.log.info(`vis-3d nur über den eigenen Webserver: ${n} Dateien aus dem Web-Adapter (/vis-3d/) entfernt`);
        } else {
            if (mode === 'own') this.log.warn('Eigener Webserver läuft nicht – vis-3d bleibt über den Web-Adapter (/vis-3d/) erreichbar');
            const n = await restoreAppFiles(this, `${__dirname}/www`);
            if (n) this.log.info(`vis-3d wieder über den Web-Adapter (/vis-3d/) erreichbar: ${n} Dateien angelegt`);
        }
    }

    /** The own web server (instance settings): the app, a login and the ioBroker socket on its own port; true when it runs. */
    async startWeb() {
        const c = this.config;
        if (c.auth !== false && (!c.username || !c.password)) {
            this.log.error('Webserver: Benutzer und Passwort fehlen (Einstellungen der Instanz) – nicht gestartet');
            return false;
        }
        let certificates;
        if (c.secure) {
            try {
                const [certs] = await this.getCertificatesAsync();
                certificates = certs;
            } catch (e) {
                this.log.error(`Webserver: HTTPS-Zertifikate nicht lesbar (${e.message ?? e}) – nicht gestartet`);
                return false;
            }
        }
        const { SocketWS } = require('@iobroker/ws-server-library');
        const { SocketIO } = require('@iobroker/ws-server');
        const socketIoJs = fs.readFileSync(require.resolve('@iobroker/ws-server-library/socket.io.js'));
        const server = new WebServer(this, { wwwDir: `${__dirname}/www`, dataDir: utils.getAbsoluteInstanceDataDir(this), socketIoJs, certificates });
        try {
            await server.start();
        } catch (e) {
            this.log.error(`Webserver: Port ${c.port} nicht nutzbar (${e.code === 'EADDRINUSE' ? 'schon belegt' : (e.message ?? e)})`);
            return false;
        }
        // the socket of the ioBroker web adapters, with the rights of the chosen ioBroker user;
        // it only gets the upgrades the web server let through (login, same origin)
        const io = new SocketWS(
            {
                ttl: 3600,
                port: Number(c.port),
                secure: !!c.secure,
                auth: false,
                crossDomain: false,
                forceWebSockets: true,
                defaultUser: c.defaultUser || 'admin',
                language: 'de',
                secret: crypto.randomBytes(24).toString('hex'),
            },
            this,
        );
        io.start(server.gate, SocketIO, {});
        this.web = { server, io };
        const where = `${c.secure ? 'https' : 'http'}://${!c.bind || c.bind === '0.0.0.0' ? '<ip>' : c.bind}:${c.port}/`;
        this.log.info(`Webserver: ${where}${c.auth === false ? ' (ohne Anmeldung)' : ''}`);
        if (c.auth === false) this.log.warn('Webserver: ohne Anmeldung – nur im eigenen Netz verwenden, nicht nach außen freigeben');
        return true;
    }

    /** Devices signing up for push (from vis-3d's bell). */
    async onPushCommand(command, msg) {
        if (!this.push) return { error: 'Push ist auf diesem ioBroker nicht verfügbar (siehe Log)' };
        switch (command) {
            case 'pushKey':
                return { publicKey: this.push.publicKey };
            case 'pushSubscribe':
                return this.push.subscribe(msg);
            case 'pushUnsubscribe':
                return this.push.unsubscribe(msg);
            case 'pushList':
                return { devices: this.push.list() };
            case 'pushTest': {
                const id = msg?.id ?? (msg?.endpoint ? deviceId(msg.endpoint) : undefined);
                if (!id) return { error: 'Welches Gerät? (id oder endpoint)' };
                const r = await this.push.send({ id: `test${Date.now()}`, ts: Date.now(), title: 'vis-3d', text: 'Push funktioniert ✓', icon: '🔔' }, id);
                return r.sent ? { result: 'ok' } : { error: r.failed ? 'Der Push-Dienst hat die Nachricht abgelehnt (siehe Log)' : 'Gerät nicht angemeldet' };
            }
            default:
                return { error: `Unbekannter Befehl "${command}"` };
        }
    }

    async onStateChange(id, state) {
        this.web?.io?.publishAll('stateChange', id, state);
        // a datapoint the system status watches
        if (!id.startsWith(`${this.namespace}.`)) {
            this.watcher?.onStateChange(id, state);
            return;
        }
        if (!state || state.ack) return;
        const own = id.slice(this.namespace.length + 1);
        try {
            if (own === 'notifications.send') {
                if (state.val === null || state.val === '') return;
                const res = await this.notify(state.val);
                await this.setStateAsync('notifications.send', { val: state.val, ack: true, q: res.warnings ? 0x40 : 0 });
            } else if (own === 'notifications.enabled') {
                this.enabled = state.val !== false;
                await this.setStateAsync('notifications.enabled', this.enabled, true);
                this.log.info(`Benachrichtigungen ${this.enabled ? 'an' : 'aus'}`);
            } else if (own === 'notifications.clear') {
                if (state.val) await this.clear();
            } else if (own === this.listId) {
                // changed from outside (e.g. emptied in vis-3d): taken as it is, files of removed messages deleted
                const wanted = N.parseList(state.val);
                await this.change(() => wanted);
            }
        } catch (e) {
            this.log.warn(`${own}: ${e.message ?? e}`);
        }
    }

    onUnload(cb) {
        try {
            this.watcher?.stop();
            this.web?.io?.close();
            this.web?.server.stop();
        } finally {
            cb();
        }
    }
}

if (require.main !== module) {
    // compact mode
    module.exports = options => new Vis3d(options);
} else {
    new Vis3d();
}
