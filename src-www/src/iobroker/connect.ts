import { create } from 'zustand';
import { energyStateIds, energyValues, type EnergyValues } from '../model/energy';
import type { EnergyConfig } from '../model/types';
import type { Backend, StateInfo, StateValue } from './backend';
import { DemoBackend } from './demoBackend';
import type { Project } from '../model/types';
import { behaviorStateIds, menuItemIds } from '../model/behaviors';
import { weatherIds } from '../model/weather';
import { homePages } from '../model/menuTarget';

/**
 * Chooses the data source at startup:
 * - `?demo`               → simulated datapoints
 * - `?host=192.168.1.5:8082` → ioBroker web adapter on another host (handy with `npm run dev`)
 * - otherwise             → the web adapter that serves this page
 *
 * Only when the page is not served by ioBroker at all (no web adapter
 * libraries, e.g. a plain web server or the dev server) does it fall back to
 * demo data. When ioBroker is expected but cannot be reached, it throws a
 * ConnectError, and the start screen says so (instead of quietly showing the
 * demo house).
 */
export async function initBackend(): Promise<Backend> {
    const params = new URLSearchParams(location.search);
    if (params.has('demo')) return setBackend(new DemoBackend(), null);

    const remote = params.get('host');
    const { SocketBackend } = await import('./socketBackend');
    if (remote) {
        const url = new URL(remote.includes('://') ? remote : `${location.protocol}//${remote}`);
        try {
            await loadScript(`${url.origin}/lib/js/socket.io.js`);
        } catch {
            throw new ConnectError('unreachable', `${url.host} ist nicht erreichbar.`);
        }
        return setBackend(await connectOrThrow(() => SocketBackend.connect({ host: url.hostname, port: Number(url.port) || undefined, protocol: url.protocol })), null);
    }

    // is there an ioBroker web adapter behind this page?
    const probe = await probeServer();
    if (probe === 'unreachable') throw new ConnectError('unreachable', 'Der Server antwortet nicht – ist ioBroker gestartet und das Gerät im Netz?');
    try {
        if (probe === 'missing') throw new Error('Kein ioBroker web-Adapter gefunden');
        await loadScript('../lib/js/socket.io.js');
        await loadScript('_socket/info.js').catch(() => undefined); // optional: socket URL of the web adapter
        if (!(window as unknown as { io?: unknown }).io) throw new Error('Kein ioBroker web-Adapter gefunden');
    } catch (e) {
        // not served by ioBroker: show what the app can do with demo data
        return setBackend(new DemoBackend(), String((e as Error)?.message ?? e));
    }
    return setBackend(await connectOrThrow(() => SocketBackend.connect({})), null);
}

/** ioBroker was expected but could not be reached. */
export class ConnectError extends Error {
    constructor(
        public kind: 'unreachable' | 'timeout',
        message: string,
    ) {
        super(message);
    }
}

async function connectOrThrow(connect: () => Promise<Backend>): Promise<Backend> {
    try {
        return await connect();
    } catch (e) {
        throw new ConnectError('timeout', String((e as Error)?.message ?? e));
    }
}

/**
 * Whether the server that delivered this page answers and has the web
 * adapter's libraries: `missing` when it answers without them (no ioBroker),
 * `unreachable` when it does not answer (the page came from the app cache).
 */
export async function probeServer(): Promise<'ok' | 'missing' | 'unreachable'> {
    try {
        const res = await fetch('../lib/js/socket.io.js', { method: 'HEAD', cache: 'no-store' });
        if (res.ok) return 'ok';
        return res.status >= 500 ? 'unreachable' : 'missing';
    } catch {
        return 'unreachable';
    }
}

function loadScript(src: string, timeoutMs = 5000): Promise<void> {
    return new Promise((resolve, reject) => {
        const el = document.createElement('script');
        el.src = src;
        const timer = setTimeout(() => reject(new Error(`Zeitüberschreitung: ${src}`)), timeoutMs);
        el.onload = () => {
            clearTimeout(timer);
            resolve();
        };
        el.onerror = () => {
            clearTimeout(timer);
            reject(new Error(`Nicht gefunden: ${src}`));
        };
        document.head.appendChild(el);
    });
}

// ---------------------------------------------------------------------------

interface ConnectionState {
    backend: Backend | null;
    /** Why the app runs on demo data although ioBroker was expected. */
    fallbackReason: string | null;
    /** The connection to ioBroker stands (false while it is lost and being re-established). */
    connected: boolean;
    values: Record<string, StateInfo | null>;
}

export const useConnection = create<ConnectionState>(() => ({ backend: null, fallbackReason: null, connected: true, values: {} }));

function setBackend(b: Backend, reason: string | null): Backend {
    useConnection.setState({ backend: b, fallbackReason: reason, connected: true });
    b.onConnectionChange?.(connected => useConnection.setState({ connected }));
    return b;
}

export const getBackend = () => useConnection.getState().backend;

/** Live value of a datapoint (undefined while unknown). */
export function useStateValue(id: string | undefined): StateValue | undefined {
    return useConnection(s => (id ? s.values[id]?.val : undefined));
}

/** Current energy values of the project's energy system. */
export function useEnergy(c: EnergyConfig | undefined): EnergyValues | null {
    const values = useConnection(s => s.values);
    if (!c) return null;
    return energyValues(c, id => (id ? values[id]?.val : undefined));
}

export function setStateValue(id: string, val: StateValue) {
    const b = getBackend();
    if (b && id) void b.setState(id, val);
}

// ---------- subscriptions follow the datapoints the project uses ----------

const active = new Map<string, () => void>();
let pending: Record<string, StateInfo | null> = {};
let flushQueued = false;

function onValue(id: string, s: StateInfo | null) {
    // a value read on request can arrive after a newer change: keep the newer one
    const known = pending[id] ?? useConnection.getState().values[id];
    if (s && known && s.ts !== undefined && known.ts !== undefined && s.ts < known.ts) return;
    pending[id] = s;
    if (!flushQueued) {
        flushQueued = true;
        // batch bursts of updates into one render
        requestAnimationFrame(() => {
            flushQueued = false;
            const batch = pending;
            pending = {};
            useConnection.setState(st => ({ values: { ...st.values, ...batch } }));
        });
    }
}

// Coming back to the page (tablet woke up, app brought to the front, network back): read all values
// again – a connection that looks open may have missed changes while the page slept
if (typeof window !== 'undefined') {
    const refresh = () => document.visibilityState === 'visible' && getBackend()?.refresh?.();
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('pageshow', refresh);
    window.addEventListener('online', refresh);
    window.addEventListener('focus', refresh);
}

/** Datapoints watched besides the project's (system status); kept whatever set syncSubscriptions gets. */
const extras = new Map<string, string[]>();
let lastWanted: string[] = [];

/** Extra datapoints per source (`key`): the system status, the open system plan, … */
export function setExtraSubscriptions(ids: Iterable<string>, key = 'health') {
    extras.set(key, [...ids]);
    syncSubscriptions(lastWanted);
}

export function syncSubscriptions(ids: Iterable<string>) {
    const b = getBackend();
    if (!b) return;
    lastWanted = [...ids];
    const wanted = new Set([...lastWanted, ...[...extras.values()].flat()].filter(Boolean));
    for (const [id, unsub] of active) {
        if (!wanted.has(id)) {
            unsub();
            active.delete(id);
        }
    }
    const added = [...wanted].filter(id => !active.has(id));
    if (!added.length) return;
    const unsub = b.subscribe(added, onValue);
    // one shared unsubscribe for the batch; only call it when all of them are gone
    let remaining = added.length;
    for (const id of added) {
        active.set(id, () => {
            if (--remaining === 0) unsub();
        });
    }
}

/** All datapoint ids referenced by a project. */
export function projectStateIds(p: Project): Set<string> {
    const ids = new Set<string>();
    for (const f of p.floors) {
        for (const o of Object.values(f.objects)) for (const b of o.behaviors ?? []) behaviorStateIds(b).forEach(id => ids.add(id));
        for (const w of Object.values(f.walls)) {
            for (const o of w.openings) {
                if (o.stateId) ids.add(o.stateId);
                if (o.blindId) ids.add(o.blindId);
                if (o.lockId) ids.add(o.lockId);
                if (o.openerId) ids.add(o.openerId);
                for (const i of o.menu?.items ?? []) menuItemIds(i).forEach(id => ids.add(id));
            }
        }
        for (const rf of f.roof?.features ?? []) if (rf.stateId) ids.add(rf.stateId);
        for (const r of Object.values(f.rooms)) {
            if (r.temperatureId) ids.add(r.temperatureId);
            for (const id of [r.humidityId, r.motionId, r.smokeId, r.particlesId, r.co2Id]) if (id) ids.add(id);
            for (const i of r.menu?.items ?? []) menuItemIds(i).forEach(id => ids.add(id));
        }
    }
    if (p.style?.weather === 'live' && p.style.weatherChannel) weatherIds(p.style.weatherChannel).forEach(id => ids.add(id));
    if (p.style?.weather === 'live' && p.style.snowStateId) ids.add(p.style.snowStateId);
    energyStateIds(p.style?.energy).forEach(id => ids.add(id));
    // the favourites menu is always on screen: its buttons show the current state
    for (const i of p.style?.favorites?.items ?? []) menuItemIds(i).forEach(id => ids.add(id));
    // the widget start page (all registers, so switching between them shows current values at once)
    if (p.style?.home?.mode === 'widgets') for (const pg of homePages(p.style.home)) for (const i of pg.menu.items) menuItemIds(i).forEach(id => ids.add(id));
    return ids;
}
