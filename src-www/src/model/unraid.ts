import type { StateValue } from '../iobroker/backend';

/**
 * Unraid server from the datapoints of the ioBroker.unraid adapter (ingel81):
 * fixed ones (server, metrics, array, notifications) and the dynamic ones
 * found by their ids – disks (array.disks/parities/caches.<n>), Docker
 * containers (docker.containers.<name>) and VMs (vms.<name>).
 */

export type UnraidDiskKind = 'disk' | 'parity' | 'cache';

export interface UnraidDisk {
    /** e.g. "unraid.0.array.disks.3" */
    base: string;
    kind: UnraidDiskKind;
    /** Index in the adapter's list ("3"). */
    idx: string;
}

export interface UnraidContainer {
    /** e.g. "unraid.0.docker.containers.plex" */
    base: string;
    /** The sanitized name of the id (the real one is in `<base>.name`). */
    key: string;
    commands: Partial<Record<UnraidCommand, string>>;
}

export interface UnraidVm {
    base: string;
    key: string;
    commands: Partial<Record<UnraidCommand, string>>;
}

export type UnraidCommand = 'start' | 'stop' | 'restart' | 'pause' | 'resume' | 'update' | 'reboot' | 'forceStop' | 'reset';

export interface UnraidServer {
    instance: string;
    disks: UnraidDisk[];
    containers: UnraidContainer[];
    vms: UnraidVm[];
    /** ids of the fixed datapoints that exist (by their path under the instance). */
    has: Set<string>;
}

/** Fixed datapoints the widget reads (path under the instance). */
export const UNRAID_FIXED = [
    'server.name',
    'server.status',
    'server.lanip',
    'server.localurl',
    'info.os.bootTime',
    'info.os.release',
    'metrics.cpu.percentTotal',
    'metrics.memory.percentTotal',
    'metrics.memory.usedGb',
    'metrics.memory.totalGb',
    'array.state',
    'array.capacity.percentUsed',
    'array.capacity.usedGb',
    'array.capacity.totalGb',
    'array.capacity.freeGb',
    'array.parityCheck.running',
    'array.parityCheck.paused',
    'array.parityCheck.progress',
    'array.parityCheck.errors',
    'array.parityCheck.status',
    'array.parityCheck.lastDate',
    'docker.updates.availableCount',
    'docker.commands.updateAll',
    'notifications.unread.alert',
    'notifications.unread.warning',
    'notifications.unread.total',
] as const;

export const DISK_FIELDS = ['name', 'device', 'status', 'temp', 'type', 'sizeGb', 'fsUsedPercent', 'fsUsedGb', 'fsSizeGb', 'isSpinning', 'numErrors', 'warning', 'critical'] as const;
export const CONTAINER_FIELDS = ['name', 'image', 'state', 'status', 'autoStart', 'isUpdateAvailable'] as const;
export const VM_FIELDS = ['name', 'state'] as const;

const DISK_GROUPS: Record<string, UnraidDiskKind> = { disks: 'disk', parities: 'parity', caches: 'cache' };
const COMMANDS: UnraidCommand[] = ['start', 'stop', 'restart', 'pause', 'resume', 'update', 'reboot', 'forceStop', 'reset'];

/** The unraid adapter instances that have datapoints ("unraid.0", …). */
export function unraidInstances(ids: string[]): string[] {
    const out = new Set<string>();
    for (const id of ids) {
        const m = /^(unraid\.\d+)\./.exec(id);
        if (m) out.add(m[1]);
    }
    return [...out].sort();
}

/** The server of an instance from the ids of all datapoints. */
export function unraidServer(ids: string[], instance: string): UnraidServer {
    const pre = `${instance}.`;
    const disks = new Map<string, UnraidDisk>();
    const containers = new Map<string, UnraidContainer>();
    const vms = new Map<string, UnraidVm>();
    const has = new Set<string>();
    for (const id of ids) {
        if (!id.startsWith(pre)) continue;
        const rest = id.slice(pre.length);
        has.add(rest);
        let m = /^array\.(disks|parities|caches)\.([^.]+)\.([^.]+)$/.exec(rest);
        if (m && m[2] !== 'count') {
            const base = `${pre}array.${m[1]}.${m[2]}`;
            if (!disks.has(base)) disks.set(base, { base, kind: DISK_GROUPS[m[1]], idx: m[2] });
            continue;
        }
        m = /^docker\.containers\.([^.]+)\.(.+)$/.exec(rest);
        if (m) {
            const base = `${pre}docker.containers.${m[1]}`;
            const c = containers.get(base) ?? { base, key: m[1], commands: {} };
            containers.set(base, c);
            const cmd = /^commands\.(\w+)$/.exec(m[2])?.[1] as UnraidCommand | undefined;
            if (cmd && COMMANDS.includes(cmd)) c.commands[cmd] = id;
            continue;
        }
        m = /^vms\.([^.]+)\.(.+)$/.exec(rest);
        if (m && m[1] !== 'list') {
            const base = `${pre}vms.${m[1]}`;
            const v = vms.get(base) ?? { base, key: m[1], commands: {} };
            vms.set(base, v);
            const cmd = /^commands\.(\w+)$/.exec(m[2])?.[1] as UnraidCommand | undefined;
            if (cmd && COMMANDS.includes(cmd)) v.commands[cmd] = id;
        }
    }
    const order: Record<UnraidDiskKind, number> = { parity: 0, disk: 1, cache: 2 };
    const num = (s: string) => (/^\d+$/.test(s) ? Number(s) : Number.MAX_SAFE_INTEGER);
    return {
        instance,
        disks: [...disks.values()].sort((a, b) => order[a.kind] - order[b.kind] || num(a.idx) - num(b.idx) || a.idx.localeCompare(b.idx)),
        containers: [...containers.values()].sort((a, b) => a.key.localeCompare(b.key, 'de')),
        vms: [...vms.values()].sort((a, b) => a.key.localeCompare(b.key, 'de')),
        has,
    };
}

/** All datapoints the widget shows (to subscribe). */
export function unraidReadIds(s: UnraidServer): string[] {
    const pre = `${s.instance}.`;
    return [
        ...UNRAID_FIXED.filter(f => s.has.has(f)).map(f => pre + f),
        ...s.disks.flatMap(d => DISK_FIELDS.map(f => `${d.base}.${f}`)),
        ...s.containers.flatMap(c => CONTAINER_FIELDS.map(f => `${c.base}.${f}`)),
        ...s.vms.flatMap(v => VM_FIELDS.map(f => `${v.base}.${f}`)),
    ].filter(id => s.has.has(id.slice(pre.length)));
}

// ---------------------------------------------------------------- values

export function num(v: StateValue | undefined): number | undefined {
    if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
    if (typeof v === 'string' && v.trim() !== '') {
        const n = Number(v.replace(',', '.'));
        return Number.isFinite(n) ? n : undefined;
    }
    return undefined;
}

const truthy = (v: StateValue | undefined) => v === true || v === 1 || v === 'true' || v === '1';

/** "980 GB", "3,6 TB" */
export function formatGb(gb: number | undefined): string {
    if (gb === undefined) return '–';
    if (gb >= 1000) return `${(gb / 1000).toFixed(gb >= 10000 ? 0 : 1).replace('.', ',')} TB`;
    return `${Math.round(gb)} GB`;
}

/** A disk's name: the adapter's ("disk1", "parity", "cache") or one from kind and index. */
export function diskName(d: UnraidDisk, name: StateValue | undefined): string {
    if (typeof name === 'string' && name.trim()) return name.trim();
    return d.kind === 'parity' ? `Parität ${Number(d.idx) + 1 || d.idx}` : d.kind === 'cache' ? `Cache ${d.idx}` : `Disk ${d.idx}`;
}

export type DiskHealth = 'ok' | 'warn' | 'bad' | 'missing';

/** DISK_OK = fine, DISK_NP (not present) = no disk in the slot, the rest (DISK_DSBL, DISK_INVALID, DISK_WRONG …) is a fault. */
export function diskStatusHealth(status: StateValue | undefined): DiskHealth {
    const s = typeof status === 'string' ? status.trim().toUpperCase() : '';
    if (!s || s === 'DISK_OK') return 'ok';
    if (s === 'DISK_NP' || s === 'DISK_NP_DSBL') return 'missing';
    if (s === 'DISK_NEW' || s === 'DISK_NP_MISSING') return 'warn';
    return 'bad';
}

/** German text of a disk status. */
export function diskStatusText(status: StateValue | undefined): string {
    const s = typeof status === 'string' ? status.trim().toUpperCase() : '';
    const t: Record<string, string> = {
        DISK_OK: 'in Ordnung',
        DISK_NP: 'nicht vorhanden',
        DISK_NP_DSBL: 'nicht vorhanden (deaktiviert)',
        DISK_NP_MISSING: 'fehlt',
        DISK_DSBL: 'deaktiviert (emuliert)',
        DISK_DSBL_NEW: 'deaktiviert, neue Platte',
        DISK_INVALID: 'ungültig',
        DISK_WRONG: 'falsche Platte',
        DISK_NEW: 'neue Platte',
    };
    return t[s] ?? (s ? s.replace(/^DISK_/, '').toLowerCase() : '–');
}

/** Disk temperature against its limits (Unraid's defaults 45 / 55 °C for spinning disks when the adapter has none). */
export function diskTempLevel(temp: number | undefined, warning?: number, critical?: number): 'ok' | 'warn' | 'hot' {
    if (temp === undefined || temp <= 0) return 'ok';
    const crit = critical && critical > 0 ? critical : 55;
    const warn = warning && warning > 0 ? warning : 45;
    return temp >= crit ? 'hot' : temp >= warn ? 'warn' : 'ok';
}

export type RunState = 'running' | 'paused' | 'stopped' | 'unknown';

/** Docker (RUNNING, PAUSED, EXITED, CREATED …) and VM states (RUNNING, PAUSED, SHUTOFF, SHUTDOWN, CRASHED …). */
export function runState(v: StateValue | undefined): RunState {
    const s = typeof v === 'string' ? v.trim().toUpperCase() : '';
    if (!s) return 'unknown';
    if (s === 'RUNNING' || s === 'IDLE' || s === 'UP') return 'running';
    if (s === 'PAUSED' || s === 'PMSUSPENDED' || s === 'SUSPENDED') return 'paused';
    return 'stopped';
}

export const RUN_TEXT: Record<RunState, string> = { running: 'läuft', paused: 'pausiert', stopped: 'gestoppt', unknown: '–' };

/** "STARTED" → läuft; the rest (STOPPED, NEW_ARRAY, DISABLE_DISK …) as text. */
export function arrayStateText(v: StateValue | undefined): { ok: boolean; text: string } {
    const s = typeof v === 'string' ? v.trim().toUpperCase() : '';
    if (!s) return { ok: true, text: '–' };
    if (s === 'STARTED') return { ok: true, text: 'gestartet' };
    const t: Record<string, string> = { STOPPED: 'gestoppt', NEW_ARRAY: 'neues Array', RECON_DISK: 'Platte wird wiederhergestellt', DISABLE_DISK: 'Platte deaktiviert', SWAP_DSBL: 'Tausch einer deaktivierten Platte', INVALID_EXPANSION: 'ungültige Erweiterung', PARITY_NOT_BIGGEST: 'Parität nicht die größte Platte', TOO_MANY_MISSING_DISKS: 'zu viele fehlende Platten', NEW_DISK_TOO_SMALL: 'neue Platte zu klein', NO_DATA_DISKS: 'keine Datenplatten' };
    return { ok: false, text: t[s] ?? s.toLowerCase().replace(/_/g, ' ') };
}

/** "seit 12 Tagen" style uptime from the boot time (ms or ISO text). */
export function uptimeText(boot: StateValue | undefined, now = Date.now()): string | null {
    const t = typeof boot === 'number' ? (boot < 1e12 ? boot * 1000 : boot) : typeof boot === 'string' && boot ? Date.parse(boot) : NaN;
    if (!Number.isFinite(t) || t > now) return null;
    const min = Math.floor((now - t) / 60000);
    const d = Math.floor(min / 1440);
    const h = Math.floor((min % 1440) / 60);
    if (d >= 1) return `${d} T ${h} Std.`;
    return h >= 1 ? `${h} Std. ${min % 60} Min.` : `${min} Min.`;
}

/** The parity check right now: running/paused with progress, else null. */
export function parityNow(get: (path: string) => StateValue | undefined): { progress?: number; paused: boolean } | null {
    const running = truthy(get('array.parityCheck.running'));
    const paused = truthy(get('array.parityCheck.paused'));
    if (!running && !paused) return null;
    return { progress: num(get('array.parityCheck.progress')), paused };
}

// ---------------------------------------------------------------- system status

export interface UnraidProblem {
    key: string;
    title: string;
    detail: string;
}

/** What is wrong: faulty disks, hot disks, disk errors, parity errors, an array not started, unread alerts. */
export function unraidProblems(s: UnraidServer, values: Record<string, StateValue | undefined>, serverName?: string): UnraidProblem[] {
    const pre = `${s.instance}.`;
    const get = (path: string) => values[pre + path];
    const title = (what: string) => `${serverName || 'Unraid'}: ${what}`;
    const out: UnraidProblem[] = [];
    const arr = arrayStateText(get('array.state'));
    if (!arr.ok) out.push({ key: `unraid:${s.instance}:array`, title: title('Array'), detail: `Array ${arr.text}` });
    for (const d of s.disks) {
        const name = diskName(d, values[`${d.base}.name`]);
        const st = values[`${d.base}.status`];
        const h = diskStatusHealth(st);
        if (h === 'bad' || h === 'warn') out.push({ key: `unraid:${d.base}:status`, title: title(name), detail: `Platte ${diskStatusText(st)}` });
        const temp = num(values[`${d.base}.temp`]);
        if (diskTempLevel(temp, num(values[`${d.base}.warning`]), num(values[`${d.base}.critical`])) === 'hot')
            out.push({ key: `unraid:${d.base}:temp`, title: title(name), detail: `Zu heiß: ${Math.round(temp!)} °C` });
        const errors = num(values[`${d.base}.numErrors`]);
        if (errors && errors > 0) out.push({ key: `unraid:${d.base}:errors`, title: title(name), detail: `${errors} Lese-/Schreibfehler` });
    }
    const pErr = num(get('array.parityCheck.errors'));
    if (pErr && pErr > 0) out.push({ key: `unraid:${s.instance}:parity`, title: title('Paritätsprüfung'), detail: `${pErr} Fehler gefunden` });
    const alerts = num(get('notifications.unread.alert'));
    if (alerts && alerts > 0) out.push({ key: `unraid:${s.instance}:alerts`, title: title('Meldungen'), detail: `${alerts} ungelesene Warnung${alerts === 1 ? '' : 'en'} (Alert)` });
    return out;
}

/** The datapoint a problem comes from (for "since when" and the system plan). */
export function unraidProblemSource(key: string, instance: string): string {
    const m = /^unraid:(.+):(\w+)$/.exec(key);
    if (!m) return `${instance}.array.state`;
    const [, where, what] = m;
    if (where === instance) return `${instance}.${what === 'array' ? 'array.state' : what === 'parity' ? 'array.parityCheck.errors' : 'notifications.unread.alert'}`;
    return `${where}.${what === 'temp' ? 'temp' : what === 'errors' ? 'numErrors' : 'status'}`;
}
