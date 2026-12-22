'use strict';
/**
 * Web Push of the vis-3d adapter: every phone, tablet or computer that switched push
 * on in vis-3d's bell gets the notifications from the operating system – also when
 * vis-3d is closed. The VAPID keys and the devices are kept in the instance's data
 * folder on the ioBroker server (iobroker-data/vis-3d.0/), not in the file storage
 * the browsers can read.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const webpush = require('web-push');

const SUBJECT = 'https://github.com/schgucke87/iobroker.vis-3d';
const LEVEL_RANK = { info: 0, warn: 1, alarm: 2 };
/** Push services accept about 4 KB. */
const MAX_TEXT = 1000;

class Push {
    /**
     * @param adapter  the vis-3d adapter
     * @param dataDir  folder for keys and devices (utils.getAbsoluteInstanceDataDir)
     */
    constructor(adapter, dataDir) {
        this.adapter = adapter;
        this.dir = dataDir;
        this.keys = null;
        this.devices = [];
    }

    get keyFile() {
        return path.join(this.dir, 'push-keys.json');
    }
    get deviceFile() {
        return path.join(this.dir, 'push-devices.json');
    }

    async init() {
        fs.mkdirSync(this.dir, { recursive: true });
        this.keys = readJson(this.keyFile);
        if (!this.keys?.publicKey || !this.keys?.privateKey) {
            this.keys = webpush.generateVAPIDKeys();
            writeJson(this.keyFile, this.keys);
            this.adapter.log.info('Push: neue Schlüssel erzeugt');
        }
        const list = readJson(this.deviceFile);
        this.devices = Array.isArray(list) ? list.filter(validDevice) : [];
        await this.publish();
    }

    get publicKey() {
        return this.keys?.publicKey;
    }

    save() {
        writeJson(this.deviceFile, this.devices);
        return this.publish();
    }

    /** Number of devices as a datapoint (for overview and scripts). */
    async publish() {
        await this.adapter.setStateAsync('push.devices', this.devices.length, true);
    }

    /** Signs up a device (again): { subscription, name?, minLevel? }. */
    async subscribe(msg) {
        const sub = msg?.subscription;
        if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint) || typeof sub.keys?.p256dh !== 'string' || typeof sub.keys?.auth !== 'string') {
            throw new Error('Ungültige Push-Anmeldung');
        }
        const id = deviceId(sub.endpoint);
        const old = this.devices.find(d => d.id === id);
        const device = {
            id,
            name: String(msg.name ?? old?.name ?? 'Gerät').slice(0, 60),
            minLevel: LEVEL_RANK[msg.minLevel] !== undefined ? msg.minLevel : (old?.minLevel ?? 'info'),
            created: old?.created ?? Date.now(),
            subscription: { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } },
        };
        this.devices = [...this.devices.filter(d => d.id !== id), device];
        await this.save();
        if (!old) this.adapter.log.info(`Push: ${device.name} angemeldet`);
        return { result: 'ok', id };
    }

    async unsubscribe(msg) {
        const id = msg?.id ?? (msg?.endpoint ? deviceId(msg.endpoint) : undefined);
        const before = this.devices.length;
        this.devices = this.devices.filter(d => d.id !== id);
        if (this.devices.length !== before) await this.save();
        return { result: this.devices.length !== before ? 'ok' : 'unknown' };
    }

    /** The devices without their keys (for the settings). */
    list() {
        return this.devices.map(d => ({ id: d.id, name: d.name, minLevel: d.minLevel, created: d.created, service: hostOf(d.subscription.endpoint) }));
    }

    /** Sends a message (as stored in the list) to every device that wants its level. */
    async send(entry, only) {
        const targets = this.devices.filter(d => (only ? d.id === only : LEVEL_RANK[entry.level ?? 'info'] >= LEVEL_RANK[d.minLevel ?? 'info']));
        if (!targets.length || !this.keys) return { sent: 0, failed: 0 };
        const payload = JSON.stringify(pushPayload(entry));
        let sent = 0;
        let failed = 0;
        const gone = [];
        await Promise.all(
            targets.map(async d => {
                try {
                    await webpush.sendNotification(d.subscription, payload, {
                        vapidDetails: { subject: SUBJECT, publicKey: this.keys.publicKey, privateKey: this.keys.privateKey },
                        TTL: 24 * 3600,
                        urgency: entry.level === 'alarm' ? 'high' : 'normal',
                        timeout: 15000,
                    });
                    sent++;
                } catch (e) {
                    failed++;
                    // the device signed off (app removed, permission taken back)
                    if (e?.statusCode === 404 || e?.statusCode === 410) gone.push(d);
                    else this.adapter.log.warn(`Push an ${d.name} (${hostOf(d.subscription.endpoint)}): ${e?.statusCode ? `HTTP ${e.statusCode} ` : ''}${e?.body || e?.message || e}`);
                }
            }),
        );
        if (gone.length) {
            this.devices = this.devices.filter(d => !gone.includes(d));
            await this.save();
            for (const d of gone) this.adapter.log.info(`Push: ${d.name} ist nicht mehr angemeldet – entfernt`);
        }
        return { sent, failed };
    }
}

/** What the service worker shows (sw.js): short, without big data. */
function pushPayload(e) {
    const icon = e.icon ? `${e.icon} ` : '';
    const out = {
        id: e.id,
        title: `${icon}${e.title || (e.level === 'alarm' ? 'Alarm' : e.level === 'warn' ? 'Warnung' : 'vis-3d')}`.slice(0, 120),
        body: (e.text || (e.video ? '🎬 Video' : '')).slice(0, MAX_TEXT),
        level: e.level || 'info',
        ts: e.ts,
    };
    // pictures by address (the device loads them); data: addresses are too big for a push
    if (typeof e.image === 'string' && !e.image.startsWith('data:')) out.image = e.image;
    if (typeof e.url === 'string') out.url = e.url;
    // quick actions as buttons of the notification (Android and desktop show two)
    if (Array.isArray(e.actions) && e.actions.length && !e.done) out.actions = e.actions.slice(0, 2).map((a, i) => ({ action: String(i), title: `${a.icon ? `${a.icon} ` : ''}${a.label}` }));
    return out;
}

function deviceId(endpoint) {
    return crypto.createHash('sha256').update(endpoint).digest('hex').slice(0, 16);
}

function hostOf(url) {
    try {
        return new URL(url).host;
    } catch {
        return '?';
    }
}

function validDevice(d) {
    return d && typeof d.id === 'string' && d.subscription && typeof d.subscription.endpoint === 'string';
}

function readJson(file) {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
        return null;
    }
}

function writeJson(file, data) {
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, file);
}

module.exports = { Push, pushPayload, deviceId, LEVEL_RANK };
