/**
 * A label at a storey (instead of the storey buttons): its name, and tapped it
 * folds open to show the storey or go straight to one of its rooms.
 * It sits beside the storey (its corner furthest right on the screen), half way up,
 * and moves with the storey in the explosion view.
 */
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import type { DetectedRoom, Floor } from '../model/types';
import { detectRooms } from '../geometry/rooms';

export function FloorTag(props: {
    floor: Floor;
    /** Where the storey is: its box in plan (x/z) and from floor to ceiling (y, without the explosion offset). */
    box: THREE.Box3;
    /** Explosion offset (animated here like the storey). */
    offset: number;
    open: boolean;
    onToggle: () => void;
    onShow: () => void;
    onRoom: (room: DetectedRoom) => void;
}) {
    const { floor, box } = props;
    const rooms = useMemo(
        () =>
            detectRooms(floor)
                .filter(r => r.meta?.name)
                .sort((a, b) => a.meta!.name.localeCompare(b.meta!.name, 'de')),
        [floor],
    );
    const group = useRef<THREE.Group>(null);
    const at = useRef<THREE.Vector3 | null>(null);
    const target = useMemo(() => new THREE.Vector3(), []);
    const ndc = useMemo(() => new THREE.Vector3(), []);
    const el = useRef<HTMLDivElement>(null);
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
        // in the lower half of the screen it folds open upwards (above the home button)
        el.current?.classList.toggle('up', ndc.copy(at.current).project(state.camera).y < 0);
    });
    return (
        <group ref={group}>
            <Html zIndexRange={props.open ? [70, 61] : [60, 50]}>
                <div ref={el} className={`floor-tag${props.open ? ' open' : ''}`} onPointerDown={e => e.stopPropagation()}>
                    <button className="floor-tag-name" onClick={props.onToggle} aria-expanded={props.open} title={props.open ? 'Zuklappen' : 'Aufklappen'}>
                        <span className="floor-tag-arrow">▸</span> {floor.name}
                    </button>
                    {props.open && (
                        <div className="floor-tag-body">
                            <button className="floor-tag-show" onClick={props.onShow}>
                                ⤵ Stockwerk anzeigen
                            </button>
                            {rooms.map(r => (
                                <button key={r.meta!.id} onClick={() => props.onRoom(r)}>
                                    {r.meta!.name}
                                </button>
                            ))}
                        </div>
                    )}
                </div>
            </Html>
        </group>
    );
}
