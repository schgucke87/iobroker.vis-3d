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
import { getBackend, setStateValue, useStateValue } from '../iobroker/connect';
import { detectRooms } from '../geometry/rooms';
import { pointInPolygon } from '../geometry/vec';
import { dreameDevice, fitRobotTransform, robotStatusText } from '../model/robot';
import type { RobotBehavior } from './RobotView';

type Mode = 'goto' | 'rooms';

/** What the view is picking for a robot right now, and where it was sent. */
export const useRobotPick = create<{
    pick: { mode: Mode; objectId: string; behaviorId: string } | null;
    rooms: string[];
    target: { objectId: string; at: Vec2; ts: number } | null;
}>(() => ({ pick: null, rooms: [], target: null }));

export const startRobotPick = (mode: Mode, objectId: string, behaviorId: string) => useRobotPick.setState({ pick: { mode, objectId, behaviorId }, rooms: [] });
const stopPick = () => useRobotPick.setState({ pick: null, rooms: [] });

/** Can the robot do anything in the menu (or show its status)? */
export const robotHasMenu = (b: RobotBehavior) =>
    !!(b.statusId || b.batteryId || Object.values(b.commands ?? {}).some(Boolean) || (b.gotoXId && b.gotoYId) || b.rooms?.length);

const COMMANDS: { key: keyof NonNullable<RobotBehavior['commands']>; label: string; icon: string; color?: string }[] = [
    { key: 'start', label: 'Saugen', icon: '▶', color: '#2e8b57' },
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

/** "Saugt · 🔋 72 %" (null when the robot reports neither). */
export function useRobotStatus(b: RobotBehavior | undefined): string | null {
    const v = useStateValue(b?.statusId || undefined);
    const bat = useStateValue(b?.batteryId || undefined);
    const id = b?.statusId;
    const [states, setStates] = useState<Record<string, string> | null>(() => (id ? (statesCache.get(id) ?? null) : null));
    useEffect(() => {
        if (!id) return;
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
    if (!b) return null;
    const status = robotStatusText(v, states, !!dreameDevice(b.statusId ?? ''));
    const n = typeof bat === 'number' ? bat : Number(bat);
    const battery = bat !== undefined && bat !== null && bat !== '' && Number.isFinite(n) ? `🔋 ${Math.round(n)} %` : null;
    const text = [status, battery].filter(Boolean).join(' · ');
    return text || null;
}

// ---------- the menu part ----------

/** Below the buttons: status, "drive there" and "clean rooms". */
export function RobotMenuExtras({ b, objectId, close }: { b: RobotBehavior; objectId: string; close: () => void }) {
    const status = useRobotStatus(b);
    const calibrated = (b.refs?.length ?? 0) >= 2;
    return (
        <div className="robot-menu">
            {status && <div className="robot-menu-status">{status}</div>}
            {b.gotoXId && b.gotoYId && (
                <button
                    disabled={!calibrated}
                    title={calibrated ? 'Danach auf den Boden tippen' : 'Erst im Editor kalibrieren'}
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
                    🧹 Räume saugen …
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
    for (const r of b.rooms) setStateValue(r.id, chosen.includes(r.plan ?? r.label));
    setTimeout(() => setStateValue(b.roomStartId!, true), 500);
}

/** The bar at the bottom while picking: what to tap, the chosen rooms, start and cancel. */
export function RobotPickBar() {
    const { pick, rooms } = useRobotPick();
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
    return (
        <div className="robot-pick-bar">
            {pick.mode === 'goto' ? (
                <span>📍 Auf den Boden tippen, wohin der Roboter fahren soll</span>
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
                    <button
                        className="primary"
                        disabled={!rooms.length}
                        onClick={() => {
                            cleanRobotRooms(b, rooms);
                            stopPick();
                        }}
                    >
                        Saugen{rooms.length ? ` (${rooms.length})` : ''}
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
    const target = useRobotPick(s => (s.target?.objectId === objectId ? s.target : null));
    const floor = useEditor(s => s.project.floors.find(f => f.objects[objectId]));
    const { camera, gl, invalidate } = useThree();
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
            if (e.target !== gl.domElement) return;
            // a drag (turning the view) is no tap
            if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) return;
            const parent = frame.current?.parent;
            if (!parent) return;
            const p = floorPoint(e, gl.domElement, camera, parent);
            e.stopPropagation();
            if (!p) return;
            if (pick.mode === 'goto') {
                if (sendRobotTo(b, objectId, p)) stopPick();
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
    }, [pick, gl, camera, b, objectId, cleanable, invalidate]);

    // the target counts as reached when the robot is close (or after five minutes)
    useEffect(() => {
        if (!target) return;
        const reached = robotAt && Math.hypot(robotAt[0] - target.at[0], robotAt[1] - target.at[1]) < 0.35;
        if (reached || Date.now() - target.ts > 300_000) useRobotPick.setState({ target: null });
    }, [robotAt, target]);

    const shapes = useMemo(() => cleanable.map(r => ({ name: r.meta!.name, geo: roomShape(r.polygon) })), [cleanable]);
    useEffect(() => () => shapes.forEach(s => s.geo.dispose()), [shapes]);
    useEffect(() => invalidate(), [chosen, pick, target, invalidate]);

    return (
        <group ref={frame}>
            {shapes.map(s => (
                <mesh key={s.name} geometry={s.geo} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]} raycast={() => null} userData={{ noWalk: true }}>
                    <meshBasicMaterial color="#3d8bfd" transparent opacity={chosen.includes(s.name) ? 0.45 : 0.12} depthWrite={false} />
                </mesh>
            ))}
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
    const status = useRobotStatus(found?.b);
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
            {status && <span className="mi-state">{status}</span>}
            <div className="mi-robot-buttons">
                {c.start && (
                    <button title="Saugen" onClick={() => press(c.start)}>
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
            {!small && (b.gotoXId || (b.rooms?.length && b.roomStartId)) && (
                <div className="mi-robot-buttons">
                    {b.gotoXId && b.gotoYId && (b.refs?.length ?? 0) >= 2 && (
                        <button title="Hinfahren: danach auf den Boden tippen" onClick={() => pick('goto')}>
                            📍 Hinfahren
                        </button>
                    )}
                    {!!b.rooms?.length && b.roomStartId && (
                        <button title="Räume antippen, dann Saugen" onClick={() => pick('rooms')}>
                            🧹 Räume
                        </button>
                    )}
                </div>
            )}
        </div>
    );
}
