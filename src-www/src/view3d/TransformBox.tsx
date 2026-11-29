/**
 * Transformation box for a selected object (as in StackCAD):
 *
 * - white cubes at the corners of the bottom face: resize in both directions
 *   of the floor, the opposite corner stays where it is;
 * - black cubes at the middle of the bottom edges: resize in one direction;
 * - white cube in the middle of the top: change the height (the bottom stays);
 * - black arrow above it: lift / lower the object.
 *
 * Handles keep their size on the screen, turn blue under the pointer and red
 * while dragged; sizes snap to the grid, and with `proportional` all three
 * directions change by the same factor.
 *
 * The component works in its parent's coordinates: the object is
 * position · rotation · scale applied to a local box (`min`, `max`, unscaled).
 */
import { useMemo, useRef, useState } from 'react';
import { Html } from '@react-three/drei';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';

type V3 = [number, number, number];
type Axis = 'x' | 'y' | 'z';
const AXES: Axis[] = ['x', 'y', 'z'];

export interface BoxTransform {
    position: V3;
    scale: V3;
}

export interface TransformBoxProps {
    position: V3;
    quaternion: THREE.Quaternion;
    /** Positive scale factors (a mirror is the caller's business). */
    scale: V3;
    /** The object's own box, before scaling. */
    min: V3;
    max: V3;
    /** Size step for snapping (m); 0 = free. */
    grid: number;
    proportional: boolean;
    /** Lowest allowed position.y (e.g. the floor), or undefined for none. */
    minY?: number;
    /** No height handles (e.g. objects that must keep their height). */
    noHeight?: boolean;
    onStart?: () => void;
    onChange: (t: BoxTransform) => void;
    onEnd?: () => void;
}

interface Handle {
    kind: 'corner' | 'edge' | 'top' | 'lift';
    local: THREE.Vector3;
    /** Axes that do not change when this handle is dragged. */
    locked: Axis[];
    bottomAxis: Axis;
    bottomVal: number;
}

/** True while a box handle is dragged (lets editors ignore the same pointer press, e.g. for a selection frame). */
let dragging = false;
export const isBoxDragging = () => dragging;

const BOX = new THREE.BoxGeometry(1, 1, 1);
const ARROW = (() => {
    const g = new THREE.ConeGeometry(0.9, 2.4, 16);
    g.translate(0, 1.2, 0);
    return g;
})();
const COLORS = { white: '#ffffff', black: '#111111', hover: '#3b82f6', active: '#ef4444' };

/** The handles for a box with this orientation: the face pointing down decides which side is "bottom". */
function buildHandles(min: THREE.Vector3, max: THREE.Vector3, q: THREE.Quaternion, noHeight: boolean): Handle[] {
    const faces = [
        { n: new THREE.Vector3(0, 1, 0), axis: 'y' as Axis, val: max.y },
        { n: new THREE.Vector3(0, -1, 0), axis: 'y' as Axis, val: min.y },
        { n: new THREE.Vector3(1, 0, 0), axis: 'x' as Axis, val: max.x },
        { n: new THREE.Vector3(-1, 0, 0), axis: 'x' as Axis, val: min.x },
        { n: new THREE.Vector3(0, 0, 1), axis: 'z' as Axis, val: max.z },
        { n: new THREE.Vector3(0, 0, -1), axis: 'z' as Axis, val: min.z },
    ];
    let bottom = faces[1];
    let lowest = Infinity;
    for (const f of faces) {
        const y = f.n.clone().applyQuaternion(q).y;
        if (y < lowest) {
            lowest = y;
            bottom = f;
        }
    }
    const top = faces.find(f => f.axis === bottom.axis && f !== bottom)!;
    const [a1, a2] = AXES.filter(a => a !== bottom.axis);
    const mid = (a: Axis) => (min[a] + max[a]) / 2;
    const at = (v1: number, v2: number, face = bottom) => {
        const p = new THREE.Vector3();
        p[face.axis] = face.val;
        p[a1] = v1;
        p[a2] = v2;
        return p;
    };
    const base = { bottomAxis: bottom.axis, bottomVal: bottom.val };
    const hs: Handle[] = [];
    for (const v1 of [min[a1], max[a1]]) for (const v2 of [min[a2], max[a2]]) hs.push({ kind: 'corner', local: at(v1, v2), locked: [bottom.axis], ...base });
    for (const v1 of [min[a1], max[a1]]) hs.push({ kind: 'edge', local: at(v1, mid(a2)), locked: [bottom.axis, a2], ...base });
    for (const v2 of [min[a2], max[a2]]) hs.push({ kind: 'edge', local: at(mid(a1), v2), locked: [bottom.axis, a1], ...base });
    if (!noHeight) hs.push({ kind: 'top', local: at(mid(a1), mid(a2), top), locked: [a1, a2], ...base });
    hs.push({ kind: 'lift', local: at(mid(a1), mid(a2), top), locked: [], ...base });
    return hs;
}

export function TransformBox(props: TransformBoxProps) {
    const { camera, gl, controls } = useThree();
    const min = useMemo(() => new THREE.Vector3(...props.min), [props.min]);
    const max = useMemo(() => new THREE.Vector3(...props.max), [props.max]);
    const q = props.quaternion;
    const handles = useMemo(() => buildHandles(min, max, q, !!props.noHeight), [min, max, q, props.noHeight]);
    const [hover, setHover] = useState<number | null>(null);
    const [active, setActive] = useState<number | null>(null);
    const [size, setSize] = useState<string | null>(null);
    const root = useRef<THREE.Group>(null);
    const meshes = useRef<(THREE.Mesh | null)[]>([]);
    const latest = useRef(props);
    latest.current = props;
    // big handles on touch screens from the start (the last input then decides)
    const touch = useRef(typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);

    /** Handle position in the parent's coordinates. */
    const parentPos = (h: Handle, p = latest.current) => {
        const v = h.local.clone().multiply(new THREE.Vector3(...p.scale)).applyQuaternion(p.quaternion).add(new THREE.Vector3(...p.position));
        if (h.kind === 'lift') v.y += 0; // lifted on screen in useFrame
        return v;
    };

    // constant on-screen size, colours
    useFrame(() => {
        const g = root.current;
        if (!g) return;
        g.updateMatrixWorld();
        handles.forEach((h, i) => {
            const m = meshes.current[i];
            if (!m) return;
            const p = parentPos(h);
            const world = p.clone().applyMatrix4(g.matrixWorld);
            const k = camera.position.distanceTo(world) * 0.012 * (touch.current ? 1.8 : 1);
            if (h.kind === 'lift') p.y += 2.8 * k + 0.02;
            m.position.copy(p);
            m.quaternion.copy(h.kind === 'lift' ? new THREE.Quaternion() : q);
            m.scale.setScalar(k);
            const mat = m.material as THREE.MeshLambertMaterial;
            const base = h.kind === 'corner' || h.kind === 'top' ? COLORS.white : COLORS.black;
            mat.color.set(i === active ? COLORS.active : i === hover ? COLORS.hover : base);
            // lit faces for a solid look, plus some glow of its own so the handle stays clear in dark scenes
            mat.emissive.copy(mat.color).multiplyScalar(0.3);
        });
    });

    const start = (i: number, e: ThreeEvent<PointerEvent>) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        touch.current = e.pointerType === 'touch';
        const g = root.current!;
        const h = handles[i];
        const p0 = latest.current;
        const parentWorld = g.matrixWorld.clone();
        const parentInv = parentWorld.clone().invert();
        const startScale = new THREE.Vector3(...p0.scale);
        const startPos = new THREE.Vector3(...p0.position);
        const size0 = max.clone().sub(min);
        // the opposite corner / edge / bottom stays: anchor in local (unscaled) coordinates
        const anchor = new THREE.Vector3();
        for (const a of AXES) {
            const v = h.local[a];
            anchor[a] = Math.abs(v - min[a]) < 1e-6 ? max[a] : Math.abs(v - max[a]) < 1e-6 ? min[a] : (min[a] + max[a]) / 2;
        }
        if (Math.abs(h.local[h.bottomAxis] - h.bottomVal) < 1e-6 || h.kind === 'top') anchor[h.bottomAxis] = h.bottomVal;
        const toParent = (local: THREE.Vector3, scale: THREE.Vector3, pos: THREE.Vector3) => local.clone().multiply(scale).applyQuaternion(q).add(pos);
        const anchorParent = toParent(anchor, startScale, startPos);

        // the plane the pointer moves on (world coordinates)
        const hp = parentPos(h, p0).applyMatrix4(parentWorld);
        const camDir = camera.getWorldDirection(new THREE.Vector3());
        let normal: THREE.Vector3;
        if (h.kind === 'lift') {
            normal = new THREE.Vector3(camDir.x, 0, camDir.z);
            if (normal.lengthSq() < 1e-4) normal.set(0, 0, 1);
        } else if (h.locked.length === 1) {
            normal = new THREE.Vector3();
            normal[h.locked[0]] = 1;
            normal.applyQuaternion(q).transformDirection(parentWorld);
        } else normal = camDir.clone().negate();
        const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal.normalize(), hp);
        const ray = new THREE.Raycaster();
        const hit = (ev: PointerEvent) => {
            const r = gl.domElement.getBoundingClientRect();
            ray.setFromCamera(new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1), camera);
            const w = ray.ray.intersectPlane(plane, new THREE.Vector3());
            return w ? w.applyMatrix4(parentInv) : null;
        };
        const first = hit(e.nativeEvent);
        if (!first) return;
        const snap = (v: number) => {
            const g = latest.current.grid;
            return g ? Math.round(v / g) * g : v;
        };

        const ctl = controls as unknown as { enabled: boolean } | null;
        if (ctl) ctl.enabled = false;
        dragging = true;
        setActive(i);
        latest.current.onStart?.();

        const move = (ev: PointerEvent) => {
            const p = hit(ev);
            if (!p) return;
            const cur = latest.current;
            if (h.kind === 'lift') {
                let y = snap(startPos.y + (p.y - first.y));
                if (cur.minY !== undefined) y = Math.max(cur.minY, y);
                cur.onChange({ position: [startPos.x, y, startPos.z], scale: [startScale.x, startScale.y, startScale.z] });
                setSize(`Höhe über Boden ${fmt(y - (cur.minY ?? 0))}`);
                return;
            }
            // pointer in the object's unscaled local frame (of the start)
            const local = p.clone().sub(startPos).applyQuaternion(q.clone().invert()).divide(startScale);
            const scale = startScale.clone();
            for (const a of AXES) {
                if (h.locked.includes(a) || size0[a] < 1e-9) continue;
                const len = Math.max(cur.grid || 0.005, snap(Math.abs(local[a] - anchor[a]) * startScale[a]));
                scale[a] = len / size0[a];
            }
            if (cur.proportional) {
                const moved = AXES.filter(a => !h.locked.includes(a) && size0[a] > 1e-9);
                if (moved.length) {
                    const ratio = Math.max(...moved.map(a => scale[a] / startScale[a]));
                    scale.copy(startScale).multiplyScalar(ratio);
                }
            }
            // keep the anchor where it was
            const pos = startPos.clone().add(anchorParent.clone().sub(toParent(anchor, scale, startPos)));
            if (cur.minY !== undefined && h.kind !== 'top') pos.y = Math.max(cur.minY, pos.y);
            cur.onChange({ position: [pos.x, pos.y, pos.z], scale: [scale.x, scale.y, scale.z] });
            setSize(`${fmt(size0.x * scale.x)} × ${fmt(size0.y * scale.y)} × ${fmt(size0.z * scale.z)}`);
        };
        const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            window.removeEventListener('pointercancel', up);
            if (ctl) ctl.enabled = true;
            dragging = false;
            setActive(null);
            setSize(null);
            latest.current.onEnd?.();
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('pointercancel', up);
    };

    const labelPos = useMemo(() => {
        const top = handles.find(h => h.kind === 'lift');
        return top ? parentPos(top) : new THREE.Vector3(...props.position);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [handles, props.position, props.scale]);

    return (
        <group ref={root}>
            {handles.map((h, i) => (
                <mesh
                    key={i}
                    ref={el => void (meshes.current[i] = el)}
                    geometry={h.kind === 'lift' ? ARROW : BOX}
                    renderOrder={1000}
                    onPointerDown={e => start(i, e)}
                    onPointerOver={e => {
                        e.stopPropagation();
                        setHover(i);
                        document.body.style.cursor = h.kind === 'lift' ? 'ns-resize' : 'grab';
                    }}
                    onPointerOut={() => {
                        setHover(cur => (cur === i ? null : cur));
                        document.body.style.cursor = '';
                    }}
                >
                    <meshLambertMaterial depthTest={false} depthWrite={false} />
                    {/* outline only (a slightly larger silhouette behind the handle) – no wireframe edges */}
                    <mesh geometry={h.kind === 'lift' ? ARROW : BOX} scale={1.32} renderOrder={999} raycast={() => null}>
                        <meshBasicMaterial color={h.kind === 'corner' || h.kind === 'top' ? '#111111' : '#ffffff'} side={THREE.BackSide} depthTest={false} depthWrite={false} />
                    </mesh>
                </mesh>
            ))}
            {size && (
                <Html position={labelPos} center zIndexRange={[30, 0]} style={{ pointerEvents: 'none', transform: 'translateY(-34px)' }}>
                    <div className="box-size">{size}</div>
                </Html>
            )}
        </group>
    );
}

const fmt = (m: number) => `${(Math.round(m * 1000) / 10).toLocaleString('de-DE')} cm`;
