/**
 * Robot vacuum in 3D: the object drives smoothly to the position its
 * datapoint reports (robots report every few seconds), turns into the
 * direction it drives and can leave a trail on the floor.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { Behavior, Vec2 } from '../model/types';
import { useStateValue } from '../iobroker/connect';
import { fitRobotTransform, headingYaw, parseRobotPosition } from '../model/robot';

export type RobotBehavior = Extract<Behavior, { type: 'robot' }>;

/** Jumps longer than this (m) are not driven but taken at once (e.g. the robot was carried, or the map changed). */
const JUMP = 4;
const TRAIL_MAX = 3000;
/** Trails survive re-rendering (and switching storeys) while the page is open. */
const trails = new Map<string, Vec2[]>();

/** Where the robot is on the plan (metres), or null (no value yet, or not calibrated). */
export function useRobotTarget(b: RobotBehavior | undefined): { target: Vec2 | null; raw: Vec2 | null } {
    const v = useStateValue(b?.stateId || undefined);
    const vy = useStateValue(b?.yId || undefined);
    const transform = useMemo(
        () => (b?.refs ? fitRobotTransform(b.refs, b.unit ?? 'mm', b.mirror, b.adjust) : null),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [JSON.stringify(b?.refs), b?.unit, b?.mirror, JSON.stringify(b?.adjust)],
    );
    const raw = b ? parseRobotPosition(v, b.yId ? vy : undefined) : null;
    const key = raw ? `${raw[0]},${raw[1]}` : '';
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const target = useMemo(() => (raw && transform ? transform.apply(raw) : null), [key, transform]);
    return { target, raw };
}

/** Moves the object's group (in the storey's frame) towards the target, at the pace the robot reports. */
export function RobotDriver({ group, target, start }: { group: React.RefObject<THREE.Group | null>; target: Vec2 | null; start: { x: number; y: number; yaw: number; elevation: number } }) {
    const invalidate = useThree(s => s.invalidate);
    const st = useRef<{ x: number; y: number; yaw: number; speed: number; last: number; gap: number; tx: number; ty: number } | null>(null);
    useEffect(() => {
        if (!target) return;
        const now = performance.now();
        const s = st.current;
        if (!s) {
            st.current = { x: target[0], y: target[1], yaw: start.yaw, speed: 0, last: now, gap: 3000, tx: target[0], ty: target[1] };
        } else {
            const gap = Math.min(15000, Math.max(500, now - s.last));
            // the robot reports every few seconds: drive the way in about the time until the next report
            s.gap = s.gap * 0.6 + gap * 0.4;
            s.last = now;
            const dist = Math.hypot(target[0] - s.x, target[1] - s.y);
            if (dist > JUMP) {
                s.x = target[0];
                s.y = target[1];
            }
            s.tx = target[0];
            s.ty = target[1];
            s.speed = dist / (s.gap / 1000);
        }
        invalidate();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [target?.[0], target?.[1]]);

    useFrame((_, delta) => {
        const g = group.current;
        const s = st.current;
        if (!g || !s) return;
        const dt = Math.min(delta, 0.1);
        const dx = s.tx - s.x;
        const dy = s.ty - s.y;
        const dist = Math.hypot(dx, dy);
        let busy = false;
        if (dist > 0.002) {
            const step = Math.min(dist, Math.max(s.speed, 0.05) * dt);
            s.x += (dx / dist) * step;
            s.y += (dy / dist) * step;
            // turn towards where it drives (shortest way round)
            if (dist > 0.01) {
                const want = headingYaw(dx, dy);
                let diff = want - s.yaw;
                diff = Math.atan2(Math.sin(diff), Math.cos(diff));
                s.yaw += diff * Math.min(1, dt * 6);
            }
            busy = true;
        }
        g.position.set(s.x, start.elevation, s.y);
        g.rotation.set(0, s.yaw, 0);
        if (busy) invalidate();
    });
    return null;
}

/** The way the robot drove, as a line on the floor. */
export function RobotTrail({ id, target, color = '#3d8bfd' }: { id: string; target: Vec2 | null; color?: string }) {
    const [version, setVersion] = useState(0);
    useEffect(() => {
        if (!target) return;
        const list = trails.get(id) ?? [];
        const last = list[list.length - 1];
        if (!last || Math.hypot(last[0] - target[0], last[1] - target[1]) > 0.03) {
            // a jump starts a new piece (NaN breaks the line)
            if (last && Math.hypot(last[0] - target[0], last[1] - target[1]) > JUMP) list.push([NaN, NaN]);
            list.push(target);
            if (list.length > TRAIL_MAX) list.splice(0, list.length - TRAIL_MAX);
            trails.set(id, list);
            setVersion(v => v + 1);
        }
    }, [id, target]);
    const line = useMemo(() => {
        const pts = trails.get(id) ?? [];
        const segs: number[] = [];
        for (let i = 1; i < pts.length; i++) {
            const a = pts[i - 1];
            const b = pts[i];
            if (Number.isNaN(a[0]) || Number.isNaN(b[0])) continue;
            segs.push(a[0], 0.015, a[1], b[0], 0.015, b[1]);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(segs, 3));
        const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.55, depthWrite: false });
        const l = new THREE.LineSegments(geo, mat);
        l.raycast = () => {};
        l.userData.noWalk = true;
        return l;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [id, version, color]);
    useEffect(
        () => () => {
            line.geometry.dispose();
            (line.material as THREE.Material).dispose();
        },
        [line],
    );
    return <primitive object={line} />;
}

/** Editor: where the robot is right now according to the calibration (a ring with a direction tick). */
export function RobotMarker({ target }: { target: Vec2 }) {
    return (
        <group position={[target[0], 0.02, target[1]]} raycast={() => null}>
            <mesh rotation={[-Math.PI / 2, 0, 0]} raycast={() => null} userData={{ noWalk: true }}>
                <ringGeometry args={[0.15, 0.2, 32]} />
                <meshBasicMaterial color="#3d8bfd" transparent opacity={0.85} depthWrite={false} />
            </mesh>
            <mesh rotation={[-Math.PI / 2, 0, 0]} raycast={() => null} userData={{ noWalk: true }}>
                <circleGeometry args={[0.05, 16]} />
                <meshBasicMaterial color="#3d8bfd" transparent opacity={0.85} depthWrite={false} />
            </mesh>
        </group>
    );
}
