/**
 * A fixed number of point lights for all lamps of the house.
 *
 * Every point light in the scene is part of every lit material's shader –
 * also the ones that are switched off – and switching the number of lights
 * recompiles all shaders (a visible stutter). So the lamps only register
 * where they are and how bright they shine; this pool hands its lights to
 * the switched-on lamps nearest to the camera, every frame. Lamps beyond
 * the pool still glow (their shades are emissive), they just do not light
 * the room.
 */
import { useEffect, useId, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { INDOOR_DECAY, indoorDecay } from './LightCulling';

interface LampSource {
    marker: THREE.Object3D;
    color: string;
    intensity: number;
    range: number;
    decay: number;
}

const lamps = new Map<string, LampSource>();

/** A lamp's light, at its marker's place; the pool decides whether it really lights. */
export function LampLight({ position, color, intensity, range, decay }: { position: THREE.Vector3; color: string; intensity: number; range: number; decay: number }) {
    const id = useId();
    const marker = useRef<THREE.Object3D>(null);
    useEffect(() => {
        if (!marker.current) return;
        lamps.set(id, { marker: marker.current, color, intensity, range, decay });
    }, [id, color, intensity, range, decay]);
    useEffect(() => () => void lamps.delete(id), [id]);
    return <object3D ref={marker} position={position} />;
}

/** Is the object shown (it and all its parents visible)? */
function shown(o: THREE.Object3D): boolean {
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (!p.visible) return false;
    return true;
}

export function LightPool({ size }: { size: number }) {
    const refs = useRef<(THREE.PointLight | null)[]>([]);
    useFrame(({ camera }) => {
        const active: { l: LampSource; pos: THREE.Vector3; d: number }[] = [];
        for (const l of lamps.values()) {
            if (l.intensity <= 0 || !l.marker.parent || !shown(l.marker)) continue;
            const pos = l.marker.getWorldPosition(new THREE.Vector3());
            // nearer and brighter lamps first
            active.push({ l, pos, d: pos.distanceToSquared(camera.position) / Math.max(0.1, l.intensity) });
        }
        active.sort((a, b) => a.d - b.d);
        for (let i = 0; i < size; i++) {
            const light = refs.current[i];
            if (!light) continue;
            const a = active[i];
            if (!a) {
                light.intensity = 0;
                continue;
            }
            light.position.copy(a.pos);
            light.color.set(a.l.color);
            light.intensity = a.l.intensity;
            light.distance = a.l.range;
            // inside lamps light only their own room (the shader reads the room from the decay)
            light.decay = a.l.decay === INDOOR_DECAY ? indoorDecay(a.pos.x, a.pos.y, a.pos.z) : a.l.decay;
        }
    });
    return (
        <>
            {Array.from({ length: size }, (_, i) => (
                <pointLight key={i} ref={el => void (refs.current[i] = el)} intensity={0} decay={INDOOR_DECAY} />
            ))}
        </>
    );
}
