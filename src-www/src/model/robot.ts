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
    /** Plan point (metres) → robot map point (robot unit), e.g. to send the robot somewhere. */
    invert(p: Vec2): Vec2;
    mirrored: boolean;
    /** Scale against the expected unit (1 = the robot's map has the plan's size). */
    scale: number;
    /** Mean distance (m) between the plan points and the mapped robot points (of the pairs used). */
    residual: number;
    /** Labels of pairs left out because they do not fit the others (e.g. a robot room that reaches outside). */
    ignored: string[];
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
    // a pair that does not fit the others (more than half the error goes away without it) is left out,
    // as long as three pairs remain to tell that it is the odd one
    let used = refs;
    let best = solveRobotFit(used, unit, mirror);
    const ignored: string[] = [];
    while (best && used.length >= 4 && best.residual > 0.25) {
        let drop = -1;
        let better = best;
        used.forEach((_, i) => {
            const f = solveRobotFit(
                used.filter((_, j) => j !== i),
                unit,
                mirror,
            );
            if (f && f.residual < better.residual) {
                better = f;
                drop = i;
            }
        });
        if (drop < 0 || better.residual > best.residual * 0.5) break;
        ignored.push(used[drop].label);
        used = used.filter((_, j) => j !== drop);
        best = better;
    }
    if (!best) return null;
    return finishRobotFit(best, unit, adjust, ignored);
}

type Solved = NonNullable<ReturnType<typeof solveRobotFit>>;

function solveRobotFit(refs: RobotRef[], unit: RobotUnit, mirror?: boolean) {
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
        return { map, a, t, residual, center: wc, mirrored };
    };
    if (mirror !== undefined || refs.length === 2) return fit(mirror ?? true);
    const m = fit(true);
    const p = fit(false);
    return !m ? p : !p ? m : p.residual < m.residual - 1e-6 ? p : m;
}

function finishRobotFit(best: Solved, unit: RobotUnit, adjust: RobotAdjust | undefined, ignored: string[]): RobotTransform {
    const k = UNIT_FACTOR[unit];
    const { map, a, t, residual, center, mirrored } = best;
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
        invert([x, y]) {
            // undo the shift and the turn around the centre, then the fit
            const rx = x - dx - center[0];
            const ry = y - dy - center[1];
            const q: C = [center[0] + rx * cos + ry * sin - t[0], center[1] - rx * sin + ry * cos - t[1]];
            const n2 = a[0] * a[0] + a[1] * a[1];
            let z = mul(q, conj(a));
            z = [z[0] / n2, z[1] / n2];
            if (mirrored) z = conj(z);
            return [z[0] / k, z[1] / k];
        },
        mirrored,
        scale: Math.hypot(a[0], a[1]),
        residual,
        ignored,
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
    /** Width and depth of the room's box (robot unit), when known. */
    size?: Vec2;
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
        let size: Vec2 | undefined;
        if ([f.minX, f.maxX, f.minY, f.maxY].every(x => Number.isFinite(n(x)))) {
            center = [(n(f.minX) + n(f.maxX)) / 2, (n(f.minY) + n(f.maxY)) / 2];
            size = [Math.abs(n(f.maxX) - n(f.minX)), Math.abs(n(f.maxY) - n(f.minY))];
        }
        else if (Number.isFinite(n(f.centerX)) && Number.isFinite(n(f.centerY))) center = [n(f.centerX), n(f.centerY)];
        if (!center) continue;
        const own = typeof f.areaName === 'string' ? f.areaName.trim() : '';
        const type = n(f['areaType.type']);
        const name = own || DREAME_ROOM_TYPES[type] || `Raum ${key}`;
        out.push({ id: key, name, center, byType: !own, ...(size ? { size } : {}) });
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

// ---------------- status and control ----------------

/** Dreame status numbers (status.status), as the robot reports them. */
export const DREAME_STATUS: Record<number, string> = {
    0: 'Bereit',
    1: 'Pausiert',
    2: 'Saugt',
    3: 'Fährt zur Station',
    4: 'Saugt Bereich',
    5: 'Saugt Kanten',
    6: 'Lädt',
    7: 'Update',
    10: 'Aus',
    12: 'Fehler',
    13: 'Fernsteuerung',
    14: 'Schläft',
    17: 'Bereit',
    18: 'Saugt Räume',
    19: 'Saugt Zone',
    20: 'Saugt Stelle',
    21: 'Kartiert',
    22: 'Fährt Route',
    23: 'Fährt zum Ziel',
    24: 'Saugt',
};

/** The status as text: the datapoint's value list (common.states) first, then the Dreame list, else the value itself. */
export function robotStatusText(v: StateValue | undefined, states?: Record<string, string> | null, dreame = false): string | null {
    if (v === undefined || v === null || v === '') return null;
    const named = states?.[String(v)];
    if (named) return named;
    const n = typeof v === 'number' ? v : Number(v);
    if (dreame && Number.isFinite(n) && DREAME_STATUS[n]) return DREAME_STATUS[n];
    return String(v);
}

/** Dreame error codes (status.error, MIoT 2-2) with the Dreame adapter's German texts – for datapoints without a value list. */
export const DREAME_ERRORS: Record<number, string> = {
    1: 'Absturzsensor',
    2: 'Absturzkante erkannt',
    3: 'Stoßsensor',
    4: 'Gestensensor',
    5: 'Stoßsensor klemmt',
    6: 'Absturzsensor klemmt',
    7: 'Optischer Flusssensor',
    8: 'Staubbehälter',
    9: 'Wassertank / Staubbehälter',
    10: 'Wassertank leer',
    11: 'Staubbehälter voll',
    12: 'Hauptbürste',
    13: 'Seitenbürste',
    14: 'Lüfter',
    15: 'Motor linkes Rad',
    16: 'Motor rechtes Rad',
    17: 'Beim Drehen blockiert',
    18: 'Beim Fahren blockiert',
    19: 'Ladestation nicht gefunden',
    20: 'Akku schwach',
    21: 'Ladefehler',
    22: 'Fehler Akkustand',
    23: 'Interner Heartbeat-Fehler',
    24: 'Kamera verdeckt',
    25: 'Roboter wurde bewegt',
    26: 'Optischer Flusssensor verdeckt',
    27: 'Infrarotsensor verdeckt',
    28: 'Keine Stromversorgung an der Station',
    29: 'Akkufehler',
    30: 'Fehler Lüfterdrehzahl',
    31: 'Drehzahl linkes Rad',
    32: 'Drehzahl rechtes Rad',
    33: 'BMI055-Beschleunigungssensor',
    34: 'BMI055-Gyroskop',
    35: 'XV7001-Gyroskop',
    36: 'Magnetsensor links',
    37: 'Magnetsensor rechts',
    38: 'Fehler optischer Fluss',
    39: 'Fehler Infrarotsensor',
    40: 'Kamerafehler',
    41: 'Starkes Magnetfeld',
    42: 'Wasserpumpe',
    43: 'RTC-Uhrenfehler',
    44: 'Taste klemmt',
    45: 'Fehler Spannungsschiene P3V3',
    46: 'Kamera inaktiv',
    47: 'Roboter steckt fest',
    48: 'Fehler LDS-Lasersensor',
    49: 'LDS-Stoßsensor',
    50: 'Wasserpumpe (2)',
    51: 'Filter verstopft',
    54: 'Kantensensor',
    55: 'Teppicherkennung',
    56: 'Lasersensor',
    57: 'Kantensensor (2)',
    58: 'Ultraschallsensor',
    59: 'Sperrzone erreicht',
    61: 'Weg blockiert',
    62: 'Weg blockiert (2)',
    63: 'Roboter steckt fest (2)',
    64: 'Roboter steckt fest (3)',
    65: 'Sperrbereich',
    66: 'Sperrbereich (2)',
    67: 'Sperrbereich (3)',
    68: 'Wischpad entfernen',
    69: 'Wischpad entfernt',
    70: 'Wischpad entfernt (2)',
    71: 'Wischpad dreht nicht',
    72: 'Wischpad dreht nicht (2)',
    74: 'Wischpad-Montage fehlgeschlagen',
    75: 'Abgeschaltet: Akku leer',
    76: 'Schmutzwassertank nicht eingesetzt',
    78: 'Roboter in ausgeblendetem Raum',
    101: 'Staubbeutel voll',
    102: 'Staubbehälterklappe offen',
    103: 'Staubbehälterklappe offen (2)',
    104: 'Staubbeutel voll (2)',
    105: 'Frischwassertank',
    106: 'Schmutzwassertank',
    107: 'Frischwassertank leer',
    108: 'Schmutzwassertank (2)',
    109: 'Schmutzwassertank verstopft',
    110: 'Schmutzwasserpumpe',
    111: 'Wischpad',
    112: 'Wischpad nass',
    114: 'Wischpad reinigen',
    116: 'Frischwasserstand niedrig',
    117: 'Station getrennt',
    118: 'Schmutzwassertank voll',
    119: 'Wasserstand Waschbrett',
    120: 'Kein Wischpad in der Station',
    121: 'Staubbeutel voll',
    122: 'Unbekannte Warnung (2)',
    123: 'Selbsttest fehlgeschlagen',
    124: 'Waschbrett funktioniert nicht',
    1000: 'Rückkehr zur Ladestation fehlgeschlagen',
};

/** Dreame status numbers while the robot is actively cleaning (an error left in the error datapoint is over then). */
const DREAME_CLEANING = new Set([2, 4, 5, 18, 19, 20, 22, 23, 24, 25]);

const NO_ERROR = /^(0|-1|no[\s_-]?error|noerror|kein(e)? fehler|none|ok|false|null)$/i;

/** A robot's error datapoint: the one set, else the Dreame adapter's status.error next to a Dreame status datapoint. */
export function robotErrorId(b: { statusId?: string; errorId?: string }): string | undefined {
    if (b.errorId) return b.errorId;
    const d = b.statusId ? dreameDevice(b.statusId) : null;
    return d ? `${d}.status.error` : undefined;
}

/** A robot's task status datapoint: the one set, else the Dreame adapter's status.task-status. */
export function robotTaskId(b: { statusId?: string; taskId?: string }): string | undefined {
    if (b.taskId) return b.taskId;
    const d = b.statusId ? dreameDevice(b.statusId) : null;
    return d ? `${d}.status.task-status` : undefined;
}

/**
 * The robot's error as text, or null when there is none (0, "no error" …).
 * The value list (common.states) names codes first, then the Dreame list; a text value is taken as it is.
 * While the status says it is cleaning again, an error left in the datapoint is over.
 */
export function robotFaultText(v: StateValue | undefined, states?: Record<string, string> | null, dreame = false, status?: StateValue): string | null {
    if (v === undefined || v === null || v === '' || v === false) return null;
    const s = String(v).trim();
    if (!s || NO_ERROR.test(s)) return null;
    if (dreame && DREAME_CLEANING.has(Number(status))) return null;
    const named = states?.[s];
    if (named) return NO_ERROR.test(named.trim()) ? null : named;
    const n = Number(s);
    if (Number.isFinite(n)) return dreame ? (DREAME_ERRORS[n] ?? `Fehler ${n}`) : `Fehler ${n}`;
    return s;
}

/** Whether the task status tells of a task left unfinished (Dreame 6–9: auto/zone/room/spot paused, or such a text). */
export function robotTaskPaused(v: StateValue | undefined, states?: Record<string, string> | null): boolean {
    if (v === undefined || v === null || v === '') return false;
    const n = typeof v === 'number' ? v : Number(v);
    const text = states?.[String(v)] ?? (typeof v === 'string' && !Number.isFinite(n) ? v : '');
    if (text) return /paus|unterbroch|interrupt|angehalten|inne/i.test(text);
    return Number.isFinite(n) && n >= 6 && n <= 9;
}

/** The status line: an error first, a task left unfinished instead of "Standby", else the status. */
export function robotStatusLine(o: { status: string | null; statusValue?: StateValue; fault: string | null; paused: boolean; dreame?: boolean }): string | null {
    if (o.fault) return `⚠ ${o.fault}`;
    const n = Number(o.statusValue);
    const pausedStatus = o.dreame && n === 1;
    const cleaning = o.dreame && DREAME_CLEANING.has(n);
    if (o.paused && !pausedStatus && !cleaning) return n === 6 && o.dreame ? `${o.status} · Reinigung unterbrochen` : 'Reinigung unterbrochen';
    return o.status;
}

/** Room switch names of the Dreame adapter (custom-room-cleaning) for rooms without their own name, by room type. */
const DREAME_TYPE_SLUGS: Record<string, number> = {
    'living-room': 1,
    'primary-bedroom': 2,
    'master-bedroom': 2,
    study: 3,
    kitchen: 4,
    'dining-hall': 5,
    'dining-room': 5,
    bathroom: 6,
    balcony: 7,
    corridor: 8,
    'utility-room': 9,
    laundry: 9,
    'closed-balcony': 7,
    cloakroom: 10,
    'meeting-room': 11,
    office: 12,
    'fitness-area': 13,
    'recreation-area': 14,
    'secondary-bedroom': 15,
};

/** Datapoints of a Dreame robot that the menu can use (only those the device has). */
export function dreameControl(device: string, ids: string[]) {
    const has = new Set(ids);
    const pick = (...cands: string[]) => cands.map(c => `${device}.${c}`).find(id => has.has(id));
    const commands = {
        start: pick('remote.startCleaning', 'remote.start-sweep', 'remote.start-clean'),
        pause: pick('remote.pause'),
        stop: pick('remote.stop', 'remote.stop-sweeping'),
        dock: pick('remote.return-to-dock', 'remote.start-charge'),
        locate: pick('remote.locate'),
    };
    return {
        statusId: pick('status.status', 'status.state'),
        batteryId: pick('status.battery-level'),
        errorId: pick('status.error'),
        taskId: pick('status.task-status'),
        commands: Object.fromEntries(Object.entries(commands).filter(([, v]) => v)) as Partial<typeof commands>,
        gotoXId: pick('remote.go-to-point.x'),
        gotoYId: pick('remote.go-to-point.y'),
        gotoStartId: pick('remote.go-to-point.start'),
        roomStartId: pick('remote.custom-room-cleaning.start'),
        modeId: pick('remote.cleaning-mode'),
        suctionId: pick('remote.suction-level'),
        waterId: pick('remote.water-volume'),
        zoneId: pick('remote.start-custom-clean'),
    };
}

// ---------------- cleaning settings ----------------

export type RobotSetting = 'mode' | 'suction' | 'water';

/** The Dreame adapter's values (remote.cleaning-mode, suction-level, water-volume), for datapoints without a value list. */
export const DREAME_SETTINGS: Record<RobotSetting, Record<string, string>> = {
    mode: { 0: 'Sweeping', 1: 'Mopping', 2: 'Sweep+Mop', 3: 'Mop after sweep' },
    suction: { 0: 'Quiet', 1: 'Standard', 2: 'Strong', 3: 'Turbo' },
    water: { 1: 'Low', 2: 'Medium', 3: 'High' },
};

const SETTING_WORDS: Record<string, string> = {
    sweeping: 'Saugen',
    vacuum: 'Saugen',
    vacuuming: 'Saugen',
    mopping: 'Wischen',
    mop: 'Wischen',
    'sweep+mop': 'Saugen + Wischen',
    'sweep and mop': 'Saugen + Wischen',
    'vacuum and mop': 'Saugen + Wischen',
    'mop after sweep': 'Erst saugen, dann wischen',
    quiet: 'Leise',
    silent: 'Leise',
    standard: 'Standard',
    strong: 'Stark',
    turbo: 'Turbo',
    max: 'Max',
    low: 'Wenig',
    medium: 'Mittel',
    high: 'Viel',
};

/** A setting's option in German where it is one of the known English words, else as the adapter names it. */
export const settingLabel = (s: string) => SETTING_WORDS[s.trim().toLowerCase()] ?? s;

/** What the chosen mode leaves out: no water when only vacuuming, no suction when only mopping. */
export function modeHides(modeLabel: string | null | undefined): RobotSetting | null {
    if (!modeLabel) return null;
    if (modeLabel === 'Saugen') return 'water';
    if (modeLabel === 'Wischen') return 'suction';
    return null;
}

// ---------------- zones ----------------

/** A zone: two opposite corners on the plan (metres). */
export type RobotZone = [Vec2, Vec2];

/**
 * A zone as the robot cleans it: a box along the axes of its own map. The
 * box holding both corners (in robot units, rounded), and its outline on the
 * plan (turned with the map, so the view shows what the robot will clean).
 */
export function zoneBox(t: RobotTransform, zone: RobotZone): { box: [number, number, number, number]; outline: Vec2[] } {
    const a = t.invert(zone[0]);
    const b = t.invert(zone[1]);
    const x1 = Math.round(Math.min(a[0], b[0]));
    const x2 = Math.round(Math.max(a[0], b[0]));
    const y1 = Math.round(Math.min(a[1], b[1]));
    const y2 = Math.round(Math.max(a[1], b[1]));
    const outline = ([[x1, y1], [x2, y1], [x2, y2], [x1, y2]] as Vec2[]).map(p => t.apply(p));
    return { box: [x1, y1, x2, y2], outline };
}

/**
 * The Dreame command for cleaning zones (written to remote.start-custom-clean):
 * status 19 (zone cleaning) and the boxes with repeats, suction and water.
 */
export function dreameZoneCommand(boxes: [number, number, number, number][], opts: { repeats?: number; suction?: number; water?: number } = {}): string {
    const areas = boxes.map(b => [...b, Math.max(1, opts.repeats ?? 1), opts.suction ?? 1, opts.water ?? 2]);
    return JSON.stringify([
        { piid: 1, value: 19 },
        { piid: 10, value: JSON.stringify({ areas }) },
    ]);
}

/**
 * The room switches of a Dreame robot (remote.custom-room-cleaning.map-N.<room>)
 * paired with the rooms of its map: "room-5" is area 5 (a room with its own
 * name), "kitchen" the area of that type. With several maps the one whose
 * rooms fit the current map best is taken.
 */
export function dreameRoomSwitches(device: string, ids: string[], rooms: RobotRoom[], types: Record<string, number>): { id: string; room?: RobotRoom }[] {
    const prefix = `${device}.remote.custom-room-cleaning.map-`;
    const maps = new Map<string, string[]>();
    for (const id of ids) {
        if (!id.startsWith(prefix)) continue;
        const rest = id.slice(prefix.length);
        const dot = rest.indexOf('.');
        if (dot < 0 || rest.indexOf('.', dot + 1) >= 0) continue;
        const list = maps.get(rest.slice(0, dot)) ?? [];
        list.push(id);
        maps.set(rest.slice(0, dot), list);
    }
    const pair = (id: string) => {
        const key = id.slice(id.lastIndexOf('.') + 1);
        const m = /^room-(\d+)$/.exec(key);
        if (m) return rooms.find(r => r.id === m[1]);
        const type = DREAME_TYPE_SLUGS[key];
        return type ? rooms.find(r => types[r.id] === type) : undefined;
    };
    let best: { id: string; room?: RobotRoom }[] = [];
    let score = -1;
    for (const list of maps.values()) {
        const paired = list.map(id => ({ id, room: pair(id) }));
        const n = paired.filter(p => p.room).length * 100 - Math.abs(list.length - rooms.length);
        if (n > score) {
            score = n;
            best = paired;
        }
    }
    return best;
}

/** Room types of a Dreame map (areaInfo.N.areaType.type), by area id. */
export function dreameRoomTypes(device: string, values: Record<string, StateValue | null | undefined>): Record<string, number> {
    const prefix = dreameAreaPrefix(device);
    const out: Record<string, number> = {};
    for (const [id, v] of Object.entries(values)) {
        const m = id.startsWith(prefix) ? /^(\d+)\.areaType\.type$/.exec(id.slice(prefix.length)) : null;
        if (m && Number.isFinite(Number(v))) out[m[1]] = Number(v);
    }
    return out;
}

/** Dreame status numbers after which a zone task is over: ready, charging, off, sleeping. */
const ZONE_DONE = new Set([0, 6, 10, 14, 17]);
/** Dreame status "cleaning a zone". */
const ZONE_RUNNING = 19;

/**
 * How a started zone task stands, from the robot's status: it runs once the
 * status reported zone cleaning, and is over when it then reports ready /
 * charging. Never reaching zone cleaning (the command did not take) or a
 * very long task also ends it, so the zones do not stay forever.
 */
export function zoneTask(status: unknown, task: { since: number; running: boolean }, now = Date.now()): 'waiting' | 'running' | 'done' {
    const n = typeof status === 'number' ? status : Number(status);
    if (now - task.since > 6 * 3600_000) return 'done';
    if (n === ZONE_RUNNING) return 'running';
    if (task.running) return Number.isFinite(n) && ZONE_DONE.has(n) ? 'done' : 'running';
    return now - task.since > 120_000 ? 'done' : 'waiting';
}
