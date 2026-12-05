/**
 * Labels in the 3D view hide while a wall, a floor slab or the roof stands
 * between them and the camera – also those of other storeys.
 *
 * The labels are HTML on top of the picture, so the depth buffer does not hide
 * them. Instead every label registers an anchor point; a few times per second
 * (and once after the camera stopped) a ray from the camera to each anchor is
 * tested against the building's solid parts, which are marked with
 * `userData.occluder`. Storeys that are hidden or faded out do not cover.
 */
import { createContext, useContext, useEffect, useId, useRef, type ReactNode } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Html } from './Html';
import * as THREE from 'three';

/**
 * How the labels of a storey show: hidden by what stands in front (overview,
 * walk), always (the selected storey seen from above – nothing of it hides
 * them) or not at all (other storeys while one is selected).
 */
export type LabelMode = 'occluded' | 'always' | 'hidden';
export const LabelModeContext = createContext<LabelMode>('occluded');

/** userData of meshes that hide labels behind them (walls, slabs, roof). */
export const OCCLUDER = { occluder: true } as const;

interface Entry {
    anchor: THREE.Object3D;
    set: (hidden: boolean) => void;
    hidden: boolean;
}

const labels = new Map<string, Entry>();

/** Registers an anchor; `set` is told whenever the label becomes hidden or visible again. */
export function useOcclusion(anchor: React.RefObject<THREE.Object3D | null>, set: (hidden: boolean) => void, enabled = true) {
    const id = useId();
    const setRef = useRef(set);
    setRef.current = set;
    useEffect(() => {
        if (!anchor.current || !enabled) return;
        const e: Entry = { anchor: anchor.current, set: h => setRef.current(h), hidden: false };
        labels.set(id, e);
        return () => {
            labels.delete(id);
            // no longer tested: show again
            if (e.hidden) setRef.current(false);
        };
    }, [id, anchor, enabled]);
}

/** drei's <Html> that fades out while walls cover its position. */
export function OccludedHtml({ position, children, zIndexRange }: { position: [number, number, number]; children: ReactNode; zIndexRange?: [number, number] }) {
    const anchor = useRef<THREE.Group>(null);
    const el = useRef<HTMLDivElement>(null);
    const mode = useContext(LabelModeContext);
    useOcclusion(
        anchor,
        hidden => {
            if (el.current) el.current.classList.toggle('occluded', hidden);
        },
        mode === 'occluded',
    );
    if (mode === 'hidden') return null;
    return (
        <group ref={anchor} position={position}>
            <Html center zIndexRange={zIndexRange} style={{ pointerEvents: 'none' }}>
                <div ref={el} className="occludable">
                    {children}
                </div>
            </Html>
        </group>
    );
}

/** Is the object shown (it and all its parents visible)? */
function shown(o: THREE.Object3D): boolean {
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
    return true;
}

/** Covers only while (nearly) opaque: a storey fading away stops hiding labels. */
function solid(m: THREE.Mesh): boolean {
    const mat = Array.isArray(m.material) ? m.material[0] : m.material;
    return !mat || !mat.transparent || mat.opacity > 0.5;
}

/** Hits this close in front of a label do not count: the wall a door badge sits in, the floor under a room name. */
const MARGIN = 0.25;
const INTERVAL = 0.1;

export function LabelOcclusion() {
    const scene = useThree(s => s.scene);
    const invalidate = useThree(s => s.invalidate);
    const state = useRef({ last: -1, collected: -1, occluders: [] as THREE.Mesh[], cam: new THREE.Matrix4(), pending: 0 as ReturnType<typeof setTimeout> | 0 });
    const ray = useRef(new THREE.Raycaster());
    useEffect(() => () => void (state.current.pending && clearTimeout(state.current.pending)), []);

    useFrame(({ camera, clock }) => {
        const s = state.current;
        const t = clock.elapsedTime;
        if (t - s.last < INTERVAL) {
            // too soon: make sure there is one more check after the camera came to rest
            if (!s.pending) s.pending = setTimeout(() => ((s.pending = 0), invalidate()), INTERVAL * 1000 + 20);
            return;
        }
        s.last = t;
        if (t - s.collected > 0.5 || s.collected < 0) {
            s.collected = t;
            s.occluders = [];
            scene.traverse(o => {
                if ((o as THREE.Mesh).isMesh && (o.userData as { occluder?: boolean }).occluder) s.occluders.push(o as THREE.Mesh);
            });
        }
        const active = s.occluders.filter(m => shown(m) && solid(m));
        const from = camera.getWorldPosition(new THREE.Vector3());
        const to = new THREE.Vector3();
        const dir = new THREE.Vector3();
        const rc = ray.current;
        for (const e of labels.values()) {
            e.anchor.getWorldPosition(to);
            dir.subVectors(to, from);
            const dist = dir.length();
            let hidden = false;
            if (dist > MARGIN) {
                rc.set(from, dir.divideScalar(dist));
                rc.near = 0;
                rc.far = dist - MARGIN;
                hidden = rc.intersectObjects(active, false).length > 0;
            }
            if (hidden !== e.hidden) {
                e.hidden = hidden;
                e.set(hidden);
            }
        }
    });
    return null;
}
