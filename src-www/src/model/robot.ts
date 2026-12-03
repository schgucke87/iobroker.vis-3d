/**
 * Robot vacuums: the live position from a datapoint, mapped from the robot's
 * own map (millimetres, its own origin, maybe turned or mirrored) onto the
 * floor plan (metres).
 *
 * The mapping is fitted to reference pairs "robot point ↔ plan point": the
 * centres of rooms both maps know (e.g. from the Dreame adapter's room list)
 * or places where the robot stood while its 3D model was put there.
 */
import type { StateValue } from '../iobroker/backend';
import type { Vec2 } from './types';

export type RobotUnit = 'mm' | 'cm' | 'm';
export const UNIT_FACTOR: Record<RobotUnit, number> = { mm: 0.001, cm: 0.01, m: 1 };

export interface RobotRef {
    /** Robot map coordinates (in the robot's unit). */
    robot: Vec2;
    /** Floor plan, metres. */
    plan: Vec2;
    /** What the pair is (room name, "Standort 1"). */
    label: string;
}

export interface RobotAdjust {
    /** Shift on the plan, metres. */
    dx: number;
    dy: number;
    /** Extra turn, degrees. */
    rot: number;
}

/** Reads a position: "[x, y]" / [x, y, …] / {x, y} / {position: {x, y}}, or the x value alone when `y` is given. */
export function parseRobotPosition(v: StateValue | undefined, y?: StateValue | undefined): Vec2 | null {
    const num = (n: unknown) => (typeof n === 'number' ? n : typeof n === 'string' && n.trim() !== '' ? Number(n.replace(',', '.')) : NaN);
    if (y !== undefined) {
        const px = num(v);
        const py = num(y);
        return Number.isFinite(px) && Number.isFinite(py) ? [px, py] : null;
    }
    let data: unknown = v;
    if (typeof v === 'string') {
        try {
            data = JSON.parse(v);
        } catch {
            const parts = v.split(/[;,\s]+/).filter(Boolean).map(num);
            return parts.length >= 2 && parts.every(Number.isFinite) ? [parts[0], parts[1]] : null;
        }
        // some adapters wrap JSON in a JSON string
        if (typeof data === 'string') return parseRobotPosition(data);
    }
    if (Array.isArray(data)) {
        const [a, b] = data.map(num);
        return Number.isFinite(a) && Number.isFinite(b) ? [a, b] : null;
    }
    if (data && typeof data === 'object') {
        const o = data as Record<string, unknown>;
        if (o.position && typeof o.position === 'object') return parseRobotPosition(o.position as never);
        const a = num(o.x ?? o.X);
        const b = num(o.y ?? o.Y);
        return Number.isFinite(a) && Number.isFinite(b) ? [a, b] : null;
    }
    return null;
}

export interface RobotTransform {
    /** Robot map point (robot unit) → plan point (metres). */
    apply(p: Vec2): Vec2;
    mirrored: boolean;
    /** Scale against the expected unit (1 = the robot's map has the plan's size). */
    scale: number;
    /** Mean distance (m) between the plan points and the mapped robot points. */
    residual: number;
}

// complex numbers as [re, im]
type C = [number, number];
const mul = (a: C, b: C): C => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const conj = (a: C): C => [a[0], -a[1]];

/**
 * Fits plan = a · z + t (a: turn and scale, z the robot point, conjugated when
 * mirrored) to the pairs by least squares. Two pairs fit either way exactly,
 * so `mirror` decides then (robot maps usually count y the other way round
 * than the plan, so mirrored is the default); with three or more pairs the
 * better fit wins unless `mirror` is given.
 */
export function fitRobotTransform(refs: RobotRef[], unit: RobotUnit = 'mm', mirror?: boolean, adjust?: RobotAdjust): RobotTransform | null {
    if (refs.length < 2) return null;
    const k = UNIT_FACTOR[unit];
    const fit = (mirrored: boolean) => {
        const zs = refs.map(r => {
            const z: C = [r.robot[0] * k, r.robot[1] * k];
            return mirrored ? conj(z) : z;
        });
        const ws = refs.map(r => [r.plan[0], r.plan[1]] as C);
        const n = refs.length;
        const zc: C = [zs.reduce((s, z) => s + z[0], 0) / n, zs.reduce((s, z) => s + z[1], 0) / n];
        const wc: C = [ws.reduce((s, w) => s + w[0], 0) / n, ws.reduce((s, w) => s + w[1], 0) / n];
        let num: C = [0, 0];
        let den = 0;
        for (let i = 0; i < n; i++) {
            const dz: C = [zs[i][0] - zc[0], zs[i][1] - zc[1]];
            const dw: C = [ws[i][0] - wc[0], ws[i][1] - wc[1]];
            const p = mul(dw, conj(dz));
            num = [num[0] + p[0], num[1] + p[1]];
            den += dz[0] * dz[0] + dz[1] * dz[1];
        }
        if (den < 1e-9) return null;
        const a: C = [num[0] / den, num[1] / den];
        const az = mul(a, zc);
        const t: C = [wc[0] - az[0], wc[1] - az[1]];
        const map = (p: Vec2): Vec2 => {
            let z: C = [p[0] * k, p[1] * k];
            if (mirrored) z = conj(z);
            const w = mul(a, z);
            return [w[0] + t[0], w[1] + t[1]];
        };
        const residual = refs.reduce((s, r) => s + Math.hypot(map(r.robot)[0] - r.plan[0], map(r.robot)[1] - r.plan[1]), 0) / n;
        return { map, a, residual, center: wc, mirrored };
    };
    let best;
    if (mirror !== undefined || refs.length === 2) best = fit(mirror ?? true);
    else {
        const m = fit(true);
        const p = fit(false);
        best = !m ? p : !p ? m : p.residual < m.residual - 1e-6 ? p : m;
    }
    if (!best) return null;
    const { map, a, residual, center, mirrored } = best;
    const rot = ((adjust?.rot ?? 0) * Math.PI) / 180;
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const dx = adjust?.dx ?? 0;
    const dy = adjust?.dy ?? 0;
    return {
        apply(p) {
            const [x, y] = map(p);
            // the fine adjustment turns around the middle of the reference points, then shifts
            const rx = x - center[0];
            const ry = y - center[1];
            return [center[0] + rx * cos - ry * sin + dx, center[1] + rx * sin + ry * cos + dy];
        },
        mirrored,
        scale: Math.hypot(a[0], a[1]),
        residual,
    };
}

/** Yaw of a 3D object (front +Z) driving along the plan direction (dx, dy). */
export const headingYaw = (dx: number, dy: number) => Math.atan2(dx, dy);

// ---------------- Dreame adapter ----------------

/**
 * Room types of Dreame maps (areaType.type), for rooms without their own
 * name. The numbering follows the Dreame app; unknown types are just "Raum".
 */
export const DREAME_ROOM_TYPES: Record<number, string> = {
    1: 'Wohnzimmer',
    2: 'Schlafzimmer',
    3: 'Arbeitszimmer',
    4: 'Küche',
    5: 'Esszimmer',
    6: 'Bad',
    7: 'Balkon',
    8: 'Flur',
    9: 'Hauswirtschaftsraum',
    10: 'Ankleide',
    11: 'Besprechungsraum',
    12: 'Büro',
    13: 'Fitnessraum',
    14: 'Spielzimmer',
    15: 'Schlafzimmer',
};

export interface RobotRoom {
    id: string;
    name: string;
    /** Centre of the room's box (robot unit). */
    center: Vec2;
    /** The name is only derived from the room type. */
    byType: boolean;
}

/** The device a Dreame position datapoint belongs to: "dreame.0.123456.map.robot" → "dreame.0.123456". */
export function dreameDevice(stateId: string): string | null {
    const m = /^(dreame\.\d+\.[^.]+)\./.exec(stateId.trim());
    return m ? m[1] : null;
}

/** Ids under which the Dreame adapter lists the rooms of the current map. */
export const dreameAreaPrefix = (device: string) => `${device}.map.maps.current.info.areaInfo.`;

/** The rooms of a Dreame map from its areaInfo datapoints (id → value). */
export function dreameRooms(device: string, values: Record<string, StateValue | null | undefined>): RobotRoom[] {
    const prefix = dreameAreaPrefix(device);
    const rooms = new Map<string, Record<string, StateValue | null | undefined>>();
    for (const [id, v] of Object.entries(values)) {
        if (!id.startsWith(prefix)) continue;
        const rest = id.slice(prefix.length);
        const dot = rest.indexOf('.');
        if (dot < 0) continue;
        const key = rest.slice(0, dot);
        const field = rest.slice(dot + 1);
        if (!rooms.has(key)) rooms.set(key, {});
        rooms.get(key)![field] = v;
    }
    const out: RobotRoom[] = [];
    for (const [key, f] of rooms) {
        const n = (x: unknown) => (typeof x === 'number' ? x : Number(x));
        let center: Vec2 | null = null;
        if ([f.minX, f.maxX, f.minY, f.maxY].every(x => Number.isFinite(n(x)))) center = [(n(f.minX) + n(f.maxX)) / 2, (n(f.minY) + n(f.maxY)) / 2];
        else if (Number.isFinite(n(f.centerX)) && Number.isFinite(n(f.centerY))) center = [n(f.centerX), n(f.centerY)];
        if (!center) continue;
        const own = typeof f.areaName === 'string' ? f.areaName.trim() : '';
        const type = n(f['areaType.type']);
        const name = own || DREAME_ROOM_TYPES[type] || `Raum ${key}`;
        out.push({ id: key, name, center, byType: !own });
    }
    return out.sort((a, b) => Number(a.id) - Number(b.id));
}

// ---------------- matching room names ----------------

const GROUPS: RegExp[] = [
    /wohn|living|lounge/,
    /schlaf|bed|sleep/,
    /kind|nursery|baby/,
    /küche|kueche|kitchen/,
    /^ess|dining/,
    /bad|dusch|bath|shower|wc|toilet|klo/,
    /flur|diele|gang|eingang|corridor|hall|treppe|stair/,
    /büro|buero|arbeit|office|study/,
    /hauswirt|wasch|utility|laundry|heiz|technik/,
    /ankleide|closet/,
    /balkon|terrasse|balcony/,
    /spiel|play/,
    /fitness|sport|gym/,
];

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** How well two room names fit (0 = not at all): same name, one contains the other, same kind of room. */
export function roomNameScore(a: string, b: string): number {
    const x = norm(a);
    const y = norm(b);
    if (!x || !y) return 0;
    if (x === y) return 3;
    if (x.includes(y) || y.includes(x)) return 2;
    return GROUPS.some(g => g.test(x) && g.test(y)) ? 1 : 0;
}

/**
 * Pairs robot rooms with plan rooms by name: the best fits first, each plan
 * room at most once. Returns robot room id → plan room index.
 */
export function matchRooms(robotRooms: { id: string; name: string }[], planNames: string[]): Record<string, number> {
    const cands: { id: string; idx: number; score: number }[] = [];
    for (const r of robotRooms) planNames.forEach((n, idx) => {
        const score = roomNameScore(r.name, n);
        if (score > 0) cands.push({ id: r.id, idx, score });
    });
    cands.sort((a, b) => b.score - a.score);
    const out: Record<string, number> = {};
    const used = new Set<number>();
    for (const c of cands) {
        if (c.id in out || used.has(c.idx)) continue;
        out[c.id] = c.idx;
        used.add(c.idx);
    }
    return out;
}
