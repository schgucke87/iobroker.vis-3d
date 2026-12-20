import type { DatapointInfo, InstanceInfo, StateInfo, StateValue } from '../iobroker/backend';
import { isTruthy } from '../iobroker/backend';
import { dreameDevice, robotFaultText, robotStatusText } from './robot';
import { unraidInstances, unraidProblems, unraidProblemSource, unraidServer } from './unraid';
import type { HealthSettings, Project } from './types';
import { energySocIds } from './energy';
import { robotErrorId } from './robot';

/**
 * System status: finds the datapoints that tell about problems in the smart
 * home (adapters that stopped, devices that do not answer, low batteries,
 * robots reporting an error) and turns their values into a problem list.
 * A problem only counts once it has lasted a while (GRACE), so a device that
 * drops out for a moment does not raise an alarm.
 */

export type HealthSourceKind = 'plan' | 'alive' | 'connection' | 'unreach' | 'reachable' | 'lowbat' | 'battery' | 'robot' | 'robotError' | 'unraid' | 'dwOffline' | 'dwBattery';

export interface HealthSource {
    /** Datapoint whose value tells about the problem. */
    id: string;
    kind: HealthSourceKind;
    /** Adapter or device name. */
    title: string;
    room?: string;
    deviceId?: string;
    /** alive / connection: the adapter instance (e.g. "hue.0"). */
    instance?: string;
    /** robot: Dreame status numbers. */
    dreame?: boolean;
    /** robotError: the robot's status datapoint (an error left in the datapoint is over while it cleans again). */
    statusId?: string;
    /** Further datapoints the source reads (unraid: the server's disks, parity check, notifications). */
    extraIds?: string[];
    /** plan: the datapoint says "true = fault". */
    invert?: boolean;
}

/**
 * Status datapoints entered by hand at the system plan's device and host nodes:
 * reported like the ones found automatically (unless one of those reads the same datapoint).
 */
export function planSources(nodes: { kind: string; stateId?: string; invert?: boolean; label?: string; noReport?: boolean }[], auto: HealthSource[]): HealthSource[] {
    const taken = new Set(auto.map(s => s.id));
    const out: HealthSource[] = [];
    for (const n of nodes) {
        if ((n.kind !== 'device' && n.kind !== 'host') || !n.stateId || n.noReport || taken.has(n.stateId)) continue;
        taken.add(n.stateId);
        out.push({ id: n.stateId, kind: 'plan', title: n.label?.trim() || (n.kind === 'host' ? 'Host' : 'Gerät'), ...(n.invert ? { invert: true } : {}) });
    }
    return out;
}

export type ProblemKind = 'adapter' | 'offline' | 'battery' | 'error';

export interface Problem {
    /** Stable key (for the ignore list). */
    key: string;
    kind: ProblemKind;
    title: string;
    detail: string;
    room?: string;
    /** Since when (ms), if known. */
    since?: number;
    deviceId?: string;
    /** The datapoint that reports it. */
    sourceId?: string;
    /** Acknowledged: still listed, but no longer counted or marked in 3D. */
    acked?: boolean;
}

/** Acknowledged problems: key → the occurrence (since) and when it was acknowledged. */
export type HealthAcks = Record<string, { since: number; at: number; /** the reporting datapoint */ source?: string }>;

/** Acknowledgements are forgotten after this time. */
export const ACK_KEEP = 30 * 24 * 3600 * 1000;

/**
 * Marks acknowledged problems. An acknowledgement holds for the occurrence it was
 * given for: when the problem goes away and comes back, it is open again.
 */
export function applyAcks(problems: Problem[], acks: HealthAcks): Problem[] {
    return problems.map(p => {
        const a = acks[p.key];
        return a && (p.since ?? 0) <= a.since ? { ...p, acked: true } : p;
    });
}

/**
 * Acknowledgements whose problem is gone: the reporting datapoint's value is known and
 * no longer a problem. They are taken back, so the problem counts again when it returns.
 */
export function solvedAcks(acks: HealthAcks, problems: Problem[], values: Record<string, unknown>): string[] {
    const current = new Set(problems.map(p => p.key));
    return Object.entries(acks)
        .filter(([k, a]) => !current.has(k) && !!a.source && values[a.source] !== undefined)
        .map(([k]) => k);
}

/** Acknowledgements without the old ones. */
export function pruneAcks(acks: HealthAcks, now = Date.now()): HealthAcks {
    return Object.fromEntries(Object.entries(acks).filter(([, a]) => a && typeof a.at === 'number' && now - a.at < ACK_KEEP));
}

/** A problem must last this long before it is reported. */
export const HEALTH_GRACE = 2 * 60 * 1000;
/** Longest waiting time that can be set (minutes): one week. */
export const MAX_DELAY_MIN = 7 * 24 * 60;

/** How long (ms) a problem of this kind must last before it is reported. */
export function kindDelay(settings: HealthSettings, kind: ProblemKind): number {
    const min = settings.delay?.[kind];
    return typeof min === 'number' && Number.isFinite(min) ? Math.max(0, Math.min(MAX_DELAY_MIN, min)) * 60000 : HEALTH_GRACE;
}
export const DEFAULT_BATTERY_LIMIT = 20;

export const PROBLEM_GROUPS: { kind: ProblemKind; label: string; icon: string }[] = [
    { kind: 'adapter', label: 'Adapter', icon: '🧩' },
    { kind: 'offline', label: 'Geräte offline', icon: '📡' },
    { kind: 'battery', label: 'Batterie schwach', icon: '🪫' },
    { kind: 'error', label: 'Gerätefehler', icon: '⚠' },
];

const DW = /^device-watcher\.\d+\./;
const INSTANCE_CONNECTION = /^([^.]+\.\d+)\.info\.connection$/;

const lastPart = (id: string) => id.split('.').pop() ?? id;

/** The device name without the datapoint's own words ("Stehlampe erreichbar" → device name when known). */
function titleOf(dp: DatapointInfo): string {
    return dp.device || dp.name || lastPart(dp.id);
}

/** Classifies a datapoint as a problem source (null when it tells nothing about problems). */
export function sourceKind(dp: DatapointInfo): HealthSourceKind | null {
    const role = (dp.role ?? '').toLowerCase();
    const last = lastPart(dp.id).toUpperCase();
    if (dp.id.startsWith('system.')) return null;
    // Homematic STICKY_UNREACH stays true until acknowledged, even when the device answers again (older hm-rpc
    // versions created it with the role indicator.unreach, and existing objects keep their role)
    if (last.includes('STICKY') || role.includes('sticky')) return null;
    if (role === 'indicator.unreach' || role === 'indicator.maintenance.unreach' || last === 'UNREACH') return 'unreach';
    if (role === 'indicator.lowbat' || role === 'indicator.maintenance.lowbat' || last === 'LOWBAT' || last === 'LOW_BAT') return 'lowbat';
    if ((role === 'indicator.reachable' || role === 'indicator.connected') && !INSTANCE_CONNECTION.test(dp.id)) return 'reachable';
    if (role === 'value.battery' && (!dp.unit || dp.unit === '%') && dp.type !== 'boolean') return 'battery';
    return null;
}

export interface SourceOptions {
    /** Battery datapoints that are no device batteries (house battery, the robot's own display). */
    exclude?: Iterable<string>;
    /** Robots of the project: status datapoint, name, Dreame numbering. */
    robots?: { statusId: string; errorId?: string; title: string; room?: string; dreame?: boolean }[];
}

/**
 * Whether an instance's info.connection says "connected". Usually true/false;
 * the MQTT broker (and a few others) write the list of connected clients as
 * text instead – any such text means connected.
 */
export function connectionOk(v: unknown): boolean {
    if (typeof v !== 'string') return isTruthy(v as never);
    const s = v.trim().toLowerCase();
    if (['', 'false', '0', 'off', 'aus', 'no', 'none', 'disconnected', 'not connected'].includes(s)) return false;
    return true;
}

/** All problem sources among the datapoints and adapter instances. */
export function healthSources(datapoints: DatapointInfo[], instances: InstanceInfo[], opts: SourceOptions = {}): HealthSource[] {
    const exclude = new Set(opts.exclude ?? []);
    const ids = new Set(datapoints.map(d => d.id));
    const out: HealthSource[] = [];
    for (const i of instances) {
        if (!i.enabled || i.mode !== 'daemon') continue;
        out.push({ id: `system.adapter.${i.id}.alive`, kind: 'alive', title: i.name || i.id, instance: i.id });
        const conn = `${i.id}.info.connection`;
        if (ids.has(conn)) out.push({ id: conn, kind: 'connection', title: i.name || i.id, instance: i.id });
    }
    // the Device-Watcher adapter already watches devices: take its lists instead of guessing
    const watcher = datapoints.filter(d => DW.test(d.id));
    const dwOffline = watcher.find(d => lastPart(d.id) === 'offlineList');
    const dwBattery = watcher.find(d => lastPart(d.id) === 'lowBatteryList');
    if (dwOffline) out.push({ id: dwOffline.id, kind: 'dwOffline', title: 'Device-Watcher' });
    if (dwBattery) out.push({ id: dwBattery.id, kind: 'dwBattery', title: 'Device-Watcher' });
    for (const dp of datapoints) {
        if (exclude.has(dp.id) || DW.test(dp.id)) continue;
        const kind = sourceKind(dp);
        if (!kind) continue;
        if (dwOffline && (kind === 'unreach' || kind === 'reachable')) continue;
        if (dwBattery && (kind === 'lowbat' || kind === 'battery')) continue;
        out.push({ id: dp.id, kind, title: titleOf(dp), room: dp.rooms[0], deviceId: dp.deviceId });
    }
    // Unraid servers (unraid adapter): disks, array, parity check and alerts
    const allIds = datapoints.map(d => d.id);
    for (const inst of unraidInstances(allIds)) {
        const server = unraidServer(allIds, inst);
        const pre = `${inst}.`;
        const extra = [
            ...['server.name', 'array.state', 'array.parityCheck.errors', 'notifications.unread.alert'].filter(f => server.has.has(f)).map(f => pre + f),
            ...server.disks.flatMap(d => ['name', 'status', 'temp', 'warning', 'critical', 'numErrors'].map(f => `${d.base}.${f}`)).filter(id => ids.has(id)),
        ];
        if (extra.length) out.push({ id: extra[0], kind: 'unraid', title: 'Unraid', instance: inst, extraIds: extra });
    }
    for (const r of opts.robots ?? []) {
        // the error datapoint first: its text beats the status's plain "Fehler"
        if (r.errorId) out.push({ id: r.errorId, kind: 'robotError', title: r.title, room: r.room, dreame: r.dreame, statusId: r.statusId });
        out.push({ id: r.statusId, kind: 'robot', title: r.title, room: r.room, dreame: r.dreame });
    }
    return out;
}

/** Which problem kind a source reports. */
export const SOURCE_PROBLEM: Record<HealthSourceKind, ProblemKind> = {
    plan: 'offline',
    alive: 'adapter',
    connection: 'adapter',
    unreach: 'offline',
    reachable: 'offline',
    dwOffline: 'offline',
    lowbat: 'battery',
    battery: 'battery',
    dwBattery: 'battery',
    robot: 'error',
    robotError: 'error',
    unraid: 'error',
};

/** Whether a problem kind is reported with these settings. */
export const kindEnabled = (settings: HealthSettings, kind: ProblemKind) => !settings.kinds || settings.kinds.includes(kind);

export const OK_WORDS = new Set(['true', 'on', 'an', 'ein', 'ok', 'online', 'connected', 'verbunden', 'up', 'running', 'läuft', 'alive', 'ready', 'reachable', 'erreichbar', 'started', 'active', 'aktiv']);
export const FAULT_WORDS = new Set(['false', 'off', 'aus', 'offline', 'disconnected', 'getrennt', 'down', 'error', 'fehler', 'failed', 'fault', 'stopped', 'dead', 'unreachable', 'nicht erreichbar', 'inactive', 'inaktiv', 'unknown', 'n/a']);

/** A status datapoint: truthy = fine (unless inverted); the value shown when it is not a plain yes/no. */
export function datapointStatus(v: StateInfo | null | undefined, invert?: boolean): { status: 'ok' | 'error' | 'unknown'; text: string } {
    if (!v || v.val === null || v.val === undefined) return { status: 'unknown', text: 'kein Wert' };
    const val = v.val;
    let good: boolean;
    let plain = true;
    if (typeof val === 'string') {
        const s = val.trim().toLowerCase();
        if (FAULT_WORDS.has(s)) good = false;
        else if (OK_WORDS.has(s)) good = true;
        else if (s !== '' && Number.isFinite(Number(s.replace(',', '.')))) good = Number(s.replace(',', '.')) > 0;
        else good = s !== '';
        // a status text ("online", "STARTED") is shown as it is
        plain = s === 'true' || s === 'false';
    } else good = isTruthy(val);
    const ok = good !== !!invert;
    return { status: ok ? 'ok' : 'error', text: plain ? (ok ? 'ok' : 'gestört') : String(val) };
}

/** Words of a status text that tell the device is not reachable (else it is reported as a device fault). */
const OFFLINE_WORDS = /^(false|off|aus|offline|disconnected|getrennt|down|dead|unreachable|nicht erreichbar|inactive|inaktiv|gestört)$/i;

const KIND_ORDER: Record<ProblemKind, number> = { adapter: 0, offline: 1, battery: 2, error: 3 };

/** The current problems, from the sources' values. */
export function healthProblems(
    sources: HealthSource[],
    values: Record<string, StateInfo | null | undefined>,
    settings: HealthSettings = {},
    now = Date.now(),
): Problem[] {
    const limit = settings.battery ?? DEFAULT_BATTERY_LIMIT;
    const ignore = new Set(settings.ignore ?? []);
    const found = new Map<string, Problem>();
    const add = (p: Problem, s: StateInfo) => {
        const since = p.since ?? s.lc ?? s.ts;
        if (since && now - since < kindDelay(settings, p.kind)) return;
        if (ignore.has(p.key) || found.has(p.key)) return;
        found.set(p.key, { ...p, since });
    };
    const stopped = new Set<string>();
    // adapters first: a stopped adapter is not also "not connected"
    const ordered = [...sources].sort((a, b) => Number(b.kind === 'alive') - Number(a.kind === 'alive'));
    for (const src of ordered) {
        if (src.kind !== 'plan' && !kindEnabled(settings, SOURCE_PROBLEM[src.kind])) continue;
        const s = values[src.id];
        if (!s) continue;
        const v = s.val;
        const device = src.deviceId ?? src.id;
        const base = { title: src.title, room: src.room, deviceId: src.deviceId, sourceId: src.id };
        switch (src.kind) {
            case 'plan': {
                const st = datapointStatus(s, src.invert);
                if (st.status !== 'error') break;
                const kind: ProblemKind = OFFLINE_WORDS.test(st.text) ? 'offline' : 'error';
                if (!kindEnabled(settings, kind)) break;
                const detail = st.text === 'gestört' ? (kind === 'offline' ? 'Nicht erreichbar' : 'Meldet eine Störung') : kind === 'offline' ? 'Nicht erreichbar' : `Status: ${st.text}`;
                add({ ...base, key: `${kind}:plan:${src.id}`, kind, detail }, s);
                break;
            }
            case 'alive':
                if (v === null || isTruthy(v)) break;
                stopped.add(src.instance!);
                add({ ...base, key: `adapter:${src.instance}`, kind: 'adapter', title: `${src.title} (${src.instance})`, detail: 'Adapter läuft nicht' }, s);
                break;
            case 'connection':
                if (v === null || connectionOk(v) || stopped.has(src.instance!)) break;
                add({ ...base, key: `connection:${src.instance}`, kind: 'adapter', title: `${src.title} (${src.instance})`, detail: 'Keine Verbindung zum Gerät/Dienst' }, s);
                break;
            case 'unreach':
                if (isTruthy(v)) add({ ...base, key: `offline:${device}`, kind: 'offline', detail: 'Nicht erreichbar' }, s);
                break;
            case 'reachable':
                if (v !== null && !isTruthy(v)) add({ ...base, key: `offline:${device}`, kind: 'offline', detail: 'Nicht erreichbar' }, s);
                break;
            case 'lowbat':
                if (isTruthy(v)) add({ ...base, key: `battery:${device}`, kind: 'battery', detail: 'Batterie schwach' }, s);
                break;
            case 'battery': {
                const n = typeof v === 'number' ? v : typeof v === 'string' ? parseFloat(v) : NaN;
                if (Number.isFinite(n) && n < limit) add({ ...base, key: `battery:${device}`, kind: 'battery', detail: `Batterie ${Math.round(n)} %` }, s);
                break;
            }
            case 'robot': {
                const text = robotError(v, src.dreame);
                if (text) add({ ...base, key: robotKey(src.id), kind: 'error', detail: text }, s);
                break;
            }
            case 'robotError': {
                const text = robotFaultText(v, null, src.dreame, src.statusId ? values[src.statusId]?.val : undefined);
                if (text) add({ ...base, key: robotKey(src.statusId ?? src.id), kind: 'error', detail: text }, s);
                break;
            }
            case 'unraid': {
                const ids = src.extraIds ?? [src.id];
                const server = unraidServer(ids, src.instance!);
                const vals: Record<string, StateValue | undefined> = {};
                for (const id of ids) vals[id] = values[id]?.val;
                const name = vals[`${src.instance}.server.name`];
                for (const p of unraidProblems(server, vals, typeof name === 'string' ? name : undefined)) {
                    // since when: the datapoint that tells it
                    const at = unraidProblemSource(p.key, src.instance!);
                    add({ key: p.key, kind: 'error', title: p.title, detail: p.detail, sourceId: at }, values[at] ?? s);
                }
                break;
            }
            case 'dwOffline':
                for (const e of watcherList(v)) add({ key: `offline:dw:${e.name}`, kind: 'offline', title: e.name, detail: e.detail || 'Nicht erreichbar', room: e.room, sourceId: src.id }, { ...s, ts: 0, lc: 0 });
                break;
            case 'dwBattery':
                for (const e of watcherList(v)) add({ key: `battery:dw:${e.name}`, kind: 'battery', title: e.name, detail: e.detail ? `Batterie ${e.detail}` : 'Batterie schwach', room: e.room, sourceId: src.id }, { ...s, ts: 0, lc: 0 });
                break;
        }
    }
    return [...found.values()].sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.title.localeCompare(b.title, 'de'));
}

/** One problem per robot: keyed by the Dreame device (several objects may show the same robot), else by its status datapoint. */
const robotKey = (statusId: string) => `error:${dreameDevice(statusId) ?? statusId}`;

/** The robot's status as an error text, or null when it is fine. */
export function robotError(v: StateValue | undefined, dreame?: boolean): string | null {
    if (v === undefined || v === null || v === '') return null;
    if (dreame && Number(v) === 12) return 'Meldet einen Fehler';
    const text = robotStatusText(v, null, dreame) ?? '';
    return /fehler|error|stuck|festgefahren/i.test(text) ? text : null;
}

/** Entries of a Device-Watcher list (JSON array of objects). */
export function watcherList(v: StateValue | undefined): { name: string; detail?: string; room?: string }[] {
    if (typeof v !== 'string' || !v.trim()) return [];
    let arr: unknown;
    try {
        arr = JSON.parse(v);
    } catch {
        return [];
    }
    if (!Array.isArray(arr)) return [];
    const out: { name: string; detail?: string; room?: string }[] = [];
    for (const e of arr) {
        if (!e || typeof e !== 'object') continue;
        const o = e as Record<string, unknown>;
        const name = String(o.Device ?? o.device ?? o.Name ?? o.name ?? '').trim();
        if (!name || name === '--none--') continue;
        const detail = o.Battery ?? o.battery ?? o['Last contact'] ?? o.lastContact;
        const adapter = o.Adapter ?? o.adapter;
        out.push({
            name: adapter ? `${name} (${adapter})` : name,
            ...(detail !== undefined && detail !== '' ? { detail: String(detail) } : {}),
            ...(typeof o.Room === 'string' && o.Room ? { room: o.Room } : {}),
        });
    }
    return out;
}

/** "seit 5 Min." / "seit 3 Std." / "seit 2 Tagen" */
export function sinceText(since: number | undefined, now = Date.now()): string {
    if (!since) return '';
    const min = Math.max(0, Math.round((now - since) / 60000));
    if (min < 60) return `seit ${Math.max(1, min)} Min.`;
    const h = Math.round(min / 60);
    if (h < 48) return `seit ${h} Std.`;
    return `seit ${Math.round(h / 24)} Tagen`;
}

/** Whether a datapoint belongs to a problem: the reporting datapoint itself or a datapoint of the same device. */
export function problemMatcher(problems: Problem[], datapoints: { id: string; deviceId?: string }[]) {
    const byState = new Map<string, Problem>();
    const byDevice = new Map<string, Problem>();
    for (const p of problems) {
        if (p.sourceId && p.kind !== 'adapter' && !p.key.includes(':dw:')) byState.set(p.sourceId, p);
        if (p.deviceId) byDevice.set(p.deviceId, p);
    }
    for (const d of datapoints) {
        const p = d.deviceId ? byDevice.get(d.deviceId) : undefined;
        if (p && !byState.has(d.id)) byState.set(d.id, p);
    }
    return (id: string | undefined): Problem | undefined => {
        if (!id) return undefined;
        const hit = byState.get(id);
        if (hit) return hit;
        for (const [dev, p] of byDevice) if (id.startsWith(`${dev}.`)) return p;
        return undefined;
    };
}

/** The settings with problems hidden for good (`hide`) or shown again; their titles kept for the list of hidden ones. */
export function hideProblems(settings: HealthSettings, problems: Pick<Problem, 'key' | 'title' | 'detail'>[], hide = true): HealthSettings {
    const keys = problems.map(p => p.key);
    const ignore = (settings.ignore ?? []).filter(k => !keys.includes(k));
    const labels = { ...settings.ignoreLabels };
    for (const p of problems) {
        if (hide) labels[p.key] = p.detail ? `${p.title} – ${p.detail}` : p.title;
        else delete labels[p.key];
    }
    return { ...settings, ignore: hide ? [...ignore, ...keys] : ignore, ignoreLabels: Object.keys(labels).length ? labels : undefined };
}

/** How a hidden problem is listed: its stored title, else its key made readable ("offline: hue.0.lampe"). */
export function hiddenLabel(settings: HealthSettings, key: string): string {
    return settings.ignoreLabels?.[key] ?? key.replace(/^(\w+):/, (_, kind: string) => `${PROBLEM_KIND_LABELS[kind] ?? kind}: `);
}

const PROBLEM_KIND_LABELS: Record<string, string> = { adapter: 'Adapter', offline: 'Nicht erreichbar', battery: 'Batterie', error: 'Gerätefehler', connection: 'Verbindung' };

/** Robots and batteries of the project that are not device batteries (energy storage, robots). */
export function healthOptions(p: Project) {
    const robots: { statusId: string; errorId?: string; title: string; dreame?: boolean }[] = [];
    const exclude: string[] = [];
    exclude.push(...energySocIds(p.style?.energy));
    for (const f of p.floors ?? [])
        for (const o of Object.values(f.objects ?? {}))
            for (const b of o.behaviors ?? []) {
                if (b.type !== 'robot') continue;
                if (b.statusId) robots.push({ statusId: b.statusId, errorId: robotErrorId(b), title: o.name || 'Saugroboter', dreame: !!dreameDevice(b.statusId) });
                if (b.batteryId) exclude.push(b.batteryId);
            }
    return { robots, exclude };
}
