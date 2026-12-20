import { useCallback, useEffect, useState } from 'react';
import { getBackend } from '../iobroker/connect';
import { useEditor } from '../model/store';
import { notifyInstance } from '../model/notifications';
import { guessDeviceName, keyBytes, PUSH_LEVELS, pushSupport, sameKey, type PushEnv, type PushLevel } from '../model/push';

/**
 * Web Push: this device signs up with the vis-3d adapter, which then sends every
 * notification through the browser's push service – shown by the operating system,
 * also with vis-3d closed.
 */

const PREFS = 'vis3d.push';
interface Prefs {
    name?: string;
    minLevel?: PushLevel;
}
const readPrefs = (): Prefs => {
    try {
        return JSON.parse(localStorage.getItem(PREFS) ?? '{}') as Prefs;
    } catch {
        return {};
    }
};
const writePrefs = (p: Prefs) => {
    try {
        localStorage.setItem(PREFS, JSON.stringify(p));
    } catch {
        /* this device forgets it */
    }
};

function env(): PushEnv {
    const nav = navigator as Navigator & { standalone?: boolean };
    return {
        secure: window.isSecureContext,
        serviceWorker: 'serviceWorker' in navigator,
        pushManager: 'PushManager' in window,
        notification: 'Notification' in window,
        permission: 'Notification' in window ? Notification.permission : undefined,
        userAgent: navigator.userAgent,
        standalone: (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches) || nav.standalone === true,
        demo: getBackend()?.kind === 'demo',
    };
}

async function adapterCall<T = Record<string, unknown>>(command: string, message: unknown = {}): Promise<T> {
    const b = getBackend();
    if (!b?.sendTo) throw new Error('Keine Verbindung zu ioBroker');
    const instance = notifyInstance(useEditor.getState().project.style?.notifications);
    const res = (await b.sendTo(instance, command, message)) as T & { error?: string };
    if (res?.error) throw new Error(res.error);
    return res;
}

async function registration(): Promise<ServiceWorkerRegistration> {
    return (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register('./sw.js'));
}

async function currentSubscription(): Promise<PushSubscription | null> {
    if (!('serviceWorker' in navigator)) return null;
    const reg = await navigator.serviceWorker.getRegistration();
    return reg ? reg.pushManager.getSubscription() : null;
}

/** Subscribes with the adapter's key (renewed when the key changed) and tells the adapter. */
async function subscribe(prefs: Prefs): Promise<PushSubscription> {
    const { publicKey } = await adapterCall<{ publicKey: string }>('pushKey');
    const key = keyBytes(publicKey);
    const reg = await registration();
    await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (sub && !sameKey(sub.options.applicationServerKey, key)) {
        await sub.unsubscribe();
        sub = null;
    }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key as BufferSource });
    await adapterCall('pushSubscribe', { subscription: sub.toJSON(), name: prefs.name || guessDeviceName(navigator.userAgent), minLevel: prefs.minLevel ?? 'info' });
    return sub;
}

/** At the start: a device that has push keeps its sign-up up to date (quietly). */
export async function refreshPush() {
    try {
        if (!pushSupport(env()).ok || Notification.permission !== 'granted') return;
        if (await currentSubscription()) await subscribe(readPrefs());
    } catch {
        /* next start */
    }
}

/** "Push on this device" in the bell's list. */
export function PushSection() {
    const support = pushSupport(env());
    const [on, setOn] = useState<boolean | null>(null);
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
    const [prefs, setPrefs] = useState<Prefs>(readPrefs);
    useEffect(() => {
        if (!support.ok) return;
        let alive = true;
        void currentSubscription().then(s => alive && setOn(!!s && Notification.permission === 'granted'));
        return () => {
            alive = false;
        };
    }, [support.ok]);
    const run = async (what: () => Promise<string | void>) => {
        setBusy(true);
        setMsg(null);
        try {
            const text = await what();
            if (text) setMsg({ text });
        } catch (e) {
            setMsg({ text: String((e as Error)?.message ?? e), bad: true });
        } finally {
            setBusy(false);
        }
    };
    const enable = () =>
        run(async () => {
            // first, straight from the tap (Safari asks only then)
            const perm = await Notification.requestPermission();
            if (perm !== 'granted') throw new Error(perm === 'denied' ? 'Nicht erlaubt – in den Einstellungen des Geräts für diese Seite erlauben.' : 'Nicht erlaubt.');
            await subscribe(prefs);
            setOn(true);
            return 'Eingeschaltet – mit „Test“ ausprobieren.';
        });
    const disable = () =>
        run(async () => {
            const sub = await currentSubscription();
            if (sub) {
                await adapterCall('pushUnsubscribe', { endpoint: sub.endpoint }).catch(() => undefined);
                await sub.unsubscribe();
            }
            setOn(false);
        });
    const test = () =>
        run(async () => {
            const sub = await currentSubscription();
            if (!sub) throw new Error('Nicht angemeldet');
            await adapterCall('pushTest', { endpoint: sub.endpoint });
            return 'Test gesendet – kommt gleich als Systembenachrichtigung.';
        });
    const setLevel = (minLevel: PushLevel) => {
        const next = { ...prefs, minLevel };
        setPrefs(next);
        writePrefs(next);
        if (on) void run(async () => void (await subscribe(next)));
    };
    return (
        <div className="notify-push">
            <div className="notify-push-head">
                <span>📱 Push auf diesem Gerät</span>
                {support.ok && on !== null && <b className={on ? 'on' : ''}>{on ? 'an' : 'aus'}</b>}
            </div>
            {!support.ok ? (
                <div className="notify-push-hint">
                    {support.reason}
                    {support.fix && <> {support.fix}</>}
                </div>
            ) : (
                <>
                    <div className="notify-push-row">
                        <select value={prefs.minLevel ?? 'info'} onChange={e => setLevel(e.target.value as PushLevel)} disabled={busy} aria-label="Welche Nachrichten">
                            {PUSH_LEVELS.map(l => (
                                <option key={l.value} value={l.value}>
                                    {l.label}
                                </option>
                            ))}
                        </select>
                        {on ? (
                            <>
                                <button onClick={test} disabled={busy}>
                                    Test
                                </button>
                                <button onClick={disable} disabled={busy}>
                                    Ausschalten
                                </button>
                            </>
                        ) : (
                            <button className="primary" onClick={enable} disabled={busy || on === null}>
                                Einschalten
                            </button>
                        )}
                    </div>
                    {!on && <div className="notify-push-hint">Nachrichten kommen dann auch bei geschlossener App – wie bei Telegram.</div>}
                </>
            )}
            {msg && <div className={msg.bad ? 'notify-push-msg bad' : 'notify-push-msg'}>{msg.text}</div>}
        </div>
    );
}

interface DeviceInfo {
    id: string;
    name: string;
    minLevel: PushLevel;
    created: number;
    service: string;
}

/** Gestaltung → Benachrichtigungen: the devices signed up for push. */
export function PushDeviceList() {
    const [devices, setDevices] = useState<DeviceInfo[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const load = useCallback(() => {
        if (getBackend()?.kind === 'demo') return setError('In der Demo gibt es kein Push.');
        adapterCall<{ devices: DeviceInfo[] }>('pushList')
            .then(r => (setDevices(r.devices ?? []), setError(null)))
            .catch(e => setError(String((e as Error)?.message ?? e)));
    }, []);
    useEffect(load, [load]);
    return (
        <div className="push-devices">
            <h4 className="sub-head">📱 Geräte mit Push</h4>
            {error && <div className="hint-small">{error}</div>}
            {devices && devices.length === 0 && <div className="hint-small">Noch keine. Auf dem Handy in vis-3d die 🔔 öffnen und „Push auf diesem Gerät“ einschalten.</div>}
            {devices?.map(d => (
                <div key={d.id} className="push-device">
                    <span>
                        <b>{d.name}</b>
                        <small>
                            {PUSH_LEVELS.find(l => l.value === d.minLevel)?.label ?? ''} · seit {new Date(d.created).toLocaleDateString('de-DE')} · {d.service}
                        </small>
                    </span>
                    <button className="ai-close" title="Entfernen" onClick={() => void adapterCall('pushUnsubscribe', { id: d.id }).then(load, load)}>
                        ×
                    </button>
                </div>
            ))}
            <div className="hint-small">
                Push braucht HTTPS; auf iPhone/iPad die als App installierte vis-3d (ab iOS 16.4). Der ioBroker-Server schickt die Nachrichten über die Push-Dienste von Apple,
                Google bzw. Mozilla – er braucht dafür Internet.
            </div>
        </div>
    );
}
