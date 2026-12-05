/**
 * A label at a storey (instead of the storey buttons): its name; tapped, the
 * storey's menu opens top right (show the storey or go straight to a room).
 * It sits beside the storey (its corner furthest right on the screen), half way up,
 * and moves with the storey in the explosion view.
 */
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import type { DetectedRoom, Floor } from '../model/types';
import { detectRooms } from '../geometry/rooms';

/** The named rooms of a storey, by name (the menu offers them). */
export function namedRooms(floor: Floor): DetectedRoom[] {
    return detectRooms(floor)
        .filter(r => r.meta?.name)
        .sort((a, b) => a.meta!.name.localeCompare(b.meta!.name, 'de'));
}

export function FloorTag(props: {
    floor: Floor;
    /** Where the storey is: its box in plan (x/z) and from floor to ceiling (y, without the explosion offset). */
    box: THREE.Box3;
    /** Explosion offset (animated here like the storey). */
    offset: number;
    /** Its menu is open (top right). */
    open: boolean;
    onToggle: () => void;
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
                <button
                    className={`floor-tag${props.open ? ' open' : ''}`}
                    onPointerDown={e => e.stopPropagation()}
                    onClick={props.onToggle}
                    aria-expanded={props.open}
                    title="Menü des Stockwerks (oben rechts)"
                >
                    {floor.name} <span className="floor-tag-arrow">▸</span>
                </button>
            </Html>
        </group>
    );
}
