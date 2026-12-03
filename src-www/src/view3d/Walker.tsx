/**
 * Rundgang: walk through the house at eye level, like in a video game.
 * Keys (WASD / arrows, Shift runs, Space jumps), dragging looks around; on
 * touch screens the joystick (WalkHud) moves and dragging the view looks.
 */
import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { walkerPos } from './walkOpen';
import { EYE, RUN_SPEED, WALK_SPEED, walkStep, type WalkWorld, type Walker as WalkerState } from './walkPhysics';

/** Shared with the on-screen joystick (outside the canvas). */
export const walkInput = { x: 0, y: 0, lookX: 0, lookY: 0 };

const KEYS: Record<string, [number, number]> = {
    KeyW: [0, 1],
    ArrowUp: [0, 1],
    KeyS: [0, -1],
    ArrowDown: [0, -1],
    KeyA: [-1, 0],
    ArrowLeft: [-1, 0],
    KeyD: [1, 0],
    ArrowRight: [1, 0],
};

/** Can the walker bump into this mesh or stand on it? Invisible helpers, rain and similar effects do not count. */
function solid(o: THREE.Object3D): o is THREE.Mesh {
    const m = o as THREE.Mesh;
    if (!m.isMesh || o.userData.noWalk) return false;
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
        if (!mat.visible || mat.colorWrite === false) return false;
        if (mat.transparent && (mat.opacity < 0.05 || !mat.depthWrite)) return false;
    }
    return true;
}

export function Walker({ house }: { house: THREE.Box3 | null }) {
    const camera = useThree(s => s.camera) as THREE.PerspectiveCamera;
    const scene = useThree(s => s.scene);
    const dom = useThree(s => s.gl.domElement);
    const invalidate = useThree(s => s.invalidate);

    const state = useRef<WalkerState | null>(null);
    const look = useRef({ yaw: 0, pitch: 0 });
    const eye = useRef<number | null>(null);
    const keys = useRef(new Set<string>());
    const houseRef = useRef(house);
    houseRef.current = house;
    const meshes = useRef<{ list: THREE.Mesh[]; at: number }>({ list: [], at: -1 });

    // the world as the walker feels it: raycasts against what is visible
    const world = useRef<WalkWorld | null>(null);
    if (!world.current) {
        const ray = new THREE.Raycaster();
        const origin = new THREE.Vector3();
        const dir = new THREE.Vector3();
        const inHouse = (x: number, z: number) => {
            const h = houseRef.current;
            return !!h && x > h.min.x && x < h.max.x && z > h.min.z && z < h.max.z;
        };
        const targets = () => {
            const now = performance.now();
            if (now - meshes.current.at > 500) {
                const list: THREE.Mesh[] = [];
                scene.traverseVisible(o => solid(o) && list.push(o));
                meshes.current = { list, at: now };
            }
            return meshes.current.list;
        };
        world.current = {
            groundBelow(x, top, z) {
                ray.set(origin.set(x, top, z), dir.set(0, -1, 0));
                ray.far = 60;
                // inside the house the terrain does not count: it would cover the stairs to the basement
                const skipGround = inHouse(x, z);
                for (const hit of ray.intersectObjects(targets(), false)) {
                    if (skipGround && hit.object.userData.walkGround) continue;
                    return hit.point.y;
                }
                return null;
            },
            obstacle(x, y, z, dx, dz, far) {
                ray.set(origin.set(x, y, z), dir.set(dx, 0, dz));
                ray.far = far;
                const hit = ray.intersectObjects(targets(), false)[0];
                return hit ? hit.distance : null;
            },
        };
    }

    // start: in front of the house, on the side the camera looked from, facing it
    useEffect(() => {
        const center = house ? house.getCenter(new THREE.Vector3()) : new THREE.Vector3();
        const away = new THREE.Vector3(camera.position.x - center.x, 0, camera.position.z - center.z);
        if (away.lengthSq() < 1e-6) away.set(0, 0, 1);
        away.normalize();
        const reach = house ? Math.max(house.max.x - house.min.x, house.max.z - house.min.z) / 2 + 4 : 4;
        const x = center.x + away.x * reach;
        const z = center.z + away.z * reach;
        const ground = world.current!.groundBelow(x, 3, z) ?? 0;
        state.current = { x, y: ground, z, vy: 0, grounded: true };
        eye.current = null;
        look.current = { yaw: Math.atan2(away.x, away.z), pitch: -0.05 };

        // ?debug: tests can put the walker somewhere and read where it is
        const dbg = (window as unknown as { __vis3d?: Record<string, unknown> }).__vis3d;
        if (dbg) dbg.walker = { state, look };

        const fov = camera.fov;
        const near = camera.near;
        camera.fov = 70;
        camera.near = 0.05;
        camera.updateProjectionMatrix();
        invalidate();
        return () => {
            camera.fov = fov;
            camera.near = near;
            camera.updateProjectionMatrix();
            walkInput.x = walkInput.y = walkInput.lookX = walkInput.lookY = 0;
            walkerPos.active = false;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // keys and looking around by dragging
    useEffect(() => {
        const typing = (e: KeyboardEvent) => e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
        const down = (e: KeyboardEvent) => {
            if (typing(e)) return;
            if (KEYS[e.code] || e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'Space') {
                keys.current.add(e.code);
                e.preventDefault();
                invalidate();
            }
        };
        const up = (e: KeyboardEvent) => keys.current.delete(e.code);
        const blur = () => keys.current.clear();
        let drag: { id: number; x: number; y: number } | null = null;
        const pDown = (e: PointerEvent) => {
            if (drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
            drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
        };
        const pMove = (e: PointerEvent) => {
            if (!drag || e.pointerId !== drag.id) return;
            const k = e.pointerType === 'touch' ? 0.006 : 0.004;
            look.current.yaw -= (e.clientX - drag.x) * k;
            look.current.pitch = THREE.MathUtils.clamp(look.current.pitch - (e.clientY - drag.y) * k, -1.3, 1.3);
            drag.x = e.clientX;
            drag.y = e.clientY;
            invalidate();
        };
        const pUp = (e: PointerEvent) => {
            if (drag?.id === e.pointerId) drag = null;
        };
        window.addEventListener('keydown', down);
        window.addEventListener('keyup', up);
        window.addEventListener('blur', blur);
        dom.addEventListener('pointerdown', pDown);
        window.addEventListener('pointermove', pMove);
        window.addEventListener('pointerup', pUp);
        window.addEventListener('pointercancel', pUp);
        return () => {
            window.removeEventListener('keydown', down);
            window.removeEventListener('keyup', up);
            window.removeEventListener('blur', blur);
            dom.removeEventListener('pointerdown', pDown);
            window.removeEventListener('pointermove', pMove);
            window.removeEventListener('pointerup', pUp);
            window.removeEventListener('pointercancel', pUp);
        };
    }, [dom, invalidate]);

    useFrame((_, delta) => {
        const s = state.current;
        if (!s) return;
        const dt = Math.min(delta, 0.05);
        // wanted direction: keys plus joystick, relative to where we look
        let fx = walkInput.x;
        let fy = walkInput.y;
        for (const k of keys.current) {
            const v = KEYS[k];
            if (v) {
                fx += v[0];
                fy += v[1];
            }
        }
        const len = Math.hypot(fx, fy);
        if (len > 1) {
            fx /= len;
            fy /= len;
        }
        const run = keys.current.has('ShiftLeft') || keys.current.has('ShiftRight') || Math.hypot(walkInput.x, walkInput.y) > 0.95;
        const speed = (run ? RUN_SPEED : WALK_SPEED) * dt;
        // the second joystick turns the view (full deflection: about a third of a turn per second)
        if (walkInput.lookX || walkInput.lookY) {
            look.current.yaw -= walkInput.lookX * 2.2 * dt;
            look.current.pitch = THREE.MathUtils.clamp(look.current.pitch + walkInput.lookY * 1.4 * dt, -1.3, 1.3);
        }
        const { yaw, pitch } = look.current;
        // forward is where the camera looks (yaw 0 looks along -z)
        const sin = Math.sin(yaw);
        const cos = Math.cos(yaw);
        const mx = (-sin * fy + cos * fx) * speed;
        const mz = (-cos * fy - sin * fx) * speed;
        const jump = keys.current.has('Space');
        const next = walkStep(s, [mx, mz], dt, world.current!, jump);
        state.current = next;
        walkerPos.active = true;
        walkerPos.x = next.x;
        walkerPos.y = next.y;
        walkerPos.z = next.z;

        // the eye follows the feet smoothly (steps would otherwise jerk the view)
        const target = next.y + EYE;
        const e = eye.current === null || !next.grounded ? target : eye.current + (target - eye.current) * (1 - Math.exp(-dt * 14));
        eye.current = e;
        camera.position.set(next.x, e, next.z);
        camera.rotation.set(pitch, yaw, 0, 'YXZ');
        camera.updateMatrixWorld();

        const busy = len > 0.01 || !!walkInput.lookX || !!walkInput.lookY || !next.grounded || Math.abs(target - e) > 0.002;
        if (busy) invalidate();
    });

    return null;
}
