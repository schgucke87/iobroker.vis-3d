/**
 * Controlling a robot vacuum from the view: its menu (status, commands),
 * sending it to a tapped point, and choosing rooms to clean by tapping them.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { create } from 'zustand';
import type { Floor, MenuDef, MenuItem, Project, Vec2 } from '../model/types';
import { useEditor } from '../model/store';
import { getBackend, setStateValue, useConnection, useStateValue } from '../iobroker/connect';
import { detectRooms } from '../geometry/rooms';
import { pointInPolygon } from '../geometry/vec';
import { zoneTask, DREAME_SETTINGS, dreameDevice, robotErrorId, robotFaultText, robotStatusLine, robotTaskId, robotTaskPaused, dreameZoneCommand, fitRobotTransform, modeHides, robotStatusText, settingLabel, zoneBox, type RobotSetting, type RobotZone } from '../model/robot';
import type { RobotBehavior } from './RobotView';

type Mode = 'goto' | 'rooms' | 'zone';

/** What the view is picking for a robot right now, and where it was sent. */
export const useRobotPick = create<{
    pick: { mode: Mode; objectId: string; behaviorId: string } | null;
    rooms: string[];
    /** Zone corners tapped so far (plan, m): each two make a zone. */
    corners: Vec2[];
    target: { objectId: string; at: Vec2; ts: number } | null;
    /** Zones being cleaned, per robot object: shown until the task is over (kept over a reload). */
    tasks: Record<string, ZoneTaskState>;
}>(() => ({ pick: null, rooms: [], corners: [], target: null, tasks: loadTasks() }));

interface ZoneTaskState {
    /** Outlines on the plan (m), as the robot cleans them. */
    outlines: Vec2[][];
    since: number;
    /** The robot reported zone cleaning since. */
    running: boolean;
}

const TASKS_KEY = 'vis3d.robotZones';
function loadTasks(): Record<string, ZoneTaskState> {
    try {
        const v = JSON.parse(localStorage.getItem(TASKS_KEY) ?? '{}') as Record<string, ZoneTaskState>;
        return v && typeof v === 'object' ? v : {};
    } catch {
        return {};
    }
}
function setTask(objectId: string, task: ZoneTaskState | null) {
    const tasks = { ...useRobotPick.getState().tasks };
    if (task) tasks[objectId] = task;
    else delete tasks[objectId];
    useRobotPick.setState({ tasks });
    try {
        localStorage.setItem(TASKS_KEY, JSON.stringify(tasks));
    } catch {
        /* only for this visit */
    }
}

export const startRobotPick = (mode: Mode, objectId: string, behaviorId: string) => useRobotPick.setState({ pick: { mode, objectId, behaviorId }, rooms: [], corners: [] });
const stopPick = () => useRobotPick.setState({ pick: null, rooms: [], corners: [] });

/** The zones of the tapped corners (a lone last corner is no zone yet). */
const cornerZones = (c: Vec2[]): RobotZone[] => Array.from({ length: Math.floor(c.length / 2) }, (_, i) => [c[2 * i], c[2 * i + 1]]);

const calibrated = (b: RobotBehavior) => (b.refs?.length ?? 0) >= 2;
/** Can the robot clean zones (Dreame command datapoint and a calibration to turn plan points into robot points)? */
export const robotCanZone = (b: RobotBehavior) => !!b.zoneId && calibrated(b);

/** Can the robot do anything in the menu (or show its status)? */
export const robotHasMenu = (b: RobotBehavior) =>
    !!(b.statusId || b.batteryId || Object.values(b.commands ?? {}).some(Boolean) || (b.gotoXId && b.gotoYId) || b.rooms?.length || b.modeId || b.suctionId || b.waterId || b.zoneId);

const COMMANDS: { key: keyof NonNullable<RobotBehavior['commands']>; label: string; icon: string; color?: string }[] = [
    { key: 'start', label: 'Start', icon: '▶', color: '#2e8b57' },
    { key: 'pause', label: 'Pause', icon: '⏸' },
    { key: 'stop', label: 'Stopp', icon: '⏹', color: '#c0392b' },
    { key: 'dock', label: 'Zur Station', icon: '🏠' },
    { key: 'locate', label: 'Finden', icon: '🔊' },
];

/** The robot's buttons as a menu (3 columns). */
export function robotMenu(b: RobotBehavior, title: string): MenuDef {
    const items: MenuItem[] = [];
    for (const c of COMMANDS) {
        const id = b.commands?.[c.key];
        if (!id) continue;
        const n = items.length;
        items.push({ id: `rc_${c.key}`, kind: 'button', label: c.label, icon: c.icon, stateId: id, mode: 'set', value: 'true', color: c.color, x: n % 3, y: Math.floor(n / 3), w: 1, h: 1 });
    }
    return { title, cols: 3, items };
}

// ---------- status ----------

const statesCache = new Map<string, Record<string, string> | null>();

/** The value list (common.states) of a datapoint, loaded once. */
function useStates(id: string | undefined): Record<string, string> | null {
    const [states, setStates] = useState<Record<string, string> | null>(() => (id ? (statesCache.get(id) ?? null) : null));
    useEffect(() => {
        if (!id) return setStates(null);
        if (statesCache.has(id)) return setStates(statesCache.get(id) ?? null);
        let alive = true;
        void getBackend()
            ?.stateValues?.(id)
            .then(s => {
                statesCache.set(id, s ?? null);
                if (alive) setStates(s ?? null);
            })
            .catch(() => {});
        return () => {
            alive = false;
        };
    }, [id]);
    return states;
}

/** The robot's status line ("Saugt · 🔋 72 %", "⚠ Frischwassertank leer · 🔋 80 %") and its error (null when fine). */
export function useRobotState(b: RobotBehavior | undefined): { text: string | null; fault: string | null } {
    const v = useStateValue(b?.statusId || undefined);
    const bat = useStateValue(b?.batteryId || undefined);
    const states = useStates(b?.statusId || undefined);
    const errorId = b ? robotErrorId(b) : undefined;
    const taskId = b ? robotTaskId(b) : undefined;
    const err = useStateValue(errorId);
    const errStates = useStates(errorId);
    const task = useStateValue(taskId);
    const taskStates = useStates(taskId);
    if (!b) return { text: null, fault: null };
    const dreame = !!dreameDevice(b.statusId ?? '') || !!dreameDevice(errorId ?? '');
    const fault = robotFaultText(err, errStates, dreame, v);
    const status = robotStatusLine({ status: robotStatusText(v, states, dreame), statusValue: v, fault, paused: robotTaskPaused(task, taskStates), dreame });
    const n = typeof bat === 'number' ? bat : Number(bat);
    const battery = bat !== undefined && bat !== null && bat !== '' && Number.isFinite(n) ? `🔋 ${Math.round(n)} %` : null;
    const text = [status, battery].filter(Boolean).join(' · ');
    return { text: text || null, fault };
}

// ---------- cleaning settings ----------

const SETTINGS: { key: RobotSetting; field: 'modeId' | 'suctionId' | 'waterId'; label: string }[] = [
    { key: 'mode', field: 'modeId', label: 'Modus' },
    { key: 'suction', field: 'suctionId', label: 'Saugkraft' },
    { key: 'water', field: 'waterId', label: 'Wasser' },
];

/** The options of a setting: its value list, else the Dreame adapter's (for a Dreame datapoint). */
function useSettingOptions(id: string | undefined, key: RobotSetting): [string, string][] {
    const states = useStates(id);
    const list = states && Object.keys(states).length ? states : id && dreameDevice(id) ? DREAME_SETTINGS[key] : null;
    return list ? Object.entries(list).map(([v, l]) => [v, settingLabel(l)]) : [];
}

const same = (a: unknown, b: string) => a !== undefined && a !== null && String(a) === b;

function SettingRow({ id, setting, label, hidden }: { id: string; setting: RobotSetting; label: string; hidden?: boolean }) {
    const value = useStateValue(id);
    const options = useSettingOptions(id, setting);
    if (hidden || !options.length) return null;
    return (
        <div className="robot-setting">
            <span>{label}</span>
            <div className="robot-setting-options">
                {options.map(([v, l]) => (
                    <button
                        key={v}
                        className={same(value, v) ? 'on' : ''}
                        aria-pressed={same(value, v)}
                        onClick={() => setStateValue(id, /^-?\d+$/.test(v) ? Number(v) : v)}
                    >
                        {l}
                    </button>
                ))}
            </div>
        </div>
    );
}

/** Mode, suction and water as rows of buttons (only those the robot has; water hides while only vacuuming and so on). */
export function RobotSettings({ b }: { b: RobotBehavior }) {
    const mode = useStateValue(b.modeId || undefined);
    const modeOptions = useSettingOptions(b.modeId || undefined, 'mode');
    const hides = modeHides(modeOptions.find(([v]) => same(mode, v))?.[1]);
    if (!b.modeId && !b.suctionId && !b.waterId) return null;
    return (
        <div className="robot-settings">
            {SETTINGS.map(s => {
                const id = b[s.field];
                return id ? <SettingRow key={s.key} id={id} setting={s.key} label={s.label} hidden={hides === s.key} /> : null;
            })}
        </div>
    );
}

/** Writes the chosen settings once more: some robots only take them right before a start. */
function resendSettings(b: RobotBehavior) {
    const { values } = useConnection.getState();
    for (const id of [b.modeId, b.suctionId, b.waterId]) {
        const v = id ? values[id]?.val : undefined;
        if (id && v !== undefined && v !== null && v !== '') setStateValue(id, v);
    }
}

const numberOf = (id: string | undefined) => {
    const v = id ? useConnection.getState().values[id]?.val : undefined;
    const n = typeof v === 'number' ? v : Number(v);
    return v !== undefined && v !== null && v !== '' && Number.isFinite(n) ? n : undefined;
};

// ---------- the menu part ----------

/** Below the buttons: status, settings, "drive there", "clean rooms" and "clean a zone". */
export function RobotMenuExtras({ b, objectId, close }: { b: RobotBehavior; objectId: string; close: () => void }) {
    const { text: status, fault } = useRobotState(b);
    return (
        <div className="robot-menu">
            {status && <div className={`robot-menu-status${fault ? ' fault' : ''}`}>{status}</div>}
            <RobotSettings b={b} />
            {b.gotoXId && b.gotoYId && (
                <button
                    disabled={!calibrated(b)}
                    title={calibrated(b) ? 'Danach auf den Boden tippen' : 'Erst im Editor kalibrieren'}
                    onClick={() => {
                        startRobotPick('goto', objectId, b.id);
                        close();
                    }}
                >
                    📍 Hinfahren …
                </button>
            )}
            {!!b.rooms?.length && b.roomStartId && (
                <button
                    onClick={() => {
                        startRobotPick('rooms', objectId, b.id);
                        close();
                    }}
                >
                    🧹 Räume reinigen …
                </button>
            )}
            {b.zoneId && (
                <button
                    disabled={!calibrated(b)}
                    title={calibrated(b) ? 'Danach zwei gegenüberliegende Ecken auf dem Boden antippen' : 'Erst im Editor kalibrieren'}
                    onClick={() => {
                        startRobotPick('zone', objectId, b.id);
                        close();
                    }}
                >
                    ▭ Zone reinigen …
                </button>
            )}
        </div>
    );
}

// ---------- picking (DOM bar) ----------

function findRobot(objectId: string, behaviorId: string, floors: Floor[]) {
    for (const f of floors) {
        const b = f.objects[objectId]?.behaviors?.find(x => x.id === behaviorId);
        if (b?.type === 'robot') return { b, floor: f };
    }
    return null;
}

/** Sends the robot to a plan point (metres). */
export function sendRobotTo(b: RobotBehavior, objectId: string, at: Vec2): boolean {
    const t = b.refs ? fitRobotTransform(b.refs, b.unit ?? 'mm', b.mirror, b.adjust) : null;
    if (!t || !b.gotoXId || !b.gotoYId) return false;
    const [x, y] = t.invert(at);
    setStateValue(b.gotoXId, Math.round(x));
    setStateValue(b.gotoYId, Math.round(y));
    // the coordinates first, then the start
    if (b.gotoStartId) setTimeout(() => setStateValue(b.gotoStartId!, true), 400);
    useRobotPick.setState({ target: { objectId, at, ts: Date.now() } });
    return true;
}

/** Cleans the chosen rooms (plan room names, or the robot's names for rooms not on the plan). */
export function cleanRobotRooms(b: RobotBehavior, chosen: string[]) {
    if (!b.rooms?.length || !b.roomStartId) return;
    resendSettings(b);
    for (const r of b.rooms) setStateValue(r.id, chosen.includes(r.plan ?? r.label));
    setTimeout(() => setStateValue(b.roomStartId!, true), 500);
}

/** Cleans zones (plan corners) with the chosen suction and water. */
export function cleanRobotZones(b: RobotBehavior, objectId: string, zones: RobotZone[]): boolean {
    const t = b.refs ? fitRobotTransform(b.refs, b.unit ?? 'mm', b.mirror, b.adjust) : null;
    if (!t || !b.zoneId || !zones.length) return false;
    resendSettings(b);
    const cmd = dreameZoneCommand(
        zones.map(z => zoneBox(t, z).box),
        { suction: numberOf(b.suctionId), water: numberOf(b.waterId) },
    );
    setTimeout(() => setStateValue(b.zoneId!, cmd), 500);
    setTask(objectId, { outlines: zones.map(z => zoneBox(t, z).outline), since: Date.now(), running: false });
    return true;
}

/** Zones smaller than this (m) are taps that missed, not zones. */
const MIN_ZONE = 0.3;
const zoneOk = ([a, c]: RobotZone) => Math.abs(a[0] - c[0]) >= MIN_ZONE && Math.abs(a[1] - c[1]) >= MIN_ZONE;

/** The bar at the bottom while picking: what to tap, the chosen rooms, start and cancel. */
export function RobotPickBar() {
    const { pick, rooms, corners } = useRobotPick();
    const robot = useEditor(s => (pick ? (findRobot(pick.objectId, pick.behaviorId, s.project.floors)?.b ?? null) : null));
    useEffect(() => {
        if (!pick) return;
        const esc = (e: KeyboardEvent) => e.key === 'Escape' && stopPick();
        window.addEventListener('keydown', esc);
        return () => window.removeEventListener('keydown', esc);
    }, [pick]);
    if (!pick || !robot) return null;
    const b = robot;
    const names = [...new Set((b.rooms ?? []).map(r => r.plan ?? r.label))];
    const zones = cornerZones(corners);
    return (
        <div className="robot-pick-bar">
            {pick.mode === 'goto' ? (
                <span>📍 Auf den Boden tippen, wohin der Roboter fahren soll</span>
            ) : pick.mode === 'zone' ? (
                <>
                    <span>
                        ▭{' '}
                        {corners.length % 2
                            ? 'Jetzt die gegenüberliegende Ecke antippen'
                            : zones.length
                              ? `${zones.length === 1 ? '1 Zone' : `${zones.length} Zonen`} – für eine weitere wieder zwei Ecken antippen`
                              : 'Zwei gegenüberliegende Ecken der Zone auf dem Boden antippen'}
                    </span>
                    {corners.length > 0 && (
                        <button title="Letzte Ecke zurücknehmen" onClick={() => useRobotPick.setState({ corners: corners.slice(0, -1) })}>
                            ↶
                        </button>
                    )}
                    <RobotSettings b={b} />
                    <button
                        className="primary"
                        disabled={!zones.length}
                        onClick={() => {
                            if (cleanRobotZones(b, pick.objectId, zones)) stopPick();
                        }}
                    >
                        Starten
                    </button>
                </>
            ) : (
                <>
                    <span>🧹 Räume antippen:</span>
                    <div className="robot-pick-rooms">
                        {names.map(n => (
                            <button
                                key={n}
                                className={rooms.includes(n) ? 'on' : ''}
                                onClick={() => useRobotPick.setState({ rooms: rooms.includes(n) ? rooms.filter(x => x !== n) : [...rooms, n] })}
                            >
                                {n}
                            </button>
                        ))}
                    </div>
                    <RobotSettings b={b} />
                    <button
                        className="primary"
                        disabled={!rooms.length}
                        onClick={() => {
                            cleanRobotRooms(b, rooms);
                            stopPick();
                        }}
                    >
                        Starten{rooms.length ? ` (${rooms.length})` : ''}
                    </button>
                </>
            )}
            <button onClick={stopPick}>Abbrechen</button>
        </div>
    );
}

// ---------- picking (3D, in the storey's frame) ----------

/** Plan point under a screen point: the ray meets the storey floor (y = 0 in the storey's frame). */
function floorPoint(e: MouseEvent, canvas: HTMLCanvasElement, camera: THREE.Camera, frame: THREE.Object3D): Vec2 | null {
    const r = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, camera);
    frame.updateMatrixWorld();
    const local = ray.ray.clone().applyMatrix4(frame.matrixWorld.clone().invert());
    if (Math.abs(local.direction.y) < 1e-6) return null;
    const t = -local.origin.y / local.direction.y;
    if (t < 0) return null;
    const p = local.at(t, new THREE.Vector3());
    return [p.x, p.z];
}

/** Room outline as a flat shape on the floor (plan x/y → shape x/−y, laid down by the mesh rotation). */
function roomShape(poly: Vec2[]) {
    const s = new THREE.Shape(poly.map(([x, y]) => new THREE.Vector2(x, -y)));
    return new THREE.ShapeGeometry(s);
}

/**
 * While picking for this robot: catches taps on the view (before anything
 * else gets them), turns them into plan points and shows the cleanable rooms.
 * Also shows where the robot was sent.
 */
export function RobotPicker({ objectId, b, robotAt }: { objectId: string; b: RobotBehavior; robotAt: Vec2 | null }) {
    const pick = useRobotPick(s => (s.pick?.objectId === objectId && s.pick.behaviorId === b.id ? s.pick : null));
    const chosen = useRobotPick(s => s.rooms);
    const corners = useRobotPick(s => (s.pick?.objectId === objectId ? s.corners : null));
    const target = useRobotPick(s => (s.target?.objectId === objectId ? s.target : null));
    const floor = useEditor(s => s.project.floors.find(f => f.objects[objectId]));
    const { camera, gl, events, invalidate } = useThree();
    const frame = useRef<THREE.Group>(null);
    const planRooms = useMemo(() => (floor && pick?.mode === 'rooms' ? detectRooms(floor).filter(r => r.meta) : []), [floor, pick?.mode]);
    const cleanable = useMemo(() => {
        const names = new Set((b.rooms ?? []).map(r => r.plan).filter(Boolean));
        return planRooms.filter(r => names.has(r.meta!.name));
    }, [planRooms, b.rooms]);

    useEffect(() => {
        if (!pick) return;
        let down: { x: number; y: number } | null = null;
        const onDown = (e: PointerEvent) => {
            down = { x: e.clientX, y: e.clientY };
        };
        const onClick = (e: MouseEvent) => {
            // the floor, or a label lying over it (labels are drawn in the canvas' container)
            const t = e.target as Node | null;
            const connected = events.connected as unknown;
            const container = connected instanceof HTMLElement ? connected : gl.domElement.parentElement;
            if (t !== gl.domElement && !(container && t && container.contains(t))) return;
            // a drag (turning the view) is no tap
            if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) return;
            const parent = frame.current?.parent;
            if (!parent) return;
            const p = floorPoint(e, gl.domElement, camera, parent);
            e.stopPropagation();
            if (!p) return;
            if (pick.mode === 'goto') {
                if (sendRobotTo(b, objectId, p)) stopPick();
            } else if (pick.mode === 'zone') {
                const { corners } = useRobotPick.getState();
                // the second corner of a zone too close to the first is a slip: it moves the first instead
                if (corners.length % 2 && !zoneOk([corners[corners.length - 1], p])) useRobotPick.setState({ corners: [...corners.slice(0, -1), p] });
                else useRobotPick.setState({ corners: [...corners, p] });
            } else {
                const room = cleanable.find(r => pointInPolygon(p, r.polygon));
                if (!room) return;
                const n = room.meta!.name;
                const { rooms } = useRobotPick.getState();
                useRobotPick.setState({ rooms: rooms.includes(n) ? rooms.filter(x => x !== n) : [...rooms, n] });
            }
            invalidate();
        };
        window.addEventListener('pointerdown', onDown, true);
        window.addEventListener('click', onClick, true);
        document.body.classList.add('robot-picking');
        return () => {
            window.removeEventListener('pointerdown', onDown, true);
            window.removeEventListener('click', onClick, true);
            document.body.classList.remove('robot-picking');
        };
    }, [pick, gl, events, camera, b, objectId, cleanable, invalidate]);

    // the target counts as reached when the robot is close (or after five minutes)
    useEffect(() => {
        if (!target) return;
        const reached = robotAt && Math.hypot(robotAt[0] - target.at[0], robotAt[1] - target.at[1]) < 0.35;
        if (reached || Date.now() - target.ts > 300_000) useRobotPick.setState({ target: null });
    }, [robotAt, target]);

    const shapes = useMemo(() => cleanable.map(r => ({ name: r.meta!.name, geo: roomShape(r.polygon) })), [cleanable]);
    useEffect(() => () => shapes.forEach(s => s.geo.dispose()), [shapes]);
    // the zones as the robot will clean them (boxes along its own map), and a lone first corner
    const zoneShapes = useMemo(() => {
        const t = pick?.mode === 'zone' && b.refs ? fitRobotTransform(b.refs, b.unit ?? 'mm', b.mirror, b.adjust) : null;
        return t && corners ? cornerZones(corners).map(z => roomShape(zoneBox(t, z).outline)) : [];
    }, [pick?.mode, corners, b.refs, b.unit, b.mirror, b.adjust]);
    useEffect(() => () => zoneShapes.forEach(g => g.dispose()), [zoneShapes]);

    // a started zone task: its zones stay until the robot is done
    const task = useRobotPick(s => s.tasks[objectId]);
    const status = useStateValue(b.statusId || undefined);
    useEffect(() => {
        if (!task) return;
        const check = () => {
            const st = zoneTask(useConnection.getState().values[b.statusId ?? '']?.val, task);
            if (st === 'done') setTask(objectId, null);
            else if (st === 'running' && !task.running) setTask(objectId, { ...task, running: true });
        };
        check();
        // also when the status does not change (never starts)
        const timer = setInterval(check, 15_000);
        return () => clearInterval(timer);
    }, [task, status, b.statusId, objectId]);
    const taskShapes = useMemo(() => (task ? task.outlines.map(o => ({ fill: roomShape(o), line: new THREE.BufferGeometry().setFromPoints(o.map(([x, y]) => new THREE.Vector3(x, 0.03, y))) })) : []), [task?.outlines]);
    useEffect(() => () => taskShapes.forEach(g => (g.fill.dispose(), g.line.dispose())), [taskShapes]);
    const lone = pick?.mode === 'zone' && corners && corners.length % 2 ? corners[corners.length - 1] : null;
    useEffect(() => invalidate(), [chosen, pick, target, corners, taskShapes, invalidate]);

    return (
        <group ref={frame}>
            {shapes.map(s => (
                <mesh key={s.name} geometry={s.geo} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]} raycast={() => null} userData={{ noWalk: true }}>
                    <meshBasicMaterial color="#3d8bfd" transparent opacity={chosen.includes(s.name) ? 0.45 : 0.12} depthWrite={false} />
                </mesh>
            ))}
            {zoneShapes.map((g, i) => (
                <mesh key={i} geometry={g} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]} raycast={() => null} userData={{ noWalk: true }}>
                    <meshBasicMaterial color="#3d8bfd" transparent opacity={0.4} depthWrite={false} />
                </mesh>
            ))}
            {taskShapes.map((g, i) => (
                <group key={`task${i}`}>
                    <mesh geometry={g.fill} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]} raycast={() => null} userData={{ noWalk: true }}>
                        <meshBasicMaterial color="#3d8bfd" transparent opacity={0.22} depthWrite={false} />
                    </mesh>
                    <lineLoop geometry={g.line} raycast={() => null} userData={{ noWalk: true }}>
                        <lineBasicMaterial color="#3d8bfd" transparent opacity={0.9} depthWrite={false} />
                    </lineLoop>
                </group>
            ))}
            {lone && (
                <mesh rotation={[-Math.PI / 2, 0, 0]} position={[lone[0], 0.025, lone[1]]} raycast={() => null} userData={{ noWalk: true }}>
                    <ringGeometry args={[0.06, 0.12, 24]} />
                    <meshBasicMaterial color="#3d8bfd" transparent opacity={0.95} depthWrite={false} />
                </mesh>
            )}
            {target && (
                <group position={[target.at[0], 0, target.at[1]]}>
                    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.025, 0]} raycast={() => null} userData={{ noWalk: true }}>
                        <ringGeometry args={[0.16, 0.22, 32]} />
                        <meshBasicMaterial color="#e67e22" transparent opacity={0.9} depthWrite={false} />
                    </mesh>
                    <mesh position={[0, 0.3, 0]} raycast={() => null}>
                        <cylinderGeometry args={[0.012, 0.012, 0.6, 8]} />
                        <meshBasicMaterial color="#e67e22" />
                    </mesh>
                    <mesh position={[0.07, 0.53, 0]} raycast={() => null}>
                        <boxGeometry args={[0.14, 0.09, 0.01]} />
                        <meshBasicMaterial color="#e67e22" />
                    </mesh>
                </group>
            )}
        </group>
    );
}

// ---------- the ready-made menu element ----------

/** Objects with a robot vacuum behaviour (for choosing one in the menu designer). */
export function robotObjects(p: Project): { id: string; name: string; floor: string }[] {
    return p.floors.flatMap(f => Object.values(f.objects).filter(o => o.behaviors?.some(b => b.type === 'robot')).map(o => ({ id: o.id, name: o.name ?? 'Saugroboter', floor: f.name })));
}

/** Menu element "Saugroboter": status, the main buttons and (when tall enough) drive there / clean rooms. */
export function RobotTile({ item: i, live }: { item: MenuItem; live: boolean }) {
    const objectId = useEditor(s => i.robotId ?? robotObjects(s.project)[0]?.id ?? null);
    const floorId = useEditor(s => (objectId ? (s.project.floors.find(f => f.objects[objectId])?.id ?? null) : null));
    const robot = useEditor(s => {
        const o = objectId && floorId ? s.project.floors.find(f => f.id === floorId)?.objects[objectId] : undefined;
        const b = o?.behaviors?.find(x => x.type === 'robot');
        return b?.type === 'robot' ? b : null;
    });
    const found = robot && objectId && floorId ? { b: robot, objectId, floorId } : null;
    const { text: status, fault } = useRobotState(found?.b);
    const icon = i.icon ?? '🤖';
    if (!found) {
        return (
            <div className="menu-item mi-robot">
                <span className="mi-label">
                    {icon} {i.label}
                </span>
                <span className="mi-state">Kein Saugroboter im Plan</span>
            </div>
        );
    }
    const { b } = found;
    const c = b.commands ?? {};
    const press = (id?: string) => live && id && setStateValue(id, true);
    const pick = (mode: Mode) => {
        if (!live) return;
        // the robot's storey must be in view to tap on it
        useEditor.getState().setFocusFloor(floorId);
        startRobotPick(mode, objectId, b.id);
    };
    const small = i.h < 2;
    return (
        <div className={`menu-item mi-robot ${small ? 'row' : ''}`}>
            <span className="mi-label">
                {icon} {i.label}
            </span>
            {status && <span className={`mi-state${fault ? ' mi-robot-fault' : ''}`}>{status}</span>}
            <div className="mi-robot-buttons">
                {c.start && (
                    <button title="Start" onClick={() => press(c.start)}>
                        ▶
                    </button>
                )}
                {c.pause && (
                    <button title="Pause" onClick={() => press(c.pause)}>
                        ⏸
                    </button>
                )}
                {c.dock && (
                    <button title="Zur Station" onClick={() => press(c.dock)}>
                        🏠
                    </button>
                )}
                {!small && c.stop && (
                    <button title="Stopp" onClick={() => press(c.stop)}>
                        ⏹
                    </button>
                )}
            </div>
            {!small && (b.gotoXId || (b.rooms?.length && b.roomStartId) || robotCanZone(b)) && (
                <div className="mi-robot-buttons">
                    {b.gotoXId && b.gotoYId && (b.refs?.length ?? 0) >= 2 && (
                        <button title="Hinfahren: danach auf den Boden tippen" onClick={() => pick('goto')}>
                            📍 Hinfahren
                        </button>
                    )}
                    {!!b.rooms?.length && b.roomStartId && (
                        <button title="Räume antippen, dann Starten" onClick={() => pick('rooms')}>
                            🧹 Räume
                        </button>
                    )}
                    {robotCanZone(b) && (
                        <button title="Zone: zwei Ecken antippen, dann Starten" onClick={() => pick('zone')}>
                            ▭ Zone
                        </button>
                    )}
                </div>
            )}
        </div>
    );
}
