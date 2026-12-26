import type { InstanceInfo, StateInfo } from '../iobroker/backend';
import { isTruthy } from '../iobroker/backend';
import { datapointStatus, type HealthSource, type Problem } from './health';

export { datapointStatus };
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
    /** adapter / device / group / host: its problems send no notification. */
    noNotify?: boolean;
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
    /** Line: automatic (default), angled or straight. */
    route?: LinkRoute;
    /** Where the line leaves the first node and enters the second (default: chosen by their positions). */
    fromSide?: LinkSide;
    toSide?: LinkSide;
    /** Position (cells) of the bent part: the middle segment of an angled line or the shared trunk of a tree. */
    bend?: number;
}

export type LinkRoute = 'auto' | 'angled' | 'straight';
export type LinkSide = 'top' | 'right' | 'bottom' | 'left';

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

/** The unraid instance an Unraid widget in the plan watches (null for other nodes). */
export function unraidWidgetInstance(n: PlanNode): string | null {
    return n.kind === 'widget' && n.item?.kind === 'unraid' ? n.item.unraidInstance || 'unraid.0' : null;
}

/**
 * Nodes whose problems are reported and counted: adapter, device and group nodes, and
 * Unraid widgets (their server's problems, like a group node of the instance).
 */
export function reportsProblems(n: PlanNode): boolean {
    return REPORTING_KINDS.has(n.kind) || !!unraidWidgetInstance(n);
}

/** Whether a problem belongs to a node (the problems the node shows). */
export function nodeCovers(n: PlanNode, p: Problem): boolean {
    switch (n.kind) {
        case 'adapter':
            if (p.kind !== 'adapter') return false;
            return !n.instance || n.instance === ALL_ADAPTERS || p.key.split(':')[1] === n.instance;
        case 'host':
            // its own status datapoint, reported by the system status as a plan source
            return !!n.stateId && p.sourceId === n.stateId;
        case 'device':
            return (!!n.stateId && p.sourceId === n.stateId) || (!!n.deviceId && (p.deviceId === n.deviceId || under(p.sourceId, n.deviceId)));
        case 'group':
            return !!n.prefix && p.kind !== 'adapter' && (under(p.deviceId, n.prefix) || under(p.sourceId, n.prefix));
        case 'widget': {
            // an Unraid widget: its server (array, disks, parity, alerts, connection) and its adapter
            const inst = unraidWidgetInstance(n);
            if (!inst) return false;
            if (p.kind === 'adapter') return p.key.split(':')[1] === inst;
            return under(p.deviceId, inst) || under(p.sourceId, inst);
        }
        default:
            return false;
    }
}

/**
 * "Only what the plan covers": whether a problem is reported – it belongs to
 * a node on any page that has reporting on.
 */
export function planCovers(plan: SystemPlan | null, p: Problem): boolean {
    return !!plan?.pages.some(pg => pg.nodes.some(n => (reportsProblems(n) || n.kind === 'host') && !n.noReport && nodeCovers(n, p)));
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
            // its own datapoint's problem is the status below, not listed twice
            const problems = n.deviceId ? ctx.problems.filter(p => nodeCovers(n, p) && p.sourceId !== n.stateId) : [];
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
        case 'widget': {
            if (!unraidWidgetInstance(n)) return { status: 'none', text: '', problems: [] };
            const problems = ctx.problems.filter(p => nodeCovers(n, p));
            // red (what hangs on it goes grey) only when the server itself is gone: not reachable,
            // its adapter not running, the array stopped; a hot disk or an alert is yellow
            const down = problems.some(p => !p.key.startsWith('unraid:') || p.key.endsWith(':array'));
            const status = !problems.length ? 'ok' : down ? 'error' : 'warn';
            return { status, text: problems.length ? `${problems.length} ${problems.length === 1 ? 'Problem' : 'Probleme'}` : 'ok', problems };
        }
        default:
            return { status: 'none', text: '', problems: [] };
    }
}

/** Open problems no node of the plan shows (they would go unnoticed in the plan). */
export function uncoveredProblems(plan: SystemPlan | null, problems: Problem[]): Problem[] {
    const nodes = (plan?.pages ?? []).flatMap(pg => pg.nodes).filter(reportsProblems);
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
/** A node's name for "hangs on …": its label; an Unraid widget: the server's name ("Tower"). */
function nodeName(n: PlanNode, ctx: PlanContext): string {
    if (n.label) return n.label;
    const inst = unraidWidgetInstance(n);
    const server = inst ? ctx.values[`${inst}.server.name`]?.val : undefined;
    if (typeof server === 'string' && server) return server;
    if (n.item?.label && n.item.label !== 'Wert') return n.item.label;
    return inst ? 'Unraid' : NODE_KINDS[n.kind].label;
}

export function pageStates(page: PlanPage, ctx: PlanContext): Record<string, NodeState> {
    const states: Record<string, NodeState> = {};
    for (const n of page.nodes) states[n.id] = nodeState(n, ctx);
    const byId = new Map(page.nodes.map(n => [n.id, n]));
    const down = new Map<string, string[]>();
    for (const l of page.links) if (byId.has(l.from) && byId.has(l.to)) down.set(l.from, [...(down.get(l.from) ?? []), l.to]);
    for (const n of page.nodes) {
        if (states[n.id].status !== 'error') continue;
        const cause = nodeName(n, ctx);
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
type Pt = { x: number; y: number };

/** The middle of a node's side. */
function sidePoint(b: Box, side: LinkSide): Pt {
    switch (side) {
        case 'top':
            return { x: b.x + b.w / 2, y: b.y };
        case 'bottom':
            return { x: b.x + b.w / 2, y: b.y + b.h };
        case 'left':
            return { x: b.x, y: b.y + b.h / 2 };
        case 'right':
            return { x: b.x + b.w, y: b.y + b.h / 2 };
    }
}
const vertical = (s: LinkSide) => s === 'top' || s === 'bottom';

/** The sides facing each other: above/below each other → top/bottom, else left/right. */
function facingSides(a: Box, b: Box): [LinkSide, LinkSide] {
    const below = b.y >= a.y + a.h;
    const above = b.y + b.h <= a.y;
    if (below) return ['bottom', 'top'];
    if (above) return ['top', 'bottom'];
    return b.x + b.w / 2 >= a.x + a.w / 2 ? ['right', 'left'] : ['left', 'right'];
}

/**
 * A line between two nodes, with the part a user can move (`bend`): its axis, where it is
 * now and where to show its handle. Boxes and the result in the same unit (pixels or cells).
 */
export interface LinkShape {
    points: Pt[];
    bend?: { axis: 'x' | 'y'; value: number; handle: Pt };
}

export function linkRoute(a: Box, b: Box, cell = 1, link: Pick<PlanLink, 'route' | 'fromSide' | 'toSide' | 'bend'> = {}): LinkShape {
    const route = link.route ?? 'auto';
    const bend = link.bend !== undefined ? link.bend * cell : undefined;
    if (route === 'straight') {
        const p1 = link.fromSide ? sidePoint(a, link.fromSide) : edgePoint(a, { x: b.x + b.w / 2, y: b.y + b.h / 2 });
        const p2 = link.toSide ? sidePoint(b, link.toSide) : edgePoint(b, { x: a.x + a.w / 2, y: a.y + a.h / 2 });
        return { points: [p1, p2] };
    }
    if (route === 'auto' && !link.fromSide && !link.toSide) {
        const tree = treeRoute(a, b, cell, bend);
        if (tree) return tree;
    }
    const [fs0, ts0] = facingSides(a, b);
    const fs = link.fromSide ?? fs0;
    const ts = link.toSide ?? ts0;
    const p1 = sidePoint(a, fs);
    const p2 = sidePoint(b, ts);
    if (vertical(fs) && vertical(ts)) {
        if (Math.abs(p1.x - p2.x) < 0.5 * cell && bend === undefined) return { points: [p1, { x: p1.x, y: p2.y }] };
        const m = bend ?? (p1.y + p2.y) / 2;
        return { points: [p1, { x: p1.x, y: m }, { x: p2.x, y: m }, p2], bend: { axis: 'y', value: m, handle: { x: (p1.x + p2.x) / 2, y: m } } };
    }
    if (!vertical(fs) && !vertical(ts)) {
        if (Math.abs(p1.y - p2.y) < 0.5 * cell && bend === undefined) return { points: [p1, { x: p2.x, y: p1.y }] };
        const m = bend ?? (p1.x + p2.x) / 2;
        return { points: [p1, { x: m, y: p1.y }, { x: m, y: p2.y }, p2], bend: { axis: 'x', value: m, handle: { x: m, y: (p1.y + p2.y) / 2 } } };
    }
    // one corner
    const corner = vertical(fs) ? { x: p1.x, y: p2.y } : { x: p2.x, y: p1.y };
    return { points: [p1, corner, p2] };
}

/**
 * A child below and beside its parent: a tree – down out of the parent, along a trunk next to
 * the children and into each one from the side. Children stacked under each other share the
 * trunk, so no line runs through the nodes above. Null when the nodes do not stand like that.
 */
function treeRoute(a: Box, b: Box, cell: number, bend?: number): LinkShape | null {
    const aBottom = a.y + a.h;
    if (b.y < aBottom) return null;
    const indent = b.x - a.x;
    // a column indented a little under the parent, or a child right beside the parent
    const column = indent > 0 && indent <= 3 * cell && b.x - cell >= a.x;
    const beside = b.x >= a.x + a.w + cell;
    if (!column && !beside) return null;
    const ax = a.x + a.w / 2;
    const cy = b.y + b.h / 2;
    const trunk = bend ?? b.x - cell;
    if (trunk >= b.x) return null;
    if (trunk >= a.x + cell / 2 && trunk <= a.x + a.w - cell / 2) {
        // the trunk starts right under the parent
        return { points: [{ x: trunk, y: aBottom }, { x: trunk, y: cy }, { x: b.x, y: cy }], bend: { axis: 'x', value: trunk, handle: { x: trunk, y: (aBottom + cy) / 2 } } };
    }
    const out = aBottom + cell;
    return {
        points: [{ x: ax, y: aBottom }, { x: ax, y: out }, { x: trunk, y: out }, { x: trunk, y: cy }, { x: b.x, y: cy }],
        bend: { axis: 'x', value: trunk, handle: { x: trunk, y: (out + cy) / 2 } },
    };
}

/** The line's points (see linkRoute). */
export function linkPath(a: Box, b: Box, cell = 1, link?: Pick<PlanLink, 'route' | 'fromSide' | 'toSide' | 'bend'>): Pt[] {
    return linkRoute(a, b, cell, link).points;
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

/** Whether a node of the plan has notifications switched off for this problem. */
export function planMutes(plan: SystemPlan | null, p: Problem): boolean {
    return !!plan?.pages.some(pg => pg.nodes.some(n => n.noNotify && nodeCovers(n, p)));
}

/**
 * Three-way merge of two plans that both started from `base` (the version last read):
 * `mine` (this screen) and `theirs` (what another screen saved meanwhile). What only one
 * side changed, added or removed is kept from that side; a page or node changed on both
 * sides is merged by its nodes and lines, and where both changed the same thing, this
 * screen wins. Keeps another screen's new page from being overwritten unseen.
 */
export function mergePlans(base: SystemPlan | null, mine: SystemPlan, theirs: SystemPlan | null): SystemPlan {
    if (!theirs) return mine;
    const b = base ?? { version: 1 as const, pages: [] };
    const pages = mergeById(b.pages, mine.pages, theirs.pages, (bp, mp, tp) => {
        const nodes = mergeById(bp?.nodes ?? [], mp.nodes, tp.nodes);
        const ids = new Set(nodes.map(n => n.id));
        const links = mergeById(bp?.links ?? [], mp.links, tp.links).filter(l => ids.has(l.from) && ids.has(l.to));
        const title = bp && mp.title === bp.title ? tp.title : mp.title;
        return { ...mp, title, nodes, links };
    });
    return { version: 1, pages };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Lists of things with an id, merged three ways; `both` merges one changed on both sides (default: mine). */
function mergeById<T extends { id: string }>(base: T[], mine: T[], theirs: T[], both?: (b: T | undefined, m: T, t: T) => T): T[] {
    const B = new Map(base.map(x => [x.id, x]));
    const T = new Map(theirs.map(x => [x.id, x]));
    const M = new Map(mine.map(x => [x.id, x]));
    const pick = (id: string): T | null => {
        const b = B.get(id);
        const m = M.get(id);
        const t = T.get(id);
        if (m && t) {
            if (same(m, t) || (b && same(t, b))) return m;
            if (b && same(m, b)) return t;
            return both ? both(b, m, t) : m;
        }
        if (m) return !b ? m : same(m, b) ? null : m; // removed there: gone, unless changed here
        if (t) return !b ? t : same(t, b) ? null : t; // removed here: gone, unless changed there
        return null;
    };
    const out: T[] = [];
    const done = new Set<string>();
    // this screen's order; what only the other has goes after its neighbour there
    for (const m of mine) {
        const v = pick(m.id);
        done.add(m.id);
        if (v) out.push(v);
    }
    theirs.forEach((t, k) => {
        if (done.has(t.id)) return;
        done.add(t.id);
        const v = pick(t.id);
        if (!v) return;
        const prev = theirs.slice(0, k).reverse().find(x => out.some(o => o.id === x.id));
        const at = prev ? out.findIndex(o => o.id === prev.id) + 1 : 0;
        out.splice(at, 0, v);
    });
    return out;
}
