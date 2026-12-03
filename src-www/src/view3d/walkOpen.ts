/**
 * Doors and windows open by themselves while walking through the house
 * (Rundgang): a door when the walker comes near it, a window when the
 * walker stands right in front of it. They close again behind.
 */
import { useRef, useState, type RefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';

/** Where the walker is (feet), written by the Walker every frame. */
export const walkerPos = { active: false, x: 0, y: 0, z: 0 };

/** How near (m, horizontally) the walker must come for a door / a window to open. */
export const OPEN_REACH = { door: 1.5, window: 1.0 } as const;

const tmp = new THREE.Vector3();

/**
 * Is the walker near the opening? `ref` is the opening's group (origin at the bottom centre of the opening,
 * at sill height `sill` above its floor).
 */
export function useWalkNear(ref: RefObject<THREE.Object3D | null>, reach: number, sill: number): boolean {
    const [near, setNear] = useState(false);
    const last = useRef(false);
    useFrame(() => {
        let now = false;
        if (walkerPos.active && ref.current) {
            ref.current.getWorldPosition(tmp);
            const floorY = tmp.y - sill;
            now = Math.hypot(walkerPos.x - tmp.x, walkerPos.z - tmp.z) < reach && walkerPos.y > floorY - 0.6 && walkerPos.y < floorY + 1.2;
        }
        if (now !== last.current) {
            last.current = now;
            setNear(now);
        }
    });
    return near;
}

/** A value that moves smoothly towards `target` (0…1), for swinging leaves. */
export function useSmoothed(target: number, seconds = 0.6): number {
    const [v, setV] = useState(target);
    const cur = useRef(target);
    useFrame((state, delta) => {
        const d = target - cur.current;
        if (Math.abs(d) < 0.001) {
            if (cur.current !== target) {
                cur.current = target;
                setV(target);
            }
            return;
        }
        cur.current += Math.sign(d) * Math.min(Math.abs(d), Math.min(delta, 0.05) / seconds);
        setV(cur.current);
        state.invalidate();
    });
    return v;
}
