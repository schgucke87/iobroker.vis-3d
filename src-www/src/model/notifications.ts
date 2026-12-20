/**
 * Notifications sent from ioBroker scripts. The list lives in one datapoint
 * (JSON array, newest first), kept by a small helper script in the javascript
 * adapter (vis-3d itself has no server process): it adds a message, copies
 * pictures and videos from the server's disk into the file storage and drops
 * the oldest ones. vis-3d shows the list behind a bell.
 */

export type NotificationLevel = 'info' | 'warn' | 'alarm';

export interface Notification {
    id: string;
    /** Sent at (ms). */
    ts: number;
    title?: string;
    text?: string;
    level?: NotificationLevel;
    /** Own symbol (emoji) instead of the level's. */
    icon?: string;
    /** Picture / video: a web address or a path on the ioBroker web server ("/0_userdata.0/vis3d/…"). */
    image?: string;
    video?: string;
    /** A link opened from the message. */
    url?: string;
}

export interface NotificationSettings {
    /** Off: no bell. */
    enabled?: boolean;
    /** The datapoint with the list (default DEFAULT_NOTIFY_ID). */
    stateId?: string;
    /** How many messages the bell lists (default 20). */
    keep?: number;
    /** New messages pop up for a moment (default on). */
    toast?: boolean;
}

export const DEFAULT_NOTIFY_ID = '0_userdata.0.vis3d.notifications';
export const DEFAULT_NOTIFY_KEEP = 20;
/** Most messages the helper script keeps (the bell shows up to this many). */
export const MAX_NOTIFY_KEEP = 100;

export const NOTIFY_LEVELS: Record<NotificationLevel, { icon: string; label: string }> = {
    info: { icon: 'ℹ️', label: 'Info' },
    warn: { icon: '⚠️', label: 'Warnung' },
    alarm: { icon: '🚨', label: 'Alarm' },
};

export const notifyStateId = (s: NotificationSettings | undefined) => s?.stateId?.trim() || DEFAULT_NOTIFY_ID;
export const notifyKeep = (s: NotificationSettings | undefined) => Math.max(1, Math.min(MAX_NOTIFY_KEEP, Math.round(s?.keep ?? DEFAULT_NOTIFY_KEEP)));

const str = (v: unknown, max = 2000) => (typeof v === 'string' && v.trim() ? v.slice(0, max) : undefined);

/**
 * Only addresses the browser may load: http(s), pictures/videos as data, and paths
 * on this web server – nothing like "javascript:".
 */
export function safeMediaUrl(v: unknown, kind: 'image' | 'video' | 'link'): string | undefined {
    const s = str(v, 5_000_000)?.trim();
    if (!s) return undefined;
    if (/^https?:\/\//i.test(s)) return s;
    if (kind !== 'link' && new RegExp(`^data:${kind}/[a-z0-9.+-]+[;,]`, 'i').test(s)) return s;
    if (s.startsWith('/') && !s.startsWith('//')) return s;
    return undefined;
}

/** The messages of the datapoint's value, newest first; anything unreadable is left out. */
export function parseNotifications(raw: unknown): Notification[] {
    let arr: unknown = raw;
    if (typeof raw === 'string') {
        try {
            arr = JSON.parse(raw);
        } catch {
            return [];
        }
    }
    if (!Array.isArray(arr)) return [];
    const out: Notification[] = [];
    for (const e of arr) {
        if (!e || typeof e !== 'object') continue;
        const o = e as Record<string, unknown>;
        const ts = typeof o.ts === 'number' && Number.isFinite(o.ts) ? o.ts : undefined;
        if (ts === undefined) continue;
        const n: Notification = { id: str(o.id, 100) ?? String(ts), ts };
        const title = str(o.title, 200);
        const text = str(o.text);
        if (title) n.title = title;
        if (text) n.text = text;
        if (o.level === 'warn' || o.level === 'alarm' || o.level === 'info') n.level = o.level;
        const icon = str(o.icon, 16);
        if (icon) n.icon = icon;
        const image = safeMediaUrl(o.image, 'image');
        const video = safeMediaUrl(o.video, 'video');
        const url = safeMediaUrl(o.url, 'link');
        if (image) n.image = image;
        if (video) n.video = video;
        if (url) n.url = url;
        if (!n.title && !n.text && !n.image && !n.video) continue;
        out.push(n);
    }
    return out.sort((a, b) => b.ts - a.ts);
}

/** Messages newer than the last look at the bell. */
export const unreadCount = (list: Notification[], seen: number) => list.filter(n => n.ts > seen).length;

/** "gerade eben", "vor 5 Min.", "vor 3 Std.", "gestern 18:05", "12.12. 08:30" */
export function notifyTime(ts: number, now = Date.now()): string {
    const min = Math.floor((now - ts) / 60000);
    if (min < 1) return 'gerade eben';
    if (min < 60) return `vor ${min} Min.`;
    const d = new Date(ts);
    const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const today = new Date(now);
    const yesterday = new Date(now - 86400000);
    if (d.toDateString() === today.toDateString()) return `vor ${Math.floor(min / 60)} Std.`;
    if (d.toDateString() === yesterday.toDateString()) return `gestern ${hm}`;
    return `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear() !== today.getFullYear() ? d.getFullYear() : ''} ${hm}`;
}

/** The helper script for the javascript adapter (global script), with the datapoint filled in. */
export function notifyScript(stateId = DEFAULT_NOTIFY_ID): string {
    return `// vis-3d Benachrichtigungen – als GLOBALES Skript im JavaScript-Adapter anlegen.
// Danach in jedem Skript:
//   vis3dNotify('Waschmaschine ist fertig');
//   vis3dNotify({ title: 'Haustür', text: 'Es hat geklingelt', level: 'warn', image: '/opt/iobroker/snap.jpg' });
// image / video: Datei auf dem ioBroker-Server, Buffer oder Web-Adresse. level: 'info' | 'warn' | 'alarm'
const VIS3D_NOTIFY_ID = '${stateId}';
const VIS3D_NOTIFY_KEEP = ${MAX_NOTIFY_KEEP};
const VIS3D_FILES = '0_userdata.0'; // pictures and videos: its file storage, served by the web adapter
let vis3dQueue = Promise.resolve();
let vis3dReady = false;

function vis3dNotify(msg) {
    vis3dQueue = vis3dQueue.then(() => vis3dSend(msg)).catch(e => log('vis3dNotify: ' + e, 'warn'));
    return vis3dQueue;
}

async function vis3dSend(msg) {
    const fs = require('fs');
    if (typeof msg !== 'object' || msg === null || Buffer.isBuffer(msg)) msg = { text: String(msg) };
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const out = { id, ts: Date.now() };
    for (const k of ['title', 'text', 'level', 'icon', 'url']) if (msg[k] !== undefined) out[k] = String(msg[k]);
    for (const k of ['image', 'video']) {
        const src = msg[k];
        if (!src) continue;
        if (!Buffer.isBuffer(src) && !fs.existsSync(String(src))) {
            out[k] = String(src); // a web address
            continue;
        }
        // a file on the server: into the file storage, where the browser can load it
        const data = Buffer.isBuffer(src) ? src : fs.readFileSync(String(src));
        const ext = Buffer.isBuffer(src) ? (k === 'video' ? 'mp4' : 'jpg') : (String(src).split('.').pop() || 'bin').toLowerCase();
        const file = 'vis3d/notifications/' + id + '-' + k + '.' + ext;
        await new Promise((ok, fail) => writeFile(VIS3D_FILES, file, data, e => (e ? fail(e) : ok())));
        out[k] = '/' + VIS3D_FILES + '/' + file;
    }
    if (!vis3dReady) {
        // creates the datapoint once (an existing one keeps its value)
        await createStateAsync(VIS3D_NOTIFY_ID, '[]', { name: 'vis-3d Benachrichtigungen', type: 'string', role: 'json', read: true, write: true });
        vis3dReady = true;
    }
    let list = [];
    try {
        list = JSON.parse((await getStateAsync(VIS3D_NOTIFY_ID))?.val || '[]');
    } catch (e) {
        list = [];
    }
    if (!Array.isArray(list)) list = [];
    list.unshift(out);
    // the oldest go, with their files
    for (const old of list.splice(VIS3D_NOTIFY_KEEP)) {
        for (const k of ['image', 'video']) {
            const p = old && typeof old[k] === 'string' ? old[k] : '';
            if (p.startsWith('/' + VIS3D_FILES + '/vis3d/notifications/')) delFile(VIS3D_FILES, p.slice(VIS3D_FILES.length + 2), () => {});
        }
    }
    await setStateAsync(VIS3D_NOTIFY_ID, JSON.stringify(list), true);
}
`;
}
