/**
 * Widgets grouped by theme: a group (a frame with a heading around its
 * widgets), a folder (a tile that opens its widgets as a popup) and a
 * heading. Groups and folders keep their widgets in `children`.
 */
import { normalizeValue, type StateValue } from '../iobroker/backend';
import { freeMenuCell } from './behaviors';
import type { MenuItem } from './types';

export const isContainer = (i: MenuItem) => i.kind === 'group' || i.kind === 'folder';

/** Rows the widgets take. */
export const childRows = (children: MenuItem[] | undefined) => Math.max(1, ...(children ?? []).map(c => c.y + c.h));

/** A group's height in its menu: its widgets plus one row for the heading (and padding) – none when compact. */
export const groupHeight = (children: MenuItem[] | undefined, tight?: boolean) => childRows(children) + (tight ? 0 : 1);

/** The widgets packed into `cols` columns in reading order, where some stick out of the grid. */
export function packChildren(children: MenuItem[], cols: number): MenuItem[] {
    if (children.every(c => c.x + c.w <= cols)) return children;
    const placed: MenuItem[] = [];
    for (const c of [...children].sort((a, b) => a.y - b.y || a.x - b.x)) {
        const w = Math.min(c.w, cols);
        placed.push({ ...c, w, ...freeMenuCell(placed, cols, w, c.h) });
    }
    return placed;
}

/** A group `w` columns wide: its widgets fitted in, its height following them. */
export function fitGroup(g: MenuItem, w = g.w): MenuItem {
    if (g.kind !== 'group') return g;
    const children = packChildren(g.children ?? [], w);
    return { ...g, w, children, h: groupHeight(children, g.groupTight) };
}

/**
 * The menu's items after a change: groups fitted to their content, and widgets
 * a grown group now covers moved to the next free place.
 */
export function settleItems(items: MenuItem[], cols: number): MenuItem[] {
    const fitted = items.map(i => (i.kind === 'group' ? fitGroup(i, Math.min(i.w, cols)) : i));
    const out: MenuItem[] = [];
    // groups first keep their place, the others follow where there is room
    for (const i of [...fitted].sort((a, b) => Number(b.kind === 'group') - Number(a.kind === 'group'))) {
        const hit = out.some(o => i.x < o.x + o.w && i.x + i.w > o.x && i.y < o.y + o.h && i.y + i.h > o.y);
        out.push(hit ? { ...i, ...freeMenuCell(out, cols, i.w, i.h) } : i);
    }
    return items.map(i => out.find(o => o.id === i.id)!);
}

/** The container a widget dragged to `cur` is dropped into: the group or folder under its middle (never itself or another container). */
export function dropContainer(items: MenuItem[], cur: MenuItem): MenuItem | null {
    if (isContainer(cur)) return null;
    const cx = cur.x + cur.w / 2;
    const cy = cur.y + cur.h / 2;
    return items.find(c => c.id !== cur.id && isContainer(c) && cx > c.x && cx < c.x + c.w && cy > c.y && cy < c.y + c.h) ?? null;
}

/** Where a widget dropped at `cur` sits inside group `g` (below its heading row), if that place is free. */
export function dropCell(g: MenuItem, cur: MenuItem): { x: number; y: number } | null {
    if (g.kind !== 'group') return null;
    const w = Math.min(cur.w, g.w);
    const x = Math.min(Math.max(0, cur.x - g.x), g.w - w);
    const y = Math.max(0, cur.y - g.y - 1);
    const hit = (g.children ?? []).some(c => x < c.x + c.w && x + w > c.x && y < c.y + c.h && y + cur.h > c.y);
    return hit ? null : { x, y };
}

/** A widget of a group / folder sent back into the menu (at the first free place). */
export function sendOutOfGroup(items: MenuItem[], groupId: string, childId: string, cols: number): MenuItem[] {
    const g = items.find(i => i.id === groupId);
    const c = g?.children?.find(x => x.id === childId);
    if (!g || !c) return items;
    const children = g.children!.filter(x => x.id !== childId);
    const rest = items.map(i => (i.id === groupId ? (g.kind === 'group' ? fitGroup({ ...g, children }) : { ...g, children }) : i));
    const w = Math.min(c.w, cols);
    return [...rest, { ...c, w, ...freeMenuCell(rest, cols, w, c.h) }];
}

/** Widgets moved into a group (keeping their arrangement), taken out of the menu; a single one dropped `at` a free place lands there. */
export function moveIntoGroup(items: MenuItem[], groupId: string, ids: string[], cols: number, at?: { x: number; y: number } | null): MenuItem[] {
    const g = items.find(i => i.id === groupId);
    const moving = items.filter(i => ids.includes(i.id) && i.id !== groupId && !isContainer(i));
    if (!g || !isContainer(g) || !moving.length) return items;
    const x0 = Math.min(...moving.map(i => i.x));
    const y0 = Math.min(...moving.map(i => i.y));
    const inner = g.kind === 'group' ? g.w : (g.childCols ?? 3);
    const base = g.children ?? [];
    const below = base.length ? childRows(base) : 0;
    if (at && moving.length === 1 && g.kind === 'group') {
        const one = { ...moving[0], w: Math.min(moving[0].w, g.w), ...at };
        return settleItems(
            items.filter(i => i !== moving[0]).map(i => (i.id === groupId ? { ...g, children: [...base, one] } : i)),
            cols,
        );
    }
    let added = moving.map(i => ({ ...i, x: i.x - x0, y: i.y - y0 + below }));
    // a group widens to its widgets where the menu has room
    const need = Math.max(...added.map(i => i.x + i.w));
    const w = g.kind === 'group' ? Math.min(cols, Math.max(g.w, need)) : g.w;
    const width = g.kind === 'group' ? w : inner;
    added = packChildren([...base, ...added], width).slice(base.length);
    const next = { ...g, w, x: Math.min(g.x, cols - w), children: [...base, ...added] };
    return settleItems(
        items.filter(i => !moving.includes(i)).map(i => (i.id === groupId ? next : i)),
        cols,
    );
}

/** A group or folder dissolved: its widgets back into the menu (at its place where there is room). */
export function dissolveGroup(items: MenuItem[], groupId: string, cols: number): MenuItem[] {
    const g = items.find(i => i.id === groupId);
    if (!g || !isContainer(g)) return items;
    const out = items.filter(i => i.id !== groupId);
    for (const c of g.children ?? []) {
        const at = { x: g.x + c.x, y: g.y + c.y };
        const w = Math.min(c.w, cols);
        const free = at.x + w <= cols && !out.some(o => at.x < o.x + o.w && at.x + w > o.x && at.y < o.y + o.h && at.y + c.h > o.y);
        out.push({ ...c, w, ...(free ? at : freeMenuCell(out, cols, w, c.h)) });
    }
    return out;
}

/** All widgets of a list, those inside groups and folders included. */
export const flatItems = (items: MenuItem[]): MenuItem[] => items.flatMap(i => [i, ...flatItems(i.children ?? [])]);

/** Switches inside (toggle buttons with a datapoint). */
export const groupSwitches = (children: MenuItem[] | undefined) => flatItems(children ?? []).filter(i => i.kind === 'button' && i.mode !== 'set' && i.stateId);

export interface GroupStats {
    on: number;
    switches: number;
    /** Mean of the temperatures shown inside (°C), or null. */
    temp: number | null;
}

export function groupStats(children: MenuItem[] | undefined, value: (id: string) => StateValue | undefined): GroupStats {
    const sw = groupSwitches(children);
    const on = sw.filter(i => normalizeValue(value(i.stateId!)) > 0).length;
    const temps = flatItems(children ?? [])
        .filter(i => (i.kind === 'value' && /°C/.test(i.unit ?? '')) || (i.kind === 'thermostat' && i.actualId))
        .map(i => Number(value((i.kind === 'thermostat' ? i.actualId : i.stateId)!)))
        .filter(v => Number.isFinite(v));
    return { on, switches: sw.length, temp: temps.length ? temps.reduce((a, b) => a + b, 0) / temps.length : null };
}

/** "2 von 5 an · Ø 21,4 °C" (compact: "2 an · 21,4 °C"). */
export function groupSummary(st: GroupStats, compact = false): string {
    const parts: string[] = [];
    if (st.switches) parts.push(compact ? (st.on ? `${st.on} an` : 'aus') : st.on ? `${st.on} von ${st.switches} an` : 'alles aus');
    if (st.temp !== null) parts.push(`${compact ? '' : 'Ø '}${st.temp.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} °C`);
    return parts.join(' · ');
}
