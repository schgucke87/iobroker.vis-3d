/**
 * A label at a storey with its name; tapped, the storey is shown.
 * It sits beside the storey (its corner furthest right on the screen), half way up,
 * and moves with the storey in the explosion view.
 */
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import type { Floor } from '../model/types';

export function FloorTag(props: {
    floor: Floor;
    /** Where the storey is: its box in plan (x/z) and from floor to ceiling (y, without the explosion offset). */
    box: THREE.Box3;
    /** Explosion offset (animated here like the storey). */
    offset: number;
    onClick: () => void;
}) {
    const { floor, box } = props;
    const group = useRef<THREE.Group>(null);
    const at = useRef<THREE.Vector3 | null>(null);
    const target = useMemo(() => new THREE.Vector3(), []);
    const ndc = useMemo(() => new THREE.Vector3(), []);
    useFrame((state, dt) => {
        const g = group.current;
        if (!g) return;
        // the corner furthest right on the screen, half way up: the label stands beside the storey
        const y = box.min.y + Math.min(1.3, (box.max.y - box.min.y) / 2) + props.offset;
        let best = -Infinity;
        for (const x of [box.min.x, box.max.x])
            for (const z of [box.min.z, box.max.z]) {
                const sx = ndc.set(x, y, z).project(state.camera).x;
                if (sx > best) {
                    best = sx;
                    target.set(x, y, z);
                }
            }
        if (!at.current) at.current = target.clone();
        const k = 1 - Math.exp(-dt * 5);
        at.current.lerp(target, k);
        if (at.current.distanceToSquared(target) < 1e-6) at.current.copy(target);
        else state.invalidate();
        g.position.copy(at.current);
    });
    return (
        <group ref={group}>
            <Html zIndexRange={[60, 50]}>
                <button className="floor-tag" onPointerDown={e => e.stopPropagation()} onClick={props.onClick} title={`${floor.name} anzeigen`}>
                    {floor.name}
                </button>
            </Html>
        </group>
    );
}
