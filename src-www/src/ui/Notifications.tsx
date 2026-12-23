import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { useEditor } from '../model/store';
import type { Project } from '../model/types';
import { getBackend, setExtraSubscriptions, setStateValue, useConnection } from '../iobroker/connect';
import { guessDeviceName } from '../model/push';
import {
    actionState,
    DEFAULT_NOTIFY_ID,
    DEFAULT_NOTIFY_KEEP,
    MAX_NOTIFY_KEEP,
    NOTIFY_LEVELS,
    notifyKeep,
    NOTIFY_EXAMPLE,
    notifyEnabledId,
    notifyInstance,
    notifyStateId,
    notifyTime,
    parseNotifications,
    unreadCount,
    type Notification,
    type NotificationSettings,
} from '../model/notifications';
import { bodyPortal } from './bodyPortal';
import { PushDeviceList, PushSection, refreshPush } from './PushSettings';

const SEEN_KEY = 'vis3d.notify.seen';
const readSeen = () => {
    try {
        return Number(localStorage.getItem(SEEN_KEY)) || 0;
    } catch {
        return 0;
    }
};

/** Per device: when the bell was last looked at; the open panel; the message popping up. */
const useNotify = create<{
    seen: number;
    open: DOMRect | null;
    toast: Notification | null;
    picture: string | null;
    /** What a quick action did (shown at its message). */
    actionResult: { id: string; ok: boolean; text: string } | null;
}>(() => ({
    actionResult: null,
    seen: readSeen(),
    open: null,
    toast: null,
    picture: null,
}));

const markSeen = (ts: number) => {
    if (ts <= useNotify.getState().seen) return;
    useNotify.setState({ seen: ts });
    try {
        localStorage.setItem(SEEN_KEY, String(ts));
    } catch {
        /* this device forgets it */
    }
};

const NO_SETTINGS: NotificationSettings = {};
const settingsOf = (p: Project): NotificationSettings => p.style?.notifications ?? NO_SETTINGS;

/** The messages of the configured datapoint (the newest `keep`), or null when the bell is off. */
function useNotifications(): { list: Notification[]; settings: NotificationSettings; id: string; onId: string; on: boolean } | null {
    const settings = useEditor(s => settingsOf(s.project));
    const id = notifyStateId(settings);
    const raw = useConnection(s => s.values[id]?.val);
    // the adapter's switch for all notifications (missing: on)
    const onId = notifyEnabledId(settings);
    const on = useConnection(s => s.values[onId]?.val) !== false;
    const list = useMemo(() => parseNotifications(raw).slice(0, notifyKeep(settings)), [raw, settings]);
    if (settings.enabled === false) return null;
    return { list, settings, id, onId, on };
}

type PushMark = { ts: number; action: { id: string; action: number } | null };
const MARK_KEY = () => new URL('./__open-notifications', document.baseURI).href;

/** The mark of a tap on a push (sw.js) from the last two minutes, without using it up. */
async function readPushMark(): Promise<PushMark | null> {
    if (typeof caches === 'undefined') return null;
    try {
        const res = await (await caches.open('vis3d-signal')).match(MARK_KEY());
        if (!res) return null;
        const text = await res.text();
        const mark = (text.trim().startsWith('{') ? JSON.parse(text) : { ts: Number(text) }) as Partial<PushMark>;
        const ts = Number(mark.ts);
        return Date.now() - ts < 2 * 60 * 1000 ? { ts, action: mark.action ?? null } : null;
    } catch {
        return null;
    }
}

/** Uses up the mark; true for the one window that got it (so a quick action runs once). */
async function usePushMark(): Promise<boolean> {
    if (typeof caches === 'undefined') return false;
    try {
        return await (await caches.open('vis3d-signal')).delete(MARK_KEY());
    } catch {
        return false;
    }
}

/** Taps on a push (by their time) whose list this window opened / whose mark it used up. */
const openedTaps = new Set<number>();
const doneTaps = new Set<number>();

/** Opened from a push: #benachrichtigungen, or ?benachrichtigungen (kept by a login page in between). */
const fromPush = () => location.hash === '#benachrichtigungen' || new URLSearchParams(location.search).has('benachrichtigungen');
/** The address without the push's marks (a reload does not open the list again). */
function stripPushMarks() {
    // only this one part; the rest of the address stays as it was (?demo&debug, not ?demo=&debug=)
    const search = location.search
        .replace(/^\?/, '')
        .split('&')
        .filter(part => part && part.split('=')[0] !== 'benachrichtigungen')
        .join('&');
    history.replaceState(history.state, '', location.pathname + (search ? `?${search}` : ''));
}

/** Opened from a push: noted at once, before the project and the view are there. */
let pendingOpen = typeof location !== 'undefined' && fromPush();

/** Subscribes the list and pops up new messages; mounted once by the view. */
export function NotificationMonitor() {
    const n = useNotifications();
    const id = n?.id;
    const onId = n?.onId;
    // push: the sign-up kept up to date; a tap on a push opens the list
    const enabled = !!n;
    useEffect(() => {
        if (!enabled) return;
        void refreshPush();
        const openList = () => {
            // the bell that can be seen (the start page has its own)
            const bell = [...document.querySelectorAll('.notify-bell')].find(b => b.getBoundingClientRect().width > 0 && getComputedStyle(b).visibility !== 'hidden');
            useNotify.setState({ open: bell?.getBoundingClientRect() ?? new DOMRect(12, 12, 0, 36), toast: null });
        };
        const fromHash = () => {
            if (!fromPush() && !pendingOpen) return;
            pendingOpen = false;
            if (fromPush()) stripPushMarks();
            // at once: the list does not wait for the 3D house
            requestAnimationFrame(openList);
            void checkMark();
        };
        /** A tap on a push: the list opens; its quick action runs in the one window that uses up the mark. */
        const handle = async (mark: PushMark) => {
            if (!openedTaps.has(mark.ts)) {
                openedTaps.add(mark.ts);
                openList();
            }
            // a window in the background leaves the mark to the one in front
            if (document.visibilityState !== 'visible' || doneTaps.has(mark.ts)) return;
            doneTaps.add(mark.ts);
            if (await usePushMark()) void runPushAction(mark.action);
        };
        const checkMark = async () => {
            const mark = await readPushMark();
            if (mark) await handle(mark);
        };
        // Android can bring the app to the front a moment before the mark is written: look again
        let timers: ReturnType<typeof setTimeout>[] = [];
        const checkSoon = () => {
            if (document.visibilityState !== 'visible') return;
            timers.forEach(clearTimeout);
            timers = [0, 400, 1200, 3000].map(ms => setTimeout(() => void checkMark(), ms));
        };
        const onMessage = (e: MessageEvent) => {
            const d = e.data as { type?: string; ts?: number; action?: { id: string; action: number } | null };
            if (d?.type !== 'vis3d-open-notifications') return;
            if (typeof d.ts === 'number') void handle({ ts: d.ts, action: d.action ?? null });
            else {
                openList();
                void checkMark();
            }
        };
        navigator.serviceWorker?.addEventListener('message', onMessage);
        navigator.serviceWorker?.startMessages?.();
        fromHash();
        checkSoon();
        const onVisible = () => checkSoon();
        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener('focus', checkSoon);
        window.addEventListener('pageshow', checkSoon);
        window.addEventListener('hashchange', fromHash);
        return () => {
            timers.forEach(clearTimeout);
            navigator.serviceWorker?.removeEventListener('message', onMessage);
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener('focus', checkSoon);
            window.removeEventListener('pageshow', checkSoon);
            window.removeEventListener('hashchange', fromHash);
        };
    }, [enabled]);
    useEffect(() => {
        setExtraSubscriptions(id && onId ? [id, onId] : [], 'notify');
        return () => setExtraSubscriptions([], 'notify');
    }, [id, onId]);
    // a message newer than the newest one so far (not the ones there at the start)
    const newest = n?.list[0];
    const last = useRef<number | null>(null);
    useEffect(() => {
        if (!n) return;
        const ts = newest?.ts ?? 0;
        if (last.current === null) {
            // the first value: what is there already does not pop up
            if (useConnection.getState().values[n.id] !== undefined) last.current = ts;
            return;
        }
        if (ts > last.current && newest && n.on && n.settings.toast !== false && !useNotify.getState().open) useNotify.setState({ toast: newest });
        last.current = Math.max(last.current, ts);
    }, [newest, n]);
    return (
        <>
            <NotificationToast />
            <NotificationPanel />
            <PictureView />
        </>
    );
}

/** The bell with the number of unread messages; opens the list. */
export function NotificationBell({ className = '' }: { className?: string }) {
    const n = useNotifications();
    const seen = useNotify(s => s.seen);
    const open = useNotify(s => !!s.open);
    if (!n) return null;
    const unread = unreadCount(n.list, seen);
    const alarm = n.list.some(m => m.ts > seen && m.level === 'alarm');
    return (
        <button
            className={`notify-bell${unread ? ' unread' : ''}${alarm ? ' alarm' : ''}${open ? ' active' : ''}${n.on ? '' : ' off'} ${className}`}
            onClick={e => {
                const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                useNotify.setState(s => ({ open: s.open ? null : r, toast: null }));
            }}
            title={unread ? `${unread} neue Benachrichtigung${unread === 1 ? '' : 'en'}` : 'Benachrichtigungen'}
            aria-label="Benachrichtigungen"
        >
            <span aria-hidden>{n.on ? '🔔' : '🔕'}</span>
            {unread > 0 && <span className="notify-badge">{unread > 99 ? '99+' : unread}</span>}
        </button>
    );
}

function NotificationPanel() {
    const n = useNotifications();
    const at = useNotify(s => s.open);
    const ref = useRef<HTMLDivElement>(null);
    const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
    const [confirm, setConfirm] = useState(false);
    const close = () => {
        useNotify.setState({ open: null });
        setConfirm(false);
    };
    // what is shown counts as read; marked as new while the list is open
    const newest = n?.list[0]?.ts ?? 0;
    const [seenBefore, setSeenBefore] = useState(0);
    useEffect(() => {
        if (at) setSeenBefore(useNotify.getState().seen);
    }, [at]);
    useEffect(() => {
        if (at && newest) markSeen(newest);
    }, [at, newest]);
    useEffect(() => {
        if (!at) return;
        // Escape closes the picture first, then the list
        const key = (e: KeyboardEvent) => e.key === 'Escape' && !useNotify.getState().picture && close();
        window.addEventListener('keydown', key);
        return () => window.removeEventListener('keydown', key);
    }, [at]);
    // below the bell, kept on screen
    useLayoutEffect(() => {
        if (!at || !ref.current) return setPos(null);
        const w = ref.current.offsetWidth;
        const m = 8;
        setPos({ left: Math.min(Math.max(m, at.left), window.innerWidth - w - m), top: at.bottom + 6 });
    }, [at, n?.list.length]);
    if (!at || !n) return null;
    return bodyPortal(
        <div className="notify-backdrop" onPointerDown={e => e.target === e.currentTarget && close()}>
            <div ref={ref} className="notify-panel" role="dialog" aria-label="Benachrichtigungen" style={{ left: pos?.left ?? -9999, top: pos?.top ?? at.bottom + 6 }}>
                <header>
                    <strong>{n.on ? '🔔' : '🔕'} Benachrichtigungen</strong>
                    <button
                        className={`notify-switch${n.on ? ' on' : ''}`}
                        role="switch"
                        aria-checked={n.on}
                        onClick={() => setStateValue(n.onId, !n.on)}
                        title={n.on ? 'Alle Benachrichtigungen ausschalten (für alle Geräte und Absender)' : 'Benachrichtigungen wieder einschalten'}
                    >
                        {n.on ? 'An' : 'Aus'}
                    </button>
                    {n.list.length > 0 && (
                        <button
                            className={confirm ? 'danger' : ''}
                            onClick={() => {
                                if (!confirm) return setConfirm(true);
                                setStateValue(n.id, '[]');
                                setConfirm(false);
                            }}
                            onBlur={() => setConfirm(false)}
                            title="Alle Benachrichtigungen löschen (für alle Geräte)"
                        >
                            {confirm ? 'Wirklich leeren?' : 'Leeren'}
                        </button>
                    )}
                    <button className="ai-close" onClick={close} aria-label="Schließen">
                        ×
                    </button>
                </header>
                {!n.on && <div className="notify-off">Benachrichtigungen sind aus – neue Nachrichten (auch vom Systemstatus) werden verworfen.</div>}
                <div className="notify-list">
                    {n.list.length === 0 ? (
                        <div className="notify-empty">Keine Benachrichtigungen.</div>
                    ) : (
                        n.list.map(m => <NotificationRow key={m.id} m={m} unread={m.ts > seenBefore} />)
                    )}
                </div>
                <PushSection />
            </div>
        </div>,
    );
}

function NotificationRow({ m, compact, unread }: { m: Notification; unread?: boolean; compact?: boolean }) {
    const [, tick] = useState(0);
    useEffect(() => {
        const t = setInterval(() => tick(x => x + 1), 60000);
        return () => clearInterval(t);
    }, []);
    const icon = m.icon || NOTIFY_LEVELS[m.level ?? 'info'].icon;
    return (
        <div className={`notify-item level-${m.level ?? 'info'}${unread ? ' unread' : ''}`}>
            <span className="notify-icon" aria-hidden>
                {icon}
            </span>
            <div className="notify-body">
                <div className="notify-line">
                    <strong>{m.title || (m.text && compact ? m.text : NOTIFY_LEVELS[m.level ?? 'info'].label)}</strong>
                    <time dateTime={new Date(m.ts).toISOString()} title={new Date(m.ts).toLocaleString('de-DE')}>
                        {notifyTime(m.ts)}
                    </time>
                </div>
                {m.text && !(compact && !m.title) && <div className="notify-text">{m.text}</div>}
                {m.image && compact && (
                    <span className="notify-picture">
                        <img src={m.image} alt="" />
                    </span>
                )}
                {m.image && !compact && (
                    <button className="notify-picture" onClick={() => useNotify.setState({ picture: m.image! })} title="Groß anzeigen">
                        <img src={m.image} alt={m.title || 'Bild'} loading="lazy" />
                    </button>
                )}
                {m.video && !compact && <LoopVideo src={m.video} />}
                {m.video && compact && <span className="notify-text">🎬 Video</span>}
                {m.url && !compact && (
                    <a className="notify-link" href={m.url} target="_blank" rel="noopener noreferrer">
                        Öffnen ↗
                    </a>
                )}
                {!compact && <ActionButtons m={m} />}
            </div>
        </div>
    );
}

/** Quick actions run here or from a push: once per message and action on this device (the adapter checks too). */
const handledActions = new Set<string>();

async function runAction(id: string, index: number): Promise<{ ok: boolean; text: string }> {
    const b = getBackend();
    if (!b?.sendTo) return { ok: false, text: 'Keine Verbindung zu ioBroker' };
    const instance = notifyInstance(useEditor.getState().project.style?.notifications);
    try {
        const res = (await b.sendTo(instance, 'action', { id, action: index, device: guessDeviceName(navigator.userAgent) })) as { error?: string };
        return res?.error ? { ok: false, text: res.error } : { ok: true, text: 'ausgeführt' };
    } catch (e) {
        return { ok: false, text: String((e as Error)?.message ?? e) };
    }
}

/** A tap on an action button of a push (sw.js): runs it once, the result in a pop-up. */
async function runPushAction(a: { id: string; action: number } | null | undefined) {
    if (!a || typeof a.id !== 'string' || !Number.isInteger(a.action)) return;
    const key = `${a.id}:${a.action}`;
    if (handledActions.has(key)) return;
    handledActions.add(key);
    const r = await runAction(a.id, a.action);
    useNotify.setState({ actionResult: { id: a.id, ...r } });
}

function ActionButtons({ m }: { m: Notification }) {
    const [, tick] = useState(0);
    const [pending, setPending] = useState<number | null>(null);
    const [busy, setBusy] = useState(false);
    const result = useNotify(s => (s.actionResult?.id === m.id ? s.actionResult : null));
    const state = actionState(m);
    // the time left counts down; the buttons go when it is over
    useEffect(() => {
        if (state?.kind !== 'open' || state.left === undefined) return;
        const t = setTimeout(() => tick(x => x + 1), Math.min(state.left + 50, 30000));
        return () => clearTimeout(t);
    });
    useEffect(() => {
        if (pending === null) return;
        const t = setTimeout(() => setPending(null), 4000);
        return () => clearTimeout(t);
    }, [pending]);
    if (!state || !m.actions) return null;
    if (state.kind === 'done' && m.done) {
        const by = m.done.by ? ` · ${m.done.by}` : '';
        return <div className="notify-done">✓ {m.done.label} · {notifyTime(m.done.ts)}{by}</div>;
    }
    if (state.kind === 'expired') return <div className="notify-done expired">Schnellaktion abgelaufen</div>;
    const press = async (i: number) => {
        const a = m.actions![i];
        if (a.confirm && pending !== i) return setPending(i);
        setPending(null);
        setBusy(true);
        handledActions.add(`${m.id}:${i}`);
        const r = await runAction(m.id, i);
        setBusy(false);
        useNotify.setState({ actionResult: { id: m.id, ...r } });
    };
    return (
        <div className="notify-actions">
            {m.actions.map((a, i) => (
                <button key={i} className={pending === i ? 'danger' : 'primary'} disabled={busy} onClick={() => void press(i)}>
                    {a.icon && <span aria-hidden>{a.icon} </span>}
                    {pending === i ? `Wirklich: ${a.label}?` : a.label}
                </button>
            ))}
            {result && <span className={result.ok ? 'notify-action-ok' : 'notify-action-bad'}>{result.ok ? '✓ ' : ''}{result.text}</span>}
        </div>
    );
}

/**
 * A message's video: plays by itself, over and over – muted, as browsers only start
 * videos on their own without sound (the controls turn it on). Only while it is in
 * view, so a long list does not keep a phone busy.
 */
function LoopVideo({ src }: { src: string }) {
    const ref = useRef<HTMLVideoElement>(null);
    useEffect(() => {
        const v = ref.current;
        if (!v) return;
        // set before playing: React gives the muted attribute only as a property
        v.muted = true;
        if (typeof IntersectionObserver === 'undefined') return;
        const io = new IntersectionObserver(([e]) => {
            if (e.isIntersecting) void v.play().catch(() => undefined);
            else v.pause();
        });
        io.observe(v);
        return () => io.disconnect();
    }, [src]);
    return <video ref={ref} className="notify-video" src={src} autoPlay muted loop playsInline controls preload="auto" />;
}

/** A new message for a moment at the top; a tap opens the list. */
function NotificationToast() {
    const toast = useNotify(s => s.toast);
    useEffect(() => {
        if (!toast) return;
        const t = setTimeout(() => useNotify.setState({ toast: null }), toast.level === 'alarm' ? 15000 : 7000);
        return () => clearTimeout(t);
    }, [toast]);
    if (!toast) return null;
    return bodyPortal(
        <div className={`notify-toast level-${toast.level ?? 'info'}`} role="status">
            <button
                className="notify-toast-open"
                onClick={() => {
                    const bell = document.querySelector('.notify-bell');
                    const r = bell?.getBoundingClientRect() ?? new DOMRect(window.innerWidth / 2 - 170, 8, 0, 40);
                    useNotify.setState({ toast: null, open: r });
                }}
            >
                <NotificationRow m={toast} compact />
            </button>
            <button className="ai-close" onClick={() => useNotify.setState({ toast: null })} aria-label="Ausblenden">
                ×
            </button>
            {toast.actions && (
                <div className="notify-toast-actions">
                    <ActionButtons m={toast} />
                </div>
            )}
        </div>,
    );
}

function PictureView() {
    const src = useNotify(s => s.picture);
    useEffect(() => {
        if (!src) return;
        const key = (e: KeyboardEvent) => e.key === 'Escape' && useNotify.setState({ picture: null });
        window.addEventListener('keydown', key);
        return () => window.removeEventListener('keydown', key);
    }, [src]);
    if (!src) return null;
    return bodyPortal(
        <div className="camera-lightbox notify-lightbox" onClick={() => useNotify.setState({ picture: null })}>
            <div className="camera-lightbox-head">
                <strong>Bild</strong>
                <button onClick={() => useNotify.setState({ picture: null })}>✕ Schließen</button>
            </div>
            <img src={src} alt="" />
        </div>,
    );
}

/** Gestaltung → Benachrichtigungen */
export function NotificationSettingsPanel() {
    const settings = useEditor(s => settingsOf(s.project));
    const set = (patch: Partial<NotificationSettings>) => useEditor.getState().updateStyle({ notifications: { ...settingsOf(useEditor.getState().project), ...patch } });
    const id = notifyStateId(settings);
    const [copied, setCopied] = useState(false);
    const [show, setShow] = useState(false);
    const known = useConnection(s => s.values[id] !== undefined);
    // the editor has no bell: look at the datapoint while the settings are open
    useEffect(() => {
        setExtraSubscriptions([id], 'notify-settings');
        return () => setExtraSubscriptions([], 'notify-settings');
    }, [id]);
    return (
        <div className="notify-settings">
            <label className="field check">
                <input type="checkbox" checked={settings.enabled !== false} onChange={e => set({ enabled: e.target.checked ? undefined : false })} />
                <span>Glocke mit Benachrichtigungen zeigen</span>
            </label>
            <div className="hint-small">
                Nachrichten aus eigenen Skripten (wie bei Telegram), auch mit Foto oder Video: <code>sendTo('vis-3d.0', 'notify', …)</code> – Beispiele unten. Blockly und
                Node-RED schreiben Text oder JSON in <code>vis-3d.0.notifications.send</code>.
            </div>
            <label className="field">
                <span>Datenpunkt (nur zum Ändern)</span>
                <input value={settings.stateId ?? ''} placeholder={DEFAULT_NOTIFY_ID} onChange={e => set({ stateId: e.target.value.trim() || undefined })} />
            </label>
            {settings.enabled !== false && <div className="hint-small">{known ? '✓ Datenpunkt gefunden.' : 'Datenpunkt nicht gefunden – läuft die vis-3d-Instanz? (Adapter-Instanz in ioBroker starten)'}</div>}
            <label className="field">
                <span>Verlauf (Nachrichten)</span>
                <input
                    type="number"
                    min={1}
                    max={MAX_NOTIFY_KEEP}
                    value={settings.keep ?? DEFAULT_NOTIFY_KEEP}
                    onChange={e => {
                        const v = Math.round(Number(e.target.value));
                        if (v >= 1) set({ keep: Math.min(MAX_NOTIFY_KEEP, v) === DEFAULT_NOTIFY_KEEP ? undefined : Math.min(MAX_NOTIFY_KEEP, v) });
                    }}
                />
            </label>
            <label className="field check">
                <input type="checkbox" checked={settings.toast !== false} onChange={e => set({ toast: e.target.checked ? undefined : false })} />
                <span>Neue Nachrichten kurz einblenden</span>
            </label>
            <div className="row">
                <button
                    onClick={() =>
                        void navigator.clipboard
                            ?.writeText(NOTIFY_EXAMPLE)
                            .then(() => setCopied(true))
                            .catch(() => setShow(true))
                    }
                >
                    {copied ? '✓ Beispiele kopiert' : '📋 Beispiele kopieren'}
                </button>
                <button onClick={() => setShow(!show)}>{show ? 'Beispiele ausblenden' : 'Beispiele zeigen'}</button>
            </div>
            {show && <textarea className="notify-script" readOnly value={NOTIFY_EXAMPLE} rows={11} onFocus={e => e.currentTarget.select()} />}
            <PushDeviceList />
        </div>
    );
}
