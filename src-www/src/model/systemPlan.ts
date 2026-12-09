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
    /** host: datapoint that tells it is reachable (empty: the connection to ioBroker). */
    stateId?: string;
    /** host: the datapoint says "true = fault". */
    invert?: boolean;
    /** adapter: the instance ("hue.0"), or "*" for all adapters. */
    instance?: string;
    /** device: the device id (zigbee.0.00158d…). */
    deviceId?: string;
    /** group: id prefix of the devices (usually an adapter instance, "zigbee.0"). */
    prefix?: string;
    /** widget: an ordinary menu element. */
    item?: MenuItem;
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

/** The node's own state, without its dependencies. */
export function nodeState(n: PlanNode, ctx: PlanContext): NodeState {
    switch (n.kind) {
        case 'host': {
            if (!n.stateId) return ctx.connected ? { status: 'ok', text: 'verbunden', problems: [] } : { status: 'error', text: 'Verbindung verloren', problems: [] };
            const v = ctx.values[n.stateId];
            if (!v) return { status: 'unknown', text: 'kein Wert', problems: [] };
            const ok = isTruthy(v.val) !== !!n.invert;
            return { status: ok ? 'ok' : 'error', text: ok ? 'erreichbar' : 'nicht erreichbar', problems: [] };
        }
        case 'adapter': {
            if (!n.instance || n.instance === ALL_ADAPTERS) {
                const expected = runningExpected(ctx.instances);
                const problems = ctx.problems.filter(p => p.kind === 'adapter');
                const down = new Set(problems.map(p => p.key.split(':')[1]));
                if (!expected.length) return { status: 'unknown', text: 'keine Adapter', problems };
                const known = expected.filter(i => ctx.values[`system.adapter.${i.id}.alive`]);
                const running = known.filter(i => isTruthy(ctx.values[`system.adapter.${i.id}.alive`]!.val) && !down.has(i.id)).length;
                return {
                    status: problems.length ? 'error' : known.length ? 'ok' : 'unknown',
                    text: `${running}/${expected.length} laufen`,
                    problems,
                };
            }
            const problems = ctx.problems.filter(p => p.kind === 'adapter' && p.key.split(':')[1] === n.instance);
            if (problems.length) return { status: 'error', text: problems[0].detail, problems };
            const alive = ctx.values[`system.adapter.${n.instance}.alive`];
            const inst = ctx.instances.find(i => i.id === n.instance);
            if (inst && !inst.enabled) return { status: 'unknown', text: 'ausgeschaltet', problems };
            if (!alive) return { status: 'unknown', text: inst ? 'kein Wert' : 'unbekannt', problems };
            return { status: 'ok', text: 'läuft', problems };
        }
        case 'device': {
            if (!n.deviceId) return { status: 'unknown', text: 'kein Gerät gewählt', problems: [] };
            const problems = ctx.problems.filter(p => p.deviceId === n.deviceId || under(p.sourceId, n.deviceId!));
            const st = worst(problems);
            return { status: st, text: problems.length ? problems.map(p => p.detail).join(' · ') : 'ok', problems };
        }
        case 'group': {
            if (!n.prefix) return { status: 'unknown', text: 'keine Gruppe gewählt', problems: [] };
            const devices = devicesUnder(ctx.sources, n.prefix);
            const problems = ctx.problems.filter(p => p.kind !== 'adapter' && (under(p.deviceId, n.prefix!) || under(p.sourceId, n.prefix!)));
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

/** A first plan from what is known: ioBroker, all adapters, and per adapter with devices its instance and device group. */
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
        .sort((a, b) => a.id.localeCompare(b.id));
    const perRow = 6;
    const colW = 10;
    const cols = Math.max(2, Math.min(perRow, withDevices.length));
    const width = cols * colW;
    const host = node({ kind: 'host', label: 'ioBroker', icon: '🖥', x: Math.round(width / 2 - colW + 1), y: 1, w: 8, h: 3 });
    const all = node({ kind: 'adapter', instance: ALL_ADAPTERS, label: 'Alle Adapter', icon: '🧩', x: Math.round(width / 2 + 1), y: 1, w: 8, h: 3 });
    link(host, all);
    withDevices.forEach((inst, i) => {
        const row = Math.floor(i / perRow);
        const x = 1 + (i % perRow) * colW;
        const y = 7 + row * 11;
        const a = node({ kind: 'adapter', instance: inst.id, label: inst.name || inst.id, icon: '🧩', x, y, w: 8, h: 3 });
        const g = node({ kind: 'group', prefix: inst.id, label: `Geräte ${inst.name || inst.id}`, icon: '🗂', x, y: y + 5, w: 8, h: 3 });
        link(host, a);
        link(a, g);
    });
    return { id: newId('p'), title, nodes, links };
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
