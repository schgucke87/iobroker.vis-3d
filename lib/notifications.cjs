'use strict';
/**
 * Notifications of the vis-3d adapter – the parts without ioBroker: turning what a
 * script sends into a message, telling where a picture/video comes from and
 * keeping the list short. main.cjs does the storing.
 */

/** Quick actions of a message: at most this many (push shows two). */
const MAX_ACTIONS = 3;
/** Seconds a quick action works when the script does not say (a door opener should not open a day later). */
const DEFAULT_VALID_FOR = 30 * 60;

/**
 * Quick actions as a script gives them: [{ label, icon?, stateId?, value?, confirm?, id? }]
 * – the adapter sets stateId to value (default true) and reports every use in
 * notifications.action, so a script can react to an action without datapoint too.
 */
function normalizeActions(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const a of list) {
        if (!a || typeof a !== 'object') continue;
        const label = text(a.label ?? a.title, 40);
        if (!label) continue;
        const action = { label };
        const icon = text(a.icon, 16);
        if (icon) action.icon = icon;
        const id = text(a.id, 60);
        if (id) action.id = id;
        if (typeof a.stateId === 'string' && /^[^\s*]+\.[^\s*]+$/.test(a.stateId)) {
            action.stateId = a.stateId;
            action.value = a.value === undefined ? true : a.value;
        }
        if (a.confirm) action.confirm = true;
        out.push(action);
        if (out.length >= MAX_ACTIONS) break;
    }
    return out;
}

/** Whether a quick action of a stored message can still be used: null, or why not. */
function actionBlocked(entry, index, now = Date.now()) {
    if (!entry) return 'Nachricht nicht gefunden';
    const a = entry.actions?.[index];
    if (!a) return 'Aktion nicht gefunden';
    if (entry.done) return `schon ausgeführt: ${entry.done.label}`;
    if (entry.validFor && now > entry.ts + entry.validFor * 1000) return 'abgelaufen';
    return null;
}

/** Most messages kept. */
const KEEP = 100;
/** Largest picture/video taken (bytes). */
const MAX_MEDIA = 50 * 1024 * 1024;
const LEVELS = ['info', 'warn', 'alarm'];
/** Folder in the instance's file storage. */
const MEDIA_DIR = 'notifications';

const MIME_EXT = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'image/svg+xml': 'svg',
    'image/bmp': 'bmp',
    'image/avif': 'avif',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'video/quicktime': 'mov',
    'video/ogg': 'ogv',
};
const EXT_OK = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'avif', 'mp4', 'm4v', 'webm', 'mov', 'ogv']);

const text = (v, max) => (v === undefined || v === null || v === '' ? undefined : String(v).slice(0, max));

/**
 * What a script sent – a text, or an object { title, text, level, icon, url, image, video }
 * (also "message"/"caption" for the text, like telegram) – as the message without its media
 * plus where its picture and video come from.
 */
function normalizeMessage(raw) {
    let msg = raw;
    if (typeof msg === 'string') {
        const s = msg.trim();
        // a JSON object written to the send datapoint
        if (s.startsWith('{')) {
            try {
                msg = JSON.parse(s);
            } catch {
                msg = { text: s };
            }
        } else msg = { text: s };
    }
    if (msg === null || typeof msg !== 'object' || isBufferLike(msg)) msg = { text: msg === undefined || msg === null ? '' : String(msg) };
    const out = {};
    const title = text(msg.title, 200);
    const body = text(msg.text ?? msg.message ?? msg.caption, 4000);
    if (title) out.title = title;
    if (body) out.text = body;
    if (LEVELS.includes(msg.level)) out.level = msg.level;
    const icon = text(msg.icon, 16);
    if (icon) out.icon = icon;
    const url = text(msg.url, 2000);
    if (url && /^https?:\/\//i.test(url)) out.url = url;
    const actions = normalizeActions(msg.actions);
    if (actions.length) {
        out.actions = actions;
        // how long the buttons work (seconds; default 30 minutes, 0 = always)
        const validFor = Number(msg.validFor ?? DEFAULT_VALID_FOR);
        if (Number.isFinite(validFor) && validFor > 0) out.validFor = Math.round(validFor);
    }
    const media = {};
    for (const k of ['image', 'video']) {
        const src = mediaSource(msg[k]);
        if (src) media[k] = src;
    }
    const dedupe = text(msg.dedupe, 300);
    const since = typeof msg.since === 'number' && Number.isFinite(msg.since) ? msg.since : undefined;
    return { message: out, media, ...(dedupe ? { dedupe } : {}), ...(since !== undefined ? { since } : {}) };
}

function isBufferLike(v) {
    return Buffer.isBuffer(v) || (v && typeof v === 'object' && v.type === 'Buffer' && Array.isArray(v.data));
}

/**
 * Where a picture/video comes from:
 *  - { kind: 'buffer', data, mime? }  a Buffer (also as it arrives through sendTo) or a data: URL / base64
 *  - { kind: 'url', url }             http(s) – downloaded by the adapter
 *  - { kind: 'camera', instance, name } "cameras.0.haustuer" – a picture of the cameras adapter
 *  - { kind: 'file', path }           a file on the ioBroker server
 */
function mediaSource(v) {
    if (v === undefined || v === null || v === '' || v === false) return null;
    if (Buffer.isBuffer(v)) return { kind: 'buffer', data: v };
    if (isBufferLike(v)) return { kind: 'buffer', data: Buffer.from(v.data) };
    if (typeof v !== 'string') return null;
    const s = v.trim();
    const data = /^data:([a-z0-9.+/-]+);base64,(.*)$/is.exec(s);
    if (data) return { kind: 'buffer', data: Buffer.from(data[2], 'base64'), mime: data[1].toLowerCase() };
    if (/^https?:\/\//i.test(s)) return { kind: 'url', url: s };
    const cam = /^(cameras\.\d+)\.([^/\\]+)$/.exec(s);
    if (cam) return { kind: 'camera', instance: cam[1], name: cam[2] };
    return { kind: 'file', path: s };
}

/** File extension for stored media: from the type, the file name or the first bytes. */
function mediaExt(kind, { mime, name, data } = {}) {
    const m = mime && MIME_EXT[mime.split(';')[0].trim().toLowerCase()];
    if (m) return m;
    const fromName = name && /\.([a-z0-9]{2,5})(?:[?#].*)?$/i.exec(name);
    if (fromName && EXT_OK.has(fromName[1].toLowerCase())) return fromName[1].toLowerCase() === 'jpeg' ? 'jpg' : fromName[1].toLowerCase();
    if (data && data.length > 12) {
        if (data[0] === 0xff && data[1] === 0xd8) return 'jpg';
        if (data.subarray(0, 4).toString('hex') === '89504e47') return 'png';
        if (data.subarray(0, 3).toString() === 'GIF') return 'gif';
        if (data.subarray(0, 4).toString() === 'RIFF' && data.subarray(8, 12).toString() === 'WEBP') return 'webp';
        if (data.subarray(4, 8).toString() === 'ftyp') return data.subarray(8, 10).toString() === 'qt' ? 'mov' : 'mp4';
        if (data.subarray(0, 4).toString('hex') === '1a45dfa3') return 'webm';
    }
    return kind === 'video' ? 'mp4' : 'jpg';
}

/** A short unique id (time first, so ids sort like the messages). */
function newId(now = Date.now()) {
    return now.toString(36) + Math.random().toString(36).slice(2, 6);
}

/** The stored list, readable or empty. */
function parseList(val) {
    let list = val;
    if (typeof val === 'string') {
        try {
            list = JSON.parse(val);
        } catch {
            return [];
        }
    }
    return Array.isArray(list) ? list.filter(e => e && typeof e === 'object' && typeof e.ts === 'number') : [];
}

/** Paths (in the instance's file storage) of the media a message brought along. */
function ownMediaFiles(entry, namespace) {
    const prefix = `/${namespace}/${MEDIA_DIR}/`;
    const out = [];
    for (const k of ['image', 'video']) {
        const p = entry && typeof entry[k] === 'string' ? entry[k] : '';
        if (p.startsWith(prefix)) out.push(p.slice(namespace.length + 2));
    }
    return out;
}

/** The newest `keep` messages, and the files of those that fall out. */
function trimList(list, namespace, keep = KEEP) {
    const sorted = [...list].sort((a, b) => b.ts - a.ts);
    const kept = sorted.slice(0, keep);
    return { list: kept, removed: orphanFiles(list, kept, namespace) };
}

/** Files of messages in `before` that are no longer in `after`. */
function orphanFiles(before, after, namespace) {
    const still = new Set(after.flatMap(e => ownMediaFiles(e, namespace)));
    return [...new Set(before.flatMap(e => ownMediaFiles(e, namespace)))].filter(f => !still.has(f));
}

/** Keys remembered of messages sent once. */
const SENT_KEEP = 500;

function parseSent(val) {
    try {
        const o = typeof val === 'string' && val ? JSON.parse(val) : val;
        if (o && typeof o === 'object' && Array.isArray(o.keys)) return { start: Number(o.start) || 0, keys: o.keys.filter(k => typeof k === 'string').slice(-SENT_KEEP) };
    } catch {
        /* start over */
    }
    return { start: 0, keys: [] };
}

/**
 * A message with a dedupe key: 'new' the first time; 'duplicate' when it was sent
 * already; 'old' when it tells of something that began (since) before such messages
 * were first taken – so switching them on does not bring a flood of old problems.
 * Remembers the key in `sent`.
 */
function markSent(sent, key, since, now = Date.now()) {
    if (!sent.start) sent.start = now;
    if (sent.keys.includes(key)) return 'duplicate';
    sent.keys.push(key);
    if (sent.keys.length > SENT_KEEP) sent.keys.splice(0, sent.keys.length - SENT_KEEP);
    return since !== undefined && since < sent.start ? 'old' : 'new';
}

module.exports = {
    normalizeActions,
    actionBlocked,
    DEFAULT_VALID_FOR,
    parseSent,
    markSent, KEEP, MAX_MEDIA, MEDIA_DIR, LEVELS, normalizeMessage, mediaSource, mediaExt, newId, parseList, ownMediaFiles, trimList, orphanFiles };
