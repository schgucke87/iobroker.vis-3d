/**
 * Suggestions: turns the devices ioBroker knows per room (type-detector)
 * into concrete edits of the 3D project — bind window/door contacts and
 * roller shutters to openings, show room climate, place or wire lamps.
 */
import type { Behavior, DetectedRoom, Floor, Opening, Project, SceneObject, Vec2 } from './types';
import type { DetectedDevice, DetectionResult } from '../iobroker/devices';
import { isLightKind, isSupported } from '../iobroker/devices';
import { detectRooms } from '../geometry/rooms';
import { computeWallGeometry, pointOnWall, clampOpening } from '../geometry/walls';
import { pointInPolygon, projectOnSegment } from '../geometry/vec';
import { projectStateIds } from '../iobroker/connect';
import { builtinAssets } from '../assets/builtin';
import { findAsset } from './store';
import { newBehavior } from './behaviors';
import { uid } from './ops';

export interface RoomRef {
    key: string;
    floorId: string;
    floorName: string;
    name: string;
    room: DetectedRoom;
}

export interface Target {
    id: string;
    label: string;
}

export type SuggestionKind = 'climate' | 'sensor' | 'contact' | 'blind' | 'light';

export interface Suggestion {
    key: string;
    kind: SuggestionKind;
    device: DetectedDevice;
    room: RoomRef;
    title: string;
    /** What happens, for the default target. */
    description: string;
    targets: Target[];
    defaultTarget?: string;
    /** Set when nothing in the 3D room fits (e.g. no window for a window contact). */
    disabledReason?: string;
}

export interface SuggestionResult {
    suggestions: Suggestion[];
    /** ioBroker rooms with supported devices that match no 3D room. */
    unmatched: { id: string; name: string; devices: number }[];
    /** Supported devices in no ioBroker room that could not be matched to a 3D room by name. */
    unassigned: DetectedDevice[];
    /** Devices vis-3d cannot show yet (motion detectors, sockets, …). */
    unsupported: DetectedDevice[];
    /** Devices whose datapoints are already used in the project. */
    alreadyBound: number;
}

export const NEW_LAMP = 'new';

/** What placing a new lamp for a light means ("Stehlampe" → floor lamp). */
export const newLampText = (name: string) =>
    /steh|floor|stand/.test(normalizeName(name)) ? 'Neue Stehlampe platzieren' : 'Neue Deckenleuchte platzieren';

const roomKey = (floorId: string, r: DetectedRoom) => `${floorId}|${r.meta?.id ?? r.centroid.map(v => v.toFixed(2)).join(',')}`;

/** All rooms of all floors. */
export function projectRooms(project: Project): RoomRef[] {
    return project.floors.flatMap(f =>
        detectRooms(f).map(r => ({
            key: roomKey(f.id, r),
            floorId: f.id,
            floorName: f.name,
            name: r.meta?.name ?? 'Raum',
            room: r,
        })),
    );
}

export const normalizeName = (s: string) =>
    s
        .toLowerCase()
        .replace(/ä/g, 'ae')
        .replace(/ö/g, 'oe')
        .replace(/ü/g, 'ue')
        .replace(/ß/g, 'ss')
        .replace(/[^a-z0-9]+/g, '');

/**
 * Matches an ioBroker room to a 3D room: an explicit choice first, then the
 * room linked to that enum, then the same name.
 */
export function matchRoom(rooms: RoomRef[], e: { id: string; name: string }, overrides: Record<string, string>): RoomRef | null {
    if (e.id in overrides) return rooms.find(r => r.key === overrides[e.id]) ?? null;
    const byEnum = rooms.find(r => r.room.meta?.enumId === e.id);
    if (byEnum) return byEnum;
    const n = normalizeName(e.name);
    const tail = normalizeName(e.id.split('.').pop() ?? '');
    return rooms.find(r => r.room.meta && (normalizeName(r.name) === n || normalizeName(r.name) === tail)) ?? null;
}

/** Key of a device in the `overrides` map (the 3D room chosen for a device without ioBroker room). */
export const deviceKey = (d: DetectedDevice) => `device:${d.id}`;

/**
 * A named 3D room by name: exactly (`contains` = false) or contained in the
 * text (`contains` = true, e.g. "Wohnzimmer Decke" → Wohnzimmer; the longest
 * matching room name wins).
 */
export function roomByName(rooms: RoomRef[], text: string | undefined, contains: boolean): RoomRef | null {
    if (!text) return null;
    const t = normalizeName(text);
    let best: RoomRef | null = null;
    for (const r of rooms) {
        if (!r.room.meta) continue;
        const n = normalizeName(r.name);
        if (n.length < 3) continue;
        const hit = contains ? t.includes(n) : t === n;
        if (hit && (!best || n.length > normalizeName(best.name).length)) best = r;
    }
    return best;
}

/** A 3D room for a room name from elsewhere (e.g. a Hue room): same name, or one name contains the other. */
function roomByHint(rooms: RoomRef[], hint: string | undefined): RoomRef | null {
    if (!hint) return null;
    const h = normalizeName(hint);
    return (
        roomByName(rooms, hint, false) ??
        roomByName(rooms, hint, true) ??
        rooms.find(r => r.room.meta && h.length >= 3 && normalizeName(r.name).includes(h)) ??
        null
    );
}

interface OpeningRef {
    id: string;
    floorId: string;
    opening: Opening;
    center: Vec2;
}

/** Openings in the walls around a room. */
function roomOpenings(floor: Floor, room: DetectedRoom): OpeningRef[] {
    const frames = computeWallGeometry(floor).frames;
    const result: OpeningRef[] = [];
    for (const fr of Object.values(frames)) {
        for (const raw of fr.wall.openings) {
            const o = clampOpening(raw, fr);
            const c = pointOnWall(fr, o.offset);
            const onBoundary = room.polygon.some((p, i) => projectOnSegment(c, p, room.polygon[(i + 1) % room.polygon.length]).distance < 0.02);
            if (onBoundary) result.push({ id: raw.id, floorId: floor.id, opening: raw, center: c });
        }
    }
    return result;
}

const COMPASS = ['Ost', 'Süd', 'West', 'Nord'];
function compass(from: Vec2, to: Vec2): string {
    // plan y points south
    const a = Math.atan2(to[1] - from[1], to[0] - from[0]);
    return COMPASS[((Math.round(a / (Math.PI / 2)) % 4) + 4) % 4];
}

const fmtM = (m: number) => `${m.toFixed(2).replace('.', ',')} m`;

function openingLabel(o: OpeningRef, room: DetectedRoom): string {
    const kind = o.opening.type === 'door' ? 'Tür' : 'Fenster';
    return `${kind} ${compass(room.centroid, o.center)} (${fmtM(o.opening.width)})`;
}

function lampsIn(project: Project, floor: Floor, room: DetectedRoom) {
    return Object.values(floor.objects).filter(
        o =>
            findAsset(project, o.assetId)?.category === 'lighting' &&
            pointInPolygon([o.x, o.y], room.polygon) &&
            !(o.behaviors ?? []).some(b => b.type === 'light'),
    );
}

const deviceIds = (d: DetectedDevice) => Object.values(d.states);

/** Keywords that tie a light's name to a kind of lamp model. */
const LAMP_WORDS: [RegExp, RegExp][] = [
    [/decke|ceiling|haupt|deckenl|spot|pendel/, /decke|ceiling|pendel|spot/],
    [/steh|floor|stand/, /steh|floor|stand/],
    [/tisch|table|desk|nacht/, /tisch|table|desk|nacht/],
    [/wand|wall/, /wand|wall/],
];

/** How well a detected light fits an existing lamp object (0 = no evidence). */
function lampScore(project: Project, d: DetectedDevice, lamp: SceneObject): number {
    const dn = normalizeName(d.name);
    const ln = normalizeName(lamp.name ?? '');
    const an = normalizeName(findAsset(project, lamp.assetId)?.name ?? '') + normalizeName(lamp.assetId);
    let score = 0;
    if (ln && ln.length > 3 && (dn.includes(ln) || ln.includes(dn))) score += 5;
    for (const [dev, model] of LAMP_WORDS) if (dev.test(dn) && (model.test(ln) || model.test(an))) score += 3;
    return score;
}

/**
 * Assigns the room's lights to its existing lamps: best name matches first,
 * then remaining lamps to remaining lights; the rest get new lamps.
 */
function assignLamps(project: Project, lights: DetectedDevice[], lamps: SceneObject[]): Map<string, string> {
    const pairs: { d: string; l: string; score: number; order: number }[] = [];
    lights.forEach((d, i) => lamps.forEach(l => pairs.push({ d: d.id, l: l.id, score: lampScore(project, d, l), order: i })));
    pairs.sort((a, b) => b.score - a.score || a.order - b.order);
    const result = new Map<string, string>();
    const usedLamps = new Set<string>();
    for (const p of pairs) {
        if (result.has(p.d) || usedLamps.has(p.l)) continue;
        // lights with a name that clearly points to another kind of lamp don't take this one
        if (p.score === 0 && LAMP_WORDS.some(([dev]) => dev.test(normalizeName(lights.find(x => x.id === p.d)!.name)))) continue;
        result.set(p.d, p.l);
        usedLamps.add(p.l);
    }
    return result;
}

export function buildSuggestions(project: Project, detection: DetectionResult, overrides: Record<string, string> = {}): SuggestionResult {
    const rooms = projectRooms(project);
    const used = projectStateIds(project);
    const result: SuggestionResult = { suggestions: [], unmatched: [], unassigned: [], unsupported: [], alreadyBound: 0 };
    // targets handed out as defaults, so two devices don't default to the same window or lamp
    const taken = new Set<string>();
    const seen = new Set<string>();

    const byRoom = new Map<string, DetectedDevice[]>();
    for (const d of detection.devices) byRoom.set(d.roomId, [...(byRoom.get(d.roomId) ?? []), d]);

    // devices per 3D room
    const groups = new Map<string, { ref: RoomRef; devices: DetectedDevice[] }>();
    const addTo = (ref: RoomRef, devices: DetectedDevice[]) => {
        const g = groups.get(ref.key) ?? { ref, devices: [] };
        g.devices.push(...devices);
        groups.set(ref.key, g);
    };

    // devices in ioBroker rooms
    for (const e of detection.rooms) {
        const devices = byRoom.get(e.id) ?? [];
        const supported = devices.filter(isSupported);
        result.unsupported.push(...devices.filter(d => !isSupported(d)));
        if (!supported.length) continue;
        const ref = matchRoom(rooms, e, overrides);
        if (!ref) {
            result.unmatched.push({ id: e.id, name: e.name, devices: supported.length });
            continue;
        }
        addTo(ref, supported);
    }

    // devices without an ioBroker room: the user's choice, else the room hint (Hue room), else the name
    for (const d of byRoom.get('') ?? []) {
        if (!isSupported(d)) {
            result.unsupported.push(d);
            continue;
        }
        const choice = overrides[deviceKey(d)];
        if (choice === '') continue; // explicitly left out
        const ref =
            choice !== undefined
                ? (rooms.find(r => r.key === choice) ?? null)
                : (roomByHint(rooms, d.roomHint) ?? roomByName(rooms, d.name, true));
        if (ref) addTo(ref, [d]);
        else if (!deviceIds(d).some(id => used.has(id))) result.unassigned.push(d);
    }

    for (const { ref, devices: supported } of groups.values()) {
        const floor = project.floors.find(f => f.id === ref.floorId)!;
        const openings = roomOpenings(floor, ref.room);
        const lamps = lampsIn(project, floor, ref.room);
        const lampFor = assignLamps(
            project,
            supported.filter(d => isLightKind(d.type) && !deviceIds(d).some(id => used.has(id))),
            lamps,
        );

        for (const d of supported) {
            if (deviceIds(d).some(id => used.has(id))) {
                result.alreadyBound++;
                continue;
            }
            // the same device can be listed twice, e.g. when a room contains a channel and also one of
            // its datapoints, or when it is assigned to two rooms
            const primary = `${isLightKind(d.type) ? 'light' : d.type}:${d.states.ACTUAL ?? d.states.SET ?? Object.values(d.states)[0]}`;
            if (seen.has(primary)) continue;
            seen.add(primary);
            const base = { key: `${d.id}|${d.type}`, device: d, room: ref, title: d.name, targets: [] as Target[] };
            // all kinds of lights (switch, dimmer, Hue/colour, colour temperature) are handled alike
            switch (isLightKind(d.type) ? 'light' : d.type) {
                case 'temperature':
                case 'thermostat':
                case 'humidity': {
                    const meta = ref.room.meta;
                    const temp = d.type === 'humidity' ? undefined : d.states.ACTUAL;
                    const hum = d.type === 'humidity' ? d.states.ACTUAL : (d.states.HUMIDITY ?? d.states.SECOND);
                    const parts = [temp && !meta?.temperatureId && 'Temperatur', hum && !meta?.humidityId && 'Luftfeuchte'].filter(Boolean);
                    if (!parts.length) {
                        result.alreadyBound++;
                        continue;
                    }
                    result.suggestions.push({ ...base, kind: 'climate', description: `${parts.join(' und ')} am Raum anzeigen` });
                    break;
                }
                case 'motion':
                case 'fireAlarm': {
                    const meta = ref.room.meta;
                    if (!d.states.ACTUAL || (d.type === 'motion' ? meta?.motionId : meta?.smokeId)) {
                        result.alreadyBound++;
                        continue;
                    }
                    const what = d.type === 'motion' ? 'Bewegungsmelder' : 'Rauchmelder';
                    result.suggestions.push({ ...base, kind: 'sensor', description: `${what} am Raum anzeigen` });
                    break;
                }
                case 'window':
                case 'windowTilt':
                case 'door': {
                    const want = d.type === 'door' ? 'door' : 'window';
                    const cands = openings.filter(o => o.opening.type === want);
                    const free = cands.filter(o => !o.opening.stateId);
                    const targets = (free.length ? free : cands).map(o => ({ id: o.id, label: openingLabel(o, ref.room) }));
                    const def = targets.find(t => !taken.has(t.id)) ?? targets[0];
                    if (def) taken.add(def.id);
                    result.suggestions.push({
                        ...base,
                        kind: 'contact',
                        targets,
                        defaultTarget: def?.id,
                        description: def ? `Kontakt an ${def.label}` : '',
                        disabledReason: def ? undefined : `Kein${want === 'door' ? 'e Tür' : ' Fenster'} in diesem Raum gezeichnet`,
                    });
                    break;
                }
                case 'blind': {
                    const cands = openings.filter(o => o.opening.type === 'window');
                    const free = cands.filter(o => !o.opening.blindId);
                    const targets = (free.length ? free : cands).map(o => ({ id: o.id, label: openingLabel(o, ref.room) }));
                    const def = targets.find(t => !taken.has(`blind:${t.id}`)) ?? targets[0];
                    if (def) taken.add(`blind:${def.id}`);
                    result.suggestions.push({
                        ...base,
                        kind: 'blind',
                        targets,
                        defaultTarget: def?.id,
                        description: def ? `Rollladen an ${def.label}` : '',
                        disabledReason: def ? undefined : 'Kein Fenster in diesem Raum gezeichnet',
                    });
                    break;
                }
                case 'light': {
                    const targets: Target[] = [
                        ...lamps.map(l => ({ id: l.id, label: `vorhandene ${l.name ?? 'Leuchte'}` })),
                        { id: NEW_LAMP, label: newLampText(d.name) },
                    ];
                    const def = targets.find(t => t.id === (lampFor.get(d.id) ?? NEW_LAMP))!;
                    result.suggestions.push({
                        ...base,
                        kind: 'light',
                        targets,
                        defaultTarget: def.id,
                        description: def.id === NEW_LAMP ? newLampText(d.name) : `Mit ${def.label.replace('vorhandene ', '')} verbinden`,
                    });
                    break;
                }
            }
        }
    }
    return result;
}

export interface Choice {
    suggestion: Suggestion;
    target?: string;
}

/**
 * Light behaviours for a detected light: the lamp follows brightness, on/off
 * and (for Hue and other colour lights) the colour; tapping toggles it.
 */
export function lightBehaviors(d: DetectedDevice): Behavior[] {
    const st = d.states;
    const mx = d.maxOf ?? {};
    // brightness: the dimmer level (SET for "dimmer", DIMMER/BRIGHTNESS for colour lights)
    const levelName = d.type === 'dimmer' ? 'SET' : st.DIMMER ? 'DIMMER' : st.BRIGHTNESS ? 'BRIGHTNESS' : undefined;
    const levelId = levelName ? st[levelName] : undefined;
    const onId = st.ON_SET ?? st.ON ?? (d.type === 'light' ? st.SET : undefined);
    const stateId = levelId ?? onId ?? Object.values(st)[0];
    const max = levelName ? (mx[levelName] ?? 100) : 100;

    const light = { ...(newBehavior('light', stateId) as Extract<Behavior, { type: 'light' }>), max };
    if (onId && onId !== stateId) light.onId = onId;
    const color = colorBinding(d);
    if (color) Object.assign(light, color);

    const action = onId
        ? newBehavior('action', onId)
        : { ...(newBehavior('action', stateId) as Extract<Behavior, { type: 'action' }>), value: String(max) };
    return [light, action];
}

/** Where a colour light's colour comes from, by the richest datapoints it has. */
function colorBinding(d: DetectedDevice): Pick<Extract<Behavior, { type: 'light' }>, 'colorMode' | 'colorIds' | 'colorMax'> | null {
    const st = d.states;
    const mx = d.maxOf ?? {};
    const ids = (names: string[]) => names.map(n => st[n]).filter(Boolean);
    const maxes = (names: string[]) => names.filter(n => st[n]).map(n => mx[n] ?? 0);
    if (st.RGB) return { colorMode: 'rgb', colorIds: [st.RGB] };
    if (st.RGBW) return { colorMode: 'rgb', colorIds: [st.RGBW] };
    if (st.CIE) return { colorMode: 'cie', colorIds: [st.CIE] };
    if (st.HUE) {
        // hue, saturation and (for the white mode) colour temperature, in this order
        const names = ['HUE', 'SATURATION', 'TEMPERATURE'];
        const list = st.SATURATION ? names : ['HUE'];
        return { colorMode: 'hue', colorIds: ids(list), colorMax: maxes(list) };
    }
    if (st.RED && st.GREEN && st.BLUE) return { colorMode: 'rgbParts', colorIds: ids(['RED', 'GREEN', 'BLUE']), colorMax: maxes(['RED', 'GREEN', 'BLUE']) };
    if (st.TEMPERATURE) return { colorMode: 'ct', colorIds: [st.TEMPERATURE] };
    return null;
}

/**
 * Applies the chosen suggestions and room assignments to a copy of the
 * project. `assignments` links ioBroker room enums to 3D rooms (by RoomRef key).
 */
export function applySuggestions(project: Project, choices: Choice[], assignments: Record<string, string> = {}, enumNames: Record<string, string> = {}): Project {
    const p = structuredClone(project);
    const floorOf = (id: string) => p.floors.find(f => f.id === id)!;
    const rooms = projectRooms(p);

    /** Metadata of a room in the copied project, created if the room has none. */
    const metaFor = (ref: RoomRef, fallbackName: string) => {
        const floor = floorOf(ref.floorId);
        const existing = ref.room.meta && floor.rooms[ref.room.meta.id];
        if (existing) return existing;
        const id = uid('r');
        floor.rooms[id] = { id, name: ref.room.meta?.name ?? fallbackName, anchor: ref.room.centroid };
        // later lookups of the same room must find this meta
        ref.room.meta = floor.rooms[id];
        return floor.rooms[id];
    };
    const findOpening = (floorId: string, id: string) => {
        for (const w of Object.values(floorOf(floorId).walls)) {
            const o = w.openings.find(x => x.id === id);
            if (o) return o;
        }
        return undefined;
    };

    for (const [enumId, key] of Object.entries(assignments)) {
        const ref = rooms.find(r => r.key === key);
        if (ref) metaFor(ref, enumNames[enumId] ?? 'Raum').enumId = enumId;
    }

    const newLamps = new Map<string, number>();
    const lampCount = new Map<string, number>();
    for (const c of choices) if (c.suggestion.kind === 'light' && (c.target ?? c.suggestion.defaultTarget) === NEW_LAMP) {
        lampCount.set(c.suggestion.room.key, (lampCount.get(c.suggestion.room.key) ?? 0) + 1);
    }

    for (const { suggestion: s, target: chosen } of choices) {
        const target = chosen ?? s.defaultTarget;
        // re-resolve the room in the copy (suggestions were built on the original)
        const ref = rooms.find(r => r.key === s.room.key) ?? s.room;
        const floor = floorOf(ref.floorId);
        const d = s.device;
        switch (s.kind) {
            case 'climate': {
                const meta = metaFor(ref, d.roomName);
                if (!meta.enumId && d.roomId) meta.enumId = d.roomId;
                if (d.type !== 'humidity' && d.states.ACTUAL && !meta.temperatureId) meta.temperatureId = d.states.ACTUAL;
                const hum = d.type === 'humidity' ? d.states.ACTUAL : (d.states.HUMIDITY ?? d.states.SECOND);
                if (hum && !meta.humidityId) meta.humidityId = hum;
                break;
            }
            case 'sensor': {
                const meta = metaFor(ref, d.roomName);
                if (!meta.enumId && d.roomId) meta.enumId = d.roomId;
                if (d.type === 'motion') meta.motionId ??= d.states.ACTUAL;
                else meta.smokeId ??= d.states.ACTUAL;
                break;
            }
            case 'contact': {
                const o = target && findOpening(ref.floorId, target);
                if (o) o.stateId = d.states.ACTUAL ?? Object.values(d.states)[0];
                break;
            }
            case 'blind': {
                const o = target && findOpening(ref.floorId, target);
                if (o) {
                    o.blindId = d.states.ACTUAL ?? d.states.SET;
                    if (d.max && d.max !== 100) o.blindMax = d.max;
                }
                break;
            }
            case 'light': {
                const behaviors = lightBehaviors(d);
                if (target && target !== NEW_LAMP && floor.objects[target]) {
                    const obj = floor.objects[target];
                    obj.behaviors = [...(obj.behaviors ?? []), ...behaviors];
                    break;
                }
                // a floor lamp for "Stehlampe" & co., a ceiling lamp otherwise
                const standing = /steh|floor|stand/.test(normalizeName(d.name));
                const lamp = builtinAssets().find(a => a.id === (standing ? 'builtin:floorLamp' : 'builtin:ceilingLamp'))!;
                const n = lampCount.get(ref.key) ?? 1;
                const i = newLamps.get(ref.key) ?? 0;
                newLamps.set(ref.key, i + 1);
                const [cx, cy] = ref.room.centroid;
                // several new lamps in one room: line them up through the room centre
                const x = cx + (i - (n - 1) / 2) * 0.9;
                const id = uid('o');
                floor.objects[id] = {
                    id,
                    assetId: lamp.id,
                    name: d.name,
                    x: pointInPolygon([x, cy], ref.room.polygon) ? x : cx,
                    y: cy,
                    elevation: standing ? 0 : floor.height - lamp.size[1],
                    rotation: 0,
                    scale: [1, 1, 1],
                    behaviors,
                };
                break;
            }
        }
        if (s.kind !== 'climate') {
            const meta = metaFor(ref, d.roomName);
            if (!meta.enumId && d.roomId) meta.enumId = d.roomId;
        }
    }
    return p;
}
