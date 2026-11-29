import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';

/** How far away the sun and moon are drawn (inside the camera's far plane, outside the scene). */
const DIST = 300;
const MOON_SIZE = 12;
const SUN_SIZE = 46;

const moonVertex = /* glsl */ `
uniform vec3 uSun;
varying vec2 vUv;
varying vec3 vL;
void main() {
    vUv = uv;
    vL = normalize((viewMatrix * vec4(uSun, 0.0)).xyz);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

/**
 * The moon as a lit sphere: the sun direction (in view space) decides which
 * part is bright, so the phase and the tilt of the crescent come out by
 * themselves. A few grey patches stand in for the maria.
 */
const moonFragment = /* glsl */ `
uniform float uOpacity;
uniform float uDay;
varying vec2 vUv;
varying vec3 vL;
float spot(vec2 p, vec2 c, float r) { return exp(-dot(p - c, p - c) / (r * r)); }
void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;
    vec3 n = vec3(p, sqrt(max(0.0, 1.0 - r * r)));
    float lit = smoothstep(-0.04, 0.1, dot(n, vL));
    float maria = clamp(spot(p, vec2(-0.32, 0.34), 0.27) + spot(p, vec2(0.08, 0.28), 0.2) + spot(p, vec2(0.24, -0.06), 0.2)
        + spot(p, vec2(-0.12, -0.34), 0.17) + 0.7 * spot(p, vec2(0.42, 0.42), 0.12) + 0.6 * spot(p, vec2(-0.5, -0.05), 0.14), 0.0, 1.0);
    vec3 surface = mix(vec3(0.97, 0.95, 0.88), vec3(0.6, 0.61, 0.6), maria * 0.75);
    // limb darkening and a faint earthshine on the dark side
    surface *= 0.82 + 0.18 * n.z;
    vec3 col = surface * (0.05 + 0.95 * lit);
    float edge = smoothstep(1.0, 0.95, r);
    // by day the unlit side lets the blue sky through
    float alpha = uOpacity * edge * mix(1.0, lit * 0.85, uDay);
    gl_FragColor = vec4(col, alpha);
}`;

const glowVertex = /* glsl */ `
varying vec2 vUv;
void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

/** Sun or moon halo: bright core, soft glow; drawn additively. */
const glowFragment = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
uniform float uCore;
varying vec2 vUv;
void main() {
    float r = length(vUv * 2.0 - 1.0);
    if (r > 1.0) discard;
    float core = uCore > 0.0 ? smoothstep(uCore, uCore * 0.85, r) : 0.0;
    float glow = pow(1.0 - r, 2.5) * 0.6;
    float a = clamp(core + glow, 0.0, 1.0);
    gl_FragColor = vec4(uColor * (1.0 + core * 0.15), a * uOpacity);
}`;

export interface SkyBodiesProps {
    /** Unit direction towards the sun (scene coordinates); null = no sun disc. */
    sun: [number, number, number] | null;
    /** Unit direction towards the moon; null = no moon. */
    moon: [number, number, number] | null;
    /** Direction the moon is lit from (the real sun direction, also below the horizon). */
    moonLitFrom: [number, number, number];
    /** 0 night … 1 day. */
    day: number;
    /** 0…1: clouds and fog hide the discs. */
    visibility: number;
}

/** Sun and moon discs, following the camera like the sky so they keep their place on it. */
export function SkyBodies({ sun, moon, moonLitFrom, day, visibility }: SkyBodiesProps) {
    const group = useRef<THREE.Group>(null);
    const moonMat = useMemo(
        () =>
            new THREE.ShaderMaterial({
                vertexShader: moonVertex,
                fragmentShader: moonFragment,
                uniforms: { uSun: { value: new THREE.Vector3(1, 0, 0) }, uOpacity: { value: 1 }, uDay: { value: 0 } },
                transparent: true,
                depthWrite: false,
                fog: false,
            }),
        [],
    );
    const mkGlow = (blending: THREE.Blending) =>
        new THREE.ShaderMaterial({
            vertexShader: glowVertex,
            fragmentShader: glowFragment,
            uniforms: { uColor: { value: new THREE.Color('#fff4d6') }, uOpacity: { value: 1 }, uCore: { value: 0.16 } },
            transparent: true,
            depthWrite: false,
            blending,
            fog: false,
        });
    // the sun is drawn over the sky (additive light would vanish in a bright evening sky)
    const sunMat = useMemo(() => mkGlow(THREE.NormalBlending), []); // eslint-disable-line react-hooks/exhaustive-deps
    const haloMat = useMemo(() => mkGlow(THREE.AdditiveBlending), []); // eslint-disable-line react-hooks/exhaustive-deps
    const sunMesh = useRef<THREE.Mesh>(null);
    const moonMesh = useRef<THREE.Mesh>(null);
    const haloMesh = useRef<THREE.Mesh>(null);

    // sun: white and small high up, larger, orange and dimmer at the horizon
    const sunAlt = sun ? sun[1] : 0;
    const low = Math.min(1, Math.max(0, 1 - sunAlt / 0.25));
    sunMat.uniforms.uColor.value.set('#fff3c8').lerp(new THREE.Color('#ff9440'), low);
    sunMat.uniforms.uOpacity.value = visibility * (0.75 + 0.25 * (1 - low));
    moonMat.uniforms.uSun.value.set(...moonLitFrom).normalize();
    moonMat.uniforms.uOpacity.value = visibility * (0.55 + 0.45 * (1 - day));
    moonMat.uniforms.uDay.value = day;
    haloMat.uniforms.uColor.value.set('#9fb4ff');
    haloMat.uniforms.uCore.value = 0;
    haloMat.uniforms.uOpacity.value = visibility * (1 - day) * 0.25;

    useFrame(({ camera }) => {
        group.current?.position.copy(camera.position);
        for (const [mesh, dir, dist] of [
            [sunMesh.current, sun, DIST],
            [moonMesh.current, moon, DIST - 2],
            [haloMesh.current, moon, DIST],
        ] as const) {
            if (!mesh || !dir) continue;
            mesh.position.set(dir[0] * dist, dir[1] * dist, dir[2] * dist);
            // face the camera with the camera's own axes, so the moon shader's x/y are the screen's
            mesh.quaternion.copy(camera.quaternion);
        }
    });

    if (visibility < 0.02) return null;
    return (
        <group ref={group}>
            {sun && (
                <mesh ref={sunMesh} material={sunMat} renderOrder={5}>
                    <planeGeometry args={[SUN_SIZE * (1 + low * 0.3), SUN_SIZE * (1 + low * 0.3)]} />
                </mesh>
            )}
            {moon && (
                <>
                    <mesh ref={haloMesh} material={haloMat} renderOrder={5}>
                        <planeGeometry args={[MOON_SIZE * 4, MOON_SIZE * 4]} />
                    </mesh>
                    <mesh ref={moonMesh} material={moonMat} renderOrder={6}>
                        <planeGeometry args={[MOON_SIZE, MOON_SIZE]} />
                    </mesh>
                </>
            )}
        </group>
    );
}

/** Direction the moon is lit from, for a phase without a real sun position (the fixed sky presets). */
export function litFromForPhase(moon: [number, number, number], elongation: number, waxing: boolean, northAngle: number): [number, number, number] {
    // waxing: the sun is west of the moon (evening sky), waning: east
    const a = ((waxing ? 270 : 90) + northAngle) * (Math.PI / 180);
    const side = new THREE.Vector3(Math.sin(a), 0, -Math.cos(a));
    const m = new THREE.Vector3(...moon).normalize();
    const axis = new THREE.Vector3().crossVectors(m, side);
    if (axis.lengthSq() < 1e-6) axis.set(0, 1, 0);
    axis.normalize();
    const v = m.applyAxisAngle(axis, elongation);
    return [v.x, v.y, v.z];
}
