import type { InstanceInfo, StateInfo } from '../iobroker/backend';
import { isTruthy } from '../iobroker/backend';
import type { HealthSource, Problem } from './health';
import type { MenuItem } from './types';

/**
 * System plan: a schematic of the smart home (hosts, adapters, devices, device
 * groups and ordinary widgets on pages, connected by lines). Each node shows its
 * state from the system status; a node behind a failed one is shown greyed out
 * ("blocked"), so the cause stands out.
 */

export type PlanNodeKind = 'host' | 'adapter' | 'device' | 'group' | 'widget' | 'label';

export interface PlanNode {
    id: string;
    kind: PlanNodeKind;
    /** Position and size in grid cells. */
    x: number;
    y: number;
    w: number;
    h: number;
    label?: string;
    icon?: string;
    /** host: datapoint that tells it is reachable (empty: the connection to ioBroker); device: any status datapoint. */
    stateId?: string;
    /** host / device: the datapoint says "true = fault". */
    invert?: boolean;
    /** adapter: the instance ("hue.0"), or "*" for all adapters. */
    instance?: string;
    /** device: the device id (zigbee.0.00158d…). */
    deviceId?: string;
    /** group: id prefix of the devices (usually an adapter instance, "zigbee.0"). */
    prefix?: string;
    /** widget: an ordinary menu element. */
    item?: MenuItem;
    /** adapter / device / group: its problems are not reported in the system status (with "only what the plan covers"). */
    noReport?: boolean;
    /** A link opened from the node, e.g. the device's web interface. */
    url?: string;
}

/**
 * A node's link as an address to open: "192.168.1.5" or "fritz.box" become http://…;
 * only web addresses (http, https) are opened, nothing else (e.g. javascript:).
 */
export function planLinkUrl(raw: string | undefined): string | null {
    const v = raw?.trim();
    if (!v) return null;
    const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `http://${v.replace(/^\/+/, '')}`;
    try {
        const u = new URL(withScheme);
        return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
    } catch {
        return null;
    }
}

/** The ioBroker admin's page of an adapter instance (admin on port 8081 of the host serving this page). */
export function adminInstanceUrl(instance: string, loc: { protocol: string; hostname: string } = location): string {
    return `${loc.protocol}//${loc.hostname}:8081/#tab-instances/config/system.adapter.${instance}`;
}

export interface PlanLink {
    id: string;
    /** Upstream node (e.g. the gateway) … */
    from: string;
    /** … and the node that depends on it. */
    to: string;
}

export interface PlanPage {
    id: string;
    title: string;
    nodes: PlanNode[];
    links: PlanLink[];
}

export interface SystemPlan {
    version: 1;
    pages: PlanPage[];
}

export const ALL_ADAPTERS = '*';

/** Grid cell in pixels. */
export const PLAN_CELL = 20;

export const NODE_KINDS: Record<PlanNodeKind, { label: string; icon: string; w: number; h: number }> = {
    host: { label: 'Host / Gateway', icon: '🖥', w: 8, h: 3 },
    adapter: { label: 'Adapter-Instanz', icon: '🧩', w: 8, h: 3 },
    device: { label: 'Gerät', icon: '📟', w: 8, h: 3 },
    group: { label: 'Gerätegruppe', icon: '🗂', w: 8, h: 3 },
    widget: { label: 'Widget', icon: '🔲', w: 5, h: 4 },
    label: { label: 'Beschriftung', icon: 'T', w: 8, h: 2 },
};

export type NodeStatus = 'ok' | 'warn' | 'error' | 'unknown' | 'blocked' | 'none';

export interface NodeState {
    status: NodeStatus;
    /** Short status line ("läuft", "2 von 42 offline"). */
    text: string;
    /** Open problems that belong to the node. */
    problems: Problem[];
    /** blocked: the node it depends on that has failed. */
    cause?: string;
}

export interface PlanContext {
    /** Open (not acknowledged) problems. */
    problems: Problem[];
    sources: HealthSource[];
    instances: InstanceInfo[];
    values: Record<string, StateInfo | null | undefined>;
    /** The connection to ioBroker stands. */
    connected: boolean;
}

const DEVICE_SOURCES = new Set(['unreach', 'reachable', 'lowbat', 'battery', 'robot']);
const under = (id: string | undefined, prefix: string) => !!id && (id === prefix || id.startsWith(`${prefix}.`));

/** Daemon instances that are switched on (the ones expected to run). */
const runningExpected = (instances: InstanceInfo[]) => instances.filter(i => i.enabled && i.mode === 'daemon');

/** The devices (with a problem indicator) under an id prefix. */
export function devicesUnder(sources: HealthSource[], prefix: string): Set<string> {
    const out = new Set<string>();
    for (const s of sources) if (DEVICE_SOURCES.has(s.kind) && under(s.id, prefix)) out.add(s.deviceId ?? s.id);
    return out;
}

const worst = (ps: Problem[]): NodeStatus => (ps.some(p => p.kind !== 'battery') ? 'error' : ps.length ? 'warn' : 'ok');

/** Node kinds whose problems come from the system status. */
export const REPORTING_KINDS: ReadonlySet<PlanNodeKind> = new Set(['adapter', 'device', 'group']);

/** Whether a problem belongs to a node (the problems the node shows). */
export function nodeCovers(n: PlanNode, p: Problem): boolean {
    switch (n.kind) {
        case 'adapter':
            if (p.kind !== 'adapter') return false;
            return !n.instance || n.instance === ALL_ADAPTERS || p.key.split(':')[1] === n.instance;
        case 'device':
            return !!n.deviceId && (p.deviceId === n.deviceId || under(p.sourceId, n.deviceId));
        case 'group':
            return !!n.prefix && p.kind !== 'adapter' && (under(p.deviceId, n.prefix) || under(p.sourceId, n.prefix));
        default:
            return false;
    }
}

/**
 * "Only what the plan covers": whether a problem is reported – it belongs to
 * a node on any page that has reporting on.
 */
export function planCovers(plan: SystemPlan | null, p: Problem): boolean {
    return !!plan?.pages.some(pg => pg.nodes.some(n => REPORTING_KINDS.has(n.kind) && !n.noReport && nodeCovers(n, p)));
}

const OK_WORDS = new Set(['true', 'on', 'an', 'ein', 'ok', 'online', 'connected', 'verbunden', 'up', 'running', 'läuft', 'alive', 'ready', 'reachable', 'erreichbar', 'started', 'active', 'aktiv']);
const FAULT_WORDS = new Set(['false', 'off', 'aus', 'offline', 'disconnected', 'getrennt', 'down', 'error', 'fehler', 'failed', 'fault', 'stopped', 'dead', 'unreachable', 'nicht erreichbar', 'inactive', 'inaktiv', 'unknown', 'n/a']);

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

/** The node's own state, without its dependencies. */
export function nodeState(n: PlanNode, ctx: PlanContext): NodeState {
    switch (n.kind) {
        case 'host': {
            if (!n.stateId) return ctx.connected ? { status: 'ok', text: 'verbunden', problems: [] } : { status: 'error', text: 'Verbindung verloren', problems: [] };
            const own = datapointStatus(ctx.values[n.stateId], n.invert);
            const text = own.text === 'ok' ? 'erreichbar' : own.text === 'gestört' ? 'nicht erreichbar' : own.text;
            return { status: own.status, text, problems: [] };
        }
        case 'adapter': {
            if (!n.instance || n.instance === ALL_ADAPTERS) {
                const expected = runningExpected(ctx.instances);
                const problems = ctx.problems.filter(p => nodeCovers(n, p));
                const reported = new Set(problems.map(p => p.key.split(':')[1]));
                if (!expected.length) return { status: 'unknown', text: 'keine Adapter', problems };
                // not running: reported, or alive false (still waiting, ignored or not reported) – and those without a value
                const down = expected.filter(i => reported.has(i.id) || (ctx.values[`system.adapter.${i.id}.alive`] && !isTruthy(ctx.values[`system.adapter.${i.id}.alive`]!.val)));
                const unknown = expected.filter(i => !down.includes(i) && !ctx.values[`system.adapter.${i.id}.alive`]);
                const running = expected.length - down.length - unknown.length;
                const names = (list: InstanceInfo[]) => (list.length <= 2 ? list.map(i => i.id).join(', ') : `${list.length}`);
                const parts = [`${running}/${expected.length} laufen`];
                if (down.length) parts.push(`aus: ${names(down)}`);
                if (unknown.length) parts.push(`ohne Status: ${names(unknown)}`);
                return {
                    status: problems.length ? 'error' : down.length ? 'warn' : unknown.length === expected.length ? 'unknown' : 'ok',
                    text: parts.join(' · '),
                    problems,
                };
            }
            const problems = ctx.problems.filter(p => nodeCovers(n, p));
            if (problems.length) return { status: 'error', text: problems[0].detail, problems };
            const alive = ctx.values[`system.adapter.${n.instance}.alive`];
            const inst = ctx.instances.find(i => i.id === n.instance);
            if (inst && !inst.enabled) return { status: 'unknown', text: 'ausgeschaltet', problems };
            if (!alive) return { status: 'unknown', text: inst ? 'kein Wert' : 'unbekannt', problems };
            return { status: 'ok', text: 'läuft', problems };
        }
        case 'device': {
            if (!n.deviceId && !n.stateId) return { status: 'unknown', text: 'kein Gerät gewählt', problems: [] };
            const problems = n.deviceId ? ctx.problems.filter(p => nodeCovers(n, p)) : [];
            // any datapoint as its status, like a host: true (or "false" with "true = fault") is fine
            const own = n.stateId ? datapointStatus(ctx.values[n.stateId], n.invert) : null;
            const st = own?.status === 'error' ? 'error' : own?.status === 'unknown' && !problems.length ? 'unknown' : worst(problems);
            const texts = [...(own && (own.status !== 'ok' || !problems.length) ? [own.text] : []), ...problems.map(p => p.detail)];
            return { status: st, text: texts.join(' · ') || 'ok', problems };
        }
        case 'group': {
            if (!n.prefix) return { status: 'unknown', text: 'keine Gruppe gewählt', problems: [] };
            const devices = devicesUnder(ctx.sources, n.prefix);
            const problems = ctx.problems.filter(p => nodeCovers(n, p));
            const offline = problems.filter(p => p.kind === 'offline').length;
            const battery = problems.filter(p => p.kind === 'battery').length;
            const errors = problems.length - offline - battery;
            const parts = [`${devices.size} ${devices.size === 1 ? 'Gerät' : 'Geräte'}`];
            if (offline) parts.push(`${offline} offline`);
            if (battery) parts.push(`${battery} Batterie`);
            if (errors) parts.push(`${errors} Fehler`);
            return { status: worst(problems), text: parts.join(' · '), problems };
        }
        default:
            return { status: 'none', text: '', problems: [] };
    }
}

/** Open problems no node of the plan shows (they would go unnoticed in the plan). */
export function uncoveredProblems(plan: SystemPlan | null, problems: Problem[]): Problem[] {
    const nodes = (plan?.pages ?? []).flatMap(pg => pg.nodes).filter(n => REPORTING_KINDS.has(n.kind));
    return problems.filter(p => !nodes.some(n => nodeCovers(n, p)));
}

/** The device id a device node for a problem watches (its device, else the datapoint's parent). */
export function problemDeviceId(p: Problem): string | undefined {
    if (p.deviceId) return p.deviceId;
    // Device-Watcher entries only name the device; their datapoint is the watcher's list
    if (!p.sourceId || p.key.includes(':dw:')) return undefined;
    const parts = p.sourceId.split('.');
    return parts.length > 3 ? parts.slice(0, -1).join('.') : p.sourceId;
}

/** States of all nodes of a page; nodes behind a failed node are "blocked". */
export function pageStates(page: PlanPage, ctx: PlanContext): Record<string, NodeState> {
    const states: Record<string, NodeState> = {};
    for (const n of page.nodes) states[n.id] = nodeState(n, ctx);
    const byId = new Map(page.nodes.map(n => [n.id, n]));
    const down = new Map<string, string[]>();
    for (const l of page.links) if (byId.has(l.from) && byId.has(l.to)) down.set(l.from, [...(down.get(l.from) ?? []), l.to]);
    for (const n of page.nodes) {
        if (states[n.id].status !== 'error') continue;
        const cause = n.label || NODE_KINDS[n.kind].label;
        const queue = [...(down.get(n.id) ?? [])];
        const seen = new Set([n.id]);
        while (queue.length) {
            const id = queue.shift()!;
            if (seen.has(id)) continue;
            seen.add(id);
            const s = states[id];
            if (s.status !== 'none' && s.status !== 'blocked') states[id] = { ...s, status: 'blocked', cause };
            queue.push(...(down.get(id) ?? []));
        }
    }
    return states;
}

export type LinkStatus = 'ok' | 'warn' | 'broken' | 'blocked';

export function linkStatus(l: PlanLink, states: Record<string, NodeState>): LinkStatus {
    const a = states[l.from]?.status;
    const b = states[l.to]?.status;
    if (a === 'error' || a === 'blocked') return 'blocked';
    if (b === 'error') return 'broken';
    if (b === 'blocked') return 'blocked';
    if (b === 'warn') return 'warn';
    return 'ok';
}

/** Where the line between two boxes leaves the first box (centre to centre, clipped at the border). */
export function edgePoint(box: { x: number; y: number; w: number; h: number }, toward: { x: number; y: number }): { x: number; y: number } {
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    const dx = toward.x - cx;
    const dy = toward.y - cy;
    if (!dx && !dy) return { x: cx, y: cy };
    const t = Math.min(dx ? box.w / 2 / Math.abs(dx) : Infinity, dy ? box.h / 2 / Math.abs(dy) : Infinity);
    return { x: cx + dx * t, y: cy + dy * t };
}

/** Size of a page's content in cells. */
export function pageBounds(page: PlanPage): { w: number; h: number } {
    let w = 0;
    let h = 0;
    for (const n of page.nodes) {
        w = Math.max(w, n.x + n.w);
        h = Math.max(h, n.y + n.h);
    }
    return { w, h };
}

/** A free spot for a new node: below the content, at the left. */
export function freeSpot(page: PlanPage): { x: number; y: number } {
    const b = pageBounds(page);
    return { x: 1, y: page.nodes.length ? b.h + 1 : 1 };
}

let counter = 0;
const newId = (p: string) => `${p}${Date.now().toString(36)}${(counter++).toString(36)}`;

/** Columns of the suggestion: ioBroker's adapter categories (common.type), put together. */
const CATEGORY_OF: Record<string, string> = {
    'iot-systems': 'smarthome',
    hardware: 'smarthome',
    protocols: 'smarthome',
    lighting: 'light',
    'climate-control': 'climate',
    weather: 'climate',
    energy: 'energy',
    metering: 'energy',
    multimedia: 'media',
    household: 'home',
    garden: 'home',
    vehicle: 'home',
    health: 'home',
    network: 'network',
    infrastructure: 'network',
    communication: 'network',
    messaging: 'network',
    alarm: 'security',
};

export const CATEGORIES: Record<string, { label: string; icon: string }> = {
    smarthome: { label: 'Smarthome & Funk', icon: '📡' },
    light: { label: 'Licht', icon: '💡' },
    climate: { label: 'Klima & Wetter', icon: '🌡' },
    energy: { label: 'Energie', icon: '⚡' },
    media: { label: 'Multimedia', icon: '🎵' },
    home: { label: 'Haushalt & Garten', icon: '🏡' },
    network: { label: 'Netzwerk & Dienste', icon: '🌐' },
    security: { label: 'Sicherheit', icon: '🚨' },
    other: { label: 'Sonstige', icon: '🧩' },
};

/** At most this many columns; the smallest categories go into "Sonstige". */
const MAX_COLUMNS = 6;

/**
 * A first plan from what is known: ioBroker with "all adapters" next to it, below it one column per
 * adapter category, and in each column the adapters that have devices, each with its device group below.
 * The lines run at right angles (see linkPath), so none crosses a node.
 */
export function suggestPage(ctx: Pick<PlanContext, 'sources' | 'instances'>, title = 'System'): PlanPage {
    const nodes: PlanNode[] = [];
    const links: PlanLink[] = [];
    const node = (n: Omit<PlanNode, 'id'>) => {
        const full = { ...n, id: newId('n') };
        nodes.push(full);
        return full;
    };
    const link = (from: PlanNode, to: PlanNode) => links.push({ id: newId('l'), from: from.id, to: to.id });
    const withDevices = runningExpected(ctx.instances)
        .filter(i => devicesUnder(ctx.sources, i.id).size > 0)
        .sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id, 'de'));
    // adapters per category; beyond MAX_COLUMNS the smallest ones are put together
    const byCat = new Map<string, InstanceInfo[]>();
    for (const i of withDevices) {
        const c = CATEGORY_OF[i.type ?? ''] ?? 'other';
        byCat.set(c, [...(byCat.get(c) ?? []), i]);
    }
    // most devices first; beyond MAX_COLUMNS the smallest categories go into "Sonstige"
    const count = (list: InstanceInfo[]) => list.reduce((n, i) => n + devicesUnder(ctx.sources, i.id).size, 0);
    let cats = [...byCat.entries()].sort((a, b) => count(b[1]) - count(a[1]) || a[0].localeCompare(b[0]));
    if (cats.length > MAX_COLUMNS) {
        const keep = cats.filter(([c]) => c !== 'other').slice(0, MAX_COLUMNS - 1);
        const rest = cats.filter(c => !keep.includes(c)).flatMap(([, list]) => list);
        cats = [...keep, ['other', rest]];
    }
    // room left: long columns are split, so the plan is not one long column
    const columns: { cat: string; list: InstanceInfo[]; part: number }[] = cats.map(([cat, list]) => ({ cat, list, part: 0 }));
    for (;;) {
        if (columns.length >= MAX_COLUMNS) break;
        const longest = columns.reduce((a, b) => (b.list.length > a.list.length ? b : a));
        if (longest.list.length <= 3) break;
        const half = Math.ceil(longest.list.length / 2);
        const at = columns.indexOf(longest);
        columns.splice(at, 1, { ...longest, list: longest.list.slice(0, half) }, { cat: longest.cat, list: longest.list.slice(half), part: longest.part + 1 });
    }
    const colW = 12;
    // number the parts of a split category in order
    const seen = new Map<string, number>();
    for (const c of columns) {
        c.part = seen.get(c.cat) ?? 0;
        seen.set(c.cat, c.part + 1);
    }
    const width = Math.max(2, columns.length) * colW;
    const hostX = Math.max(1, Math.round(width / 2 - 9));
    const host = node({ kind: 'host', label: 'ioBroker', icon: '🖥', x: hostX, y: 1, w: 8, h: 3 });
    const all = node({ kind: 'adapter', instance: ALL_ADAPTERS, label: 'Alle Adapter', icon: '🧩', x: hostX + 10, y: 1, w: 8, h: 3 });
    link(host, all);
    columns.forEach(({ cat, list, part }, ci) => {
        const x = 1 + ci * colW;
        const head = node({ kind: 'label', label: part ? `${CATEGORIES[cat].label} (${part + 1})` : CATEGORIES[cat].label, icon: CATEGORIES[cat].icon, x, y: 6, w: 10, h: 2 });
        link(host, head);
        list.forEach((inst, j) => {
            const y = 9 + j * 8;
            const a = node({ kind: 'adapter', instance: inst.id, label: inst.name || inst.id, icon: '🧩', x: x + 2, y, w: 8, h: 3 });
            const g = node({ kind: 'group', prefix: inst.id, label: `Geräte ${inst.name || inst.id}`, icon: '🗂', x: x + 2, y: y + 4, w: 8, h: 3 });
            link(head, a);
            link(a, g);
        });
    });
    return { id: newId('p'), title, nodes, links };
}

type Box = { x: number; y: number; w: number; h: number };

/**
 * The course of a line between two nodes (in the same units as the boxes):
 * - target below and slightly indented (a column under its heading): down a "spine" left of the
 *   target, then into its side – the lines of a column share the spine and pass no node;
 * - target below otherwise: down, across halfway between the two, down into the target (a bus,
 *   shared by all targets of the row);
 * - side by side: a straight line between the borders.
 */
export function linkPath(a: Box, b: Box, cell = 1): { x: number; y: number }[] {
    const aBottom = a.y + a.h;
    const bBottom = b.y + b.h;
    const below = b.y >= aBottom;
    const above = bBottom <= a.y;
    if (below || above) {
        const indent = b.x - a.x;
        if (below && indent > 0 && indent <= 3 * cell && b.x - cell >= a.x) {
            const sx = b.x - cell;
            const cy = b.y + b.h / 2;
            return [
                { x: sx, y: aBottom },
                { x: sx, y: cy },
                { x: b.x, y: cy },
            ];
        }
        const ax = a.x + a.w / 2;
        const bx = b.x + b.w / 2;
        const y1 = below ? aBottom : a.y;
        const y2 = below ? b.y : bBottom;
        if (Math.abs(ax - bx) < 0.5 * cell) return [{ x: bx, y: y1 }, { x: bx, y: y2 }];
        const mid = (y1 + y2) / 2;
        return [
            { x: ax, y: y1 },
            { x: ax, y: mid },
            { x: bx, y: mid },
            { x: bx, y: y2 },
        ];
    }
    return [edgePoint(a, { x: b.x + b.w / 2, y: b.y + b.h / 2 }), edgePoint(b, { x: a.x + a.w / 2, y: a.y + a.h / 2 })];
}

export const emptyPage = (title: string): PlanPage => ({ id: newId('p'), title, nodes: [], links: [] });

export function newNode(kind: PlanNodeKind, at: { x: number; y: number }, extra: Partial<PlanNode> = {}): PlanNode {
    const k = NODE_KINDS[kind];
    return { id: newId('n'), kind, x: at.x, y: at.y, w: k.w, h: k.h, icon: kind === 'label' ? undefined : k.icon, ...extra };
}

export const newLinkId = () => newId('l');

/** Reads a stored plan (tolerant: anything broken becomes an empty plan). */
export function parsePlan(text: string | null | undefined): SystemPlan | null {
    if (!text) return null;
    try {
        const v = JSON.parse(text) as SystemPlan;
        if (!v || !Array.isArray(v.pages)) return null;
        const pages = v.pages
            .filter(p => p && typeof p.id === 'string')
            .map(p => ({
                id: p.id,
                title: String(p.title ?? 'Seite'),
                nodes: (Array.isArray(p.nodes) ? p.nodes : []).filter(n => n && typeof n.id === 'string' && n.kind in NODE_KINDS),
                links: (Array.isArray(p.links) ? p.links : []).filter(l => l && typeof l.from === 'string' && typeof l.to === 'string'),
            }));
        return { version: 1, pages };
    } catch {
        return null;
    }
}

/** A menu grid cell (px): size and gap. */
export interface MenuCellSize {
    w: number;
    h: number;
    gap: number;
}

/**
 * How many menu cells a widget node spans, so the widget shows itself as in
 * a menu of that size (a 2×2 thermostat with its ring, a 3×2 Unraid tile …).
 */
export function widgetCells(n: { w: number; h: number }, cell: MenuCellSize): { w: number; h: number } {
    const fit = (px: number, size: number) => Math.max(1, Math.round((px + cell.gap) / (size + cell.gap)));
    return { w: fit(n.w * PLAN_CELL, cell.w), h: fit(n.h * PLAN_CELL, cell.h) };
}

/** The node size (grid cells) for a widget of `w`×`h` menu cells. */
export function widgetNodeSize(w: number, h: number, cell: MenuCellSize): { w: number; h: number } {
    const px = (cells: number, size: number) => cells * size + (cells - 1) * cell.gap;
    return { w: Math.max(2, Math.round(px(w, cell.w) / PLAN_CELL)), h: Math.max(2, Math.round(px(h, cell.h) / PLAN_CELL)) };
}
