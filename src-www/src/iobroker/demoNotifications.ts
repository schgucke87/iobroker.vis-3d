import { DEFAULT_NOTIFY_ID } from '../model/notifications';

/** A drawn "doorbell camera" picture for the demo (no network needed). */
const DOOR_PICTURE =
    'data:image/svg+xml;charset=utf-8,' +
    encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400">` +
            `<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9cc3e6"/><stop offset="1" stop-color="#dfeaf4"/></linearGradient></defs>` +
            `<rect width="640" height="400" fill="url(#s)"/><rect y="290" width="640" height="110" fill="#8a8f96"/>` +
            `<rect x="230" y="90" width="180" height="210" fill="#6b4a2e" rx="6"/><circle cx="385" cy="200" r="7" fill="#e3c26b"/>` +
            `<circle cx="150" cy="180" r="34" fill="#f1c9a5"/><rect x="112" y="214" width="76" height="110" rx="26" fill="#3d7be0"/>` +
            `<rect x="20" y="20" width="230" height="34" rx="6" fill="rgba(0,0,0,.45)"/>` +
            `<text x="34" y="44" font-family="sans-serif" font-size="18" fill="#fff">Haustür · Kamera</text></svg>`,
    );

const minutes = (n: number) => Date.now() - n * 60000;

/** The list datapoint as the helper script would leave it. */
export function demoNotifications(): string {
    return JSON.stringify([
        {
            id: 'd3',
            ts: minutes(12),
            title: 'Haustür',
            text: 'Es hat geklingelt.',
            level: 'warn',
            icon: '🔔',
            image: DOOR_PICTURE,
            actions: [{ label: 'Haustür öffnen', icon: '🔓', stateId: 'demo.0.tuer.haustuer_oeffner', value: true, confirm: true }],
            validFor: 3600,
        },
        { id: 'd2', ts: minutes(95), title: 'Waschmaschine', text: 'Die Wäsche ist fertig – bitte ausräumen.', icon: '🫧' },
        { id: 'd1', ts: minutes(60 * 26), title: 'Rauchmelder Schlafzimmer', text: 'Batterie bei 8 % – bald wechseln.', level: 'alarm' },
    ]);
}

/** One more message a little after the start, so the bell and the pop-up can be seen. */
export function demoNextNotification(listJson: unknown): string {
    let list: unknown[] = [];
    try {
        list = JSON.parse(String(listJson ?? '[]'));
    } catch {
        list = [];
    }
    if (!Array.isArray(list)) list = [];
    return JSON.stringify([{ id: `n${Date.now()}`, ts: Date.now(), title: 'Post', text: 'Der Briefkasten wurde geöffnet.', icon: '📬' }, ...list].slice(0, 100));
}

export const DEMO_NOTIFY_ID = DEFAULT_NOTIFY_ID;

export const DEMO_NOTIFY_ON = 'vis-3d.0.notifications.enabled';

/** sendTo('vis-3d.0', 'notify', …) as the adapter answers it (without media files). */
export function demoNotify(listJson: unknown, raw: unknown, on: boolean, sent: Set<string>): { list?: string; result: Record<string, unknown> } {
    if (!on) return { result: { result: 'off' } };
    const msg = (typeof raw === 'string' ? { text: raw } : (raw ?? {})) as Record<string, unknown>;
    const dedupe = typeof msg.dedupe === 'string' ? msg.dedupe : undefined;
    if (dedupe) {
        if (sent.has(dedupe)) return { result: { result: 'duplicate' } };
        sent.add(dedupe);
    }
    let list: unknown[] = [];
    try {
        list = JSON.parse(String(listJson ?? '[]'));
    } catch {
        list = [];
    }
    const id = `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
    const entry: Record<string, unknown> = { id, ts: Date.now() };
    for (const k of ['title', 'text', 'level', 'icon', 'url', 'image', 'video']) if (typeof msg[k] === 'string' && msg[k]) entry[k] = msg[k];
    return { list: JSON.stringify([entry, ...(Array.isArray(list) ? list : [])].slice(0, 100)), result: { result: 'ok', id } };
}

/** sendTo('vis-3d.0', 'action', …) as the adapter answers it: the action once, while it is valid. */
export function demoAction(listJson: unknown, raw: unknown, device?: string): { list?: string; set?: [string, unknown]; result: Record<string, unknown> } {
    const msg = (raw ?? {}) as { id?: string; action?: number; device?: string };
    let list: Record<string, unknown>[] = [];
    try {
        list = JSON.parse(String(listJson ?? '[]'));
    } catch {
        list = [];
    }
    const entry = list.find(e => e.id === msg.id);
    const actions = entry?.actions as { label: string; stateId?: string; value?: unknown }[] | undefined;
    const a = actions?.[Number(msg.action)];
    if (!entry || !a) return { result: { error: 'Aktion nicht gefunden' } };
    if (entry.done) return { result: { error: `schon ausgeführt: ${(entry.done as { label: string }).label}` } };
    if (typeof entry.validFor === 'number' && Date.now() > (entry.ts as number) + entry.validFor * 1000) return { result: { error: 'abgelaufen' } };
    entry.done = { action: Number(msg.action), label: a.label, ts: Date.now(), ...(msg.device || device ? { by: msg.device || device } : {}) };
    return { list: JSON.stringify(list), ...(a.stateId ? { set: [a.stateId, a.value ?? true] as [string, unknown] } : {}), result: { result: 'ok' } };
}
