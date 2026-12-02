import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';

/**
 * The sun's shadow map is drawn again only when something that casts a
 * shadow (or the sun) has moved, appeared or vanished – not every frame.
 * Without this the whole house is drawn twice per frame, which is the
 * biggest cost on phones; turning the camera does not change the shadows.
 */
export function ShadowUpdater() {
    const gl = useThree(s => s.gl);
    const scene = useThree(s => s.scene);
    const last = useRef(NaN);
    useEffect(() => {
        gl.shadowMap.autoUpdate = false;
        gl.shadowMap.needsUpdate = true;
        return () => {
            gl.shadowMap.autoUpdate = true;
        };
    }, [gl]);
    useFrame(() => {
        // a cheap fingerprint of everything shadow-related: casters' world matrices and visibility, the lights
        let h = 0;
        let n = 0;
        scene.traverseVisible(o => {
            const m = o as THREE.Mesh;
            if (m.isMesh && m.castShadow) {
                const e = m.matrixWorld.elements;
                h += e[0] * 1.3 + e[5] * 1.7 + e[10] * 1.9 + e[12] * 3.1 + e[13] * 5.3 + e[14] * 7.7 + e[2] * 0.7 + e[8] * 0.9;
                n++;
            } else if ((o as THREE.DirectionalLight).isDirectionalLight) {
                const l = o as THREE.DirectionalLight;
                const e = l.matrixWorld.elements;
                h += e[12] * 11.3 + e[13] * 13.1 + e[14] * 17.9 + (l.castShadow ? 19 : 0);
            }
        });
        h += n * 23.7;
        if (h !== last.current) {
            last.current = h;
            gl.shadowMap.needsUpdate = true;
        }
    });
    return null;
}
