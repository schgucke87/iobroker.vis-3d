/**
 * Notifications sent from ioBroker scripts. The vis-3d adapter process (main.cjs)
 * keeps them in one datapoint (JSON array, newest first): sendTo('vis-3d.0',
 * 'notify', …) adds a message, pictures and videos are copied into the instance's
 * file storage, the oldest drop out. vis-3d shows the list behind a bell.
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
    /** Quick actions ("Haustür öffnen"): run by the adapter, once. */
    actions?: NotificationAction[];
    /** Seconds the actions work after ts. */
    validFor?: number;
    /** The action used (by any device). */
    done?: { action: number; label: string; ts: number; by?: string };
}

export interface NotificationAction {
    label: string;
    icon?: string;
    /** Asks once more before it runs (e.g. a door opener). */
    confirm?: boolean;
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

export const DEFAULT_NOTIFY_ID = 'vis-3d.0.notifications.list';
export const DEFAULT_NOTIFY_KEEP = 20;
/** Most messages the adapter keeps (the bell shows up to this many). */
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
        if (Array.isArray(o.actions)) {
            const actions = o.actions
                .map(a => (a && typeof a === 'object' ? (a as Record<string, unknown>) : null))
                .filter((a): a is Record<string, unknown> => !!a && !!str(a.label, 40))
                .slice(0, 3)
                .map(a => ({ label: str(a.label, 40)!, ...(str(a.icon, 16) ? { icon: str(a.icon, 16) } : {}), ...(a.confirm ? { confirm: true } : {}) }));
            if (actions.length) n.actions = actions;
        }
        if (typeof o.validFor === 'number' && o.validFor > 0) n.validFor = o.validFor;
        const d = o.done as Record<string, unknown> | undefined;
        if (d && typeof d === 'object' && typeof d.action === 'number' && typeof d.ts === 'number') {
            n.done = { action: d.action, label: str(d.label, 40) ?? '', ts: d.ts, ...(str(d.by, 60) ? { by: str(d.by, 60) } : {}) };
        }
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

/** Examples for the settings and the README. */
export const NOTIFY_EXAMPLE = `sendTo('vis-3d.0', 'notify', 'Die Waschmaschine ist fertig');

sendTo('vis-3d.0', 'notify', {
    title: 'Haustür',
    text: 'Es hat geklingelt',
    level: 'warn', // 'info' | 'warn' | 'alarm'
    image: '/opt/iobroker/snapshot.jpg', // Datei, https://…, Buffer oder 'cameras.0.haustuer'
});

sendTo('vis-3d.0', 'notify', { title: 'Garten', text: 'Bewegung', video: '/opt/iobroker/clip.mp4' }, res => log(JSON.stringify(res)));

// Schnellaktion: Knopf in Push, Liste und Hinweis – der Adapter schaltet den Datenpunkt
sendTo('vis-3d.0', 'notify', {
    title: 'Haustür', text: 'Es hat geklingelt', image: 'cameras.0.haustuer',
    actions: [{ label: 'Haustür öffnen', icon: '🔓', stateId: 'hm-rpc.0.ABC123.1.OPEN', value: true, confirm: true }],
    validFor: 300, // Sekunden (Standard 30 Minuten, 0 = immer)
});
`;

/** The vis-3d instance that takes the notifications ("vis-3d.0"), from the list's datapoint. */
export function notifyInstance(s: NotificationSettings | undefined): string {
    const m = /^(vis-3d\.\d+)\./.exec(notifyStateId(s));
    return m ? m[1] : 'vis-3d.0';
}
/** Switch for all notifications (kept by the adapter). */
export const notifyEnabledId = (s: NotificationSettings | undefined) => `${notifyInstance(s)}.notifications.enabled`;

/** What the system status sends about a problem (sent once per occurrence, whichever screen sends it first). */
export interface StatusProblem {
    key: string;
    kind: 'adapter' | 'offline' | 'battery' | 'error';
    title: string;
    detail: string;
    room?: string;
    since?: number;
}

const STATUS_LOOK: Record<StatusProblem['kind'], { icon: string; level: NotificationLevel }> = {
    adapter: { icon: '🧩', level: 'alarm' },
    offline: { icon: '📡', level: 'warn' },
    battery: { icon: '🪫', level: 'warn' },
    error: { icon: '⚠️', level: 'alarm' },
};

export function statusNotification(p: StatusProblem, solved = false) {
    const occurrence = `${p.key}:${p.since ?? 0}`;
    if (solved) return { title: p.title, text: `Wieder in Ordnung (war: ${p.detail})`, level: 'info' as const, icon: '✅', dedupe: `status-solved:${occurrence}` };
    return {
        title: p.title,
        text: [p.detail, p.room].filter(Boolean).join(' · '),
        level: STATUS_LOOK[p.kind].level,
        icon: STATUS_LOOK[p.kind].icon,
        dedupe: `status:${occurrence}`,
        ...(p.since ? { since: p.since } : {}),
    };
}

/** The quick actions' state: open (with the time left), used, or expired. */
export function actionState(n: Notification, now = Date.now()): { kind: 'open'; left?: number } | { kind: 'done' } | { kind: 'expired' } | null {
    if (!n.actions?.length) return null;
    if (n.done) return { kind: 'done' };
    if (n.validFor) {
        const left = n.ts + n.validFor * 1000 - now;
        return left > 0 ? { kind: 'open', left } : { kind: 'expired' };
    }
    return { kind: 'open' };
}
