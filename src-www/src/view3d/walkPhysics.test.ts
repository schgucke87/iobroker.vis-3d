import { describe, expect, it } from 'vitest';
import { walkStep, RADIUS, type Walker, type WalkWorld } from './walkPhysics';

/**
 * Test world: floor at 0; a straight stair from x = 2 to x = 4.8 with 16 steps of 0.18 m (2.88 m),
 * an upper floor at 2.88 beyond it; a wall along z = 3 (x 0…10), 3 m high, with a door from x 0.4 to 1.4.
 */
const STEPS = 16;
const RISE = 0.18;
const RUN = 0.175;
function height(x: number): number {
    if (x < 2) return 0;
    if (x >= 2 + STEPS * RUN) return STEPS * RISE;
    return (Math.floor((x - 2) / RUN) + 1) * RISE;
}
const world: WalkWorld = {
    groundBelow(x, top) {
        const h = height(x);
        return h <= top ? h : null;
    },
    obstacle(x, y, z, dx, dz, far) {
        let best: number | null = null;
        // the wall (both faces at z = 3 ± 0.1), except the door
        if (dz !== 0) {
            for (const face of [2.9, 3.1]) {
                const t = (face - z) / dz;
                if (t < 0 || t > far) continue;
                const hx = x + dx * t;
                if (hx < 0 || hx > 10 || y > 3 || (hx > 0.4 && hx < 1.4 && y < 2.1)) continue;
                best = best === null ? t : Math.min(best, t);
            }
        }
        // the risers of the stair: blocking only above the walker's step reach is handled by the heights asked
        if (dx > 0) {
            for (let i = 0; i < STEPS; i++) {
                const rx = 2 + i * RUN;
                const t = (rx - x) / dx;
                if (t <= 1e-9 || t > far) continue;
                if (y < (i + 1) * RISE) best = best === null ? t : Math.min(best, t);
            }
        }
        return best;
    },
};

function walk(w: Walker, dir: [number, number], seconds: number, speed = 1.5): Walker {
    const dt = 1 / 60;
    for (let t = 0; t < seconds; t += dt) w = walkStep(w, [dir[0] * speed * dt, dir[1] * speed * dt], dt, world);
    return w;
}

describe('walking', () => {
    it('climbs the stair up to the upper floor and comes back down', () => {
        let w: Walker = { x: 0, y: 0, z: 1, vy: 0, grounded: true };
        w = walk(w, [1, 0], 5);
        expect(w.x).toBeGreaterThan(6);
        expect(w.y).toBeCloseTo(2.88);
        w = walk(w, [-1, 0], 6);
        expect(w.x).toBeLessThan(1);
        expect(w.y).toBeCloseTo(0);
    });

    it('stops at a wall and slides along it, and passes the door', () => {
        let w: Walker = { x: 1.8, y: 0, z: 1, vy: 0, grounded: true };
        w = walk(w, [0, 1], 3);
        expect(w.z).toBeCloseTo(2.9 - RADIUS, 2);
        // diagonally against the wall: slides along x
        const before = w.x;
        w = walk(w, [Math.SQRT1_2, Math.SQRT1_2], 0.5);
        expect(w.x).toBeGreaterThan(before + 0.3);
        expect(w.y).toBeGreaterThan(0); // and up onto the stair it ran into
        expect(w.z).toBeLessThan(2.9);
        // through the door
        let d: Walker = { x: 0.9, y: 0, z: 1, vy: 0, grounded: true };
        d = walk(d, [0, 1], 3);
        expect(d.z).toBeGreaterThan(4);
    });

    it('falls down where there is no floor within a step, and lands', () => {
        let w: Walker = { x: 1, y: 2, z: 1, vy: 0, grounded: true };
        w = walk(w, [0, 0], 1.5);
        expect(w.y).toBeCloseTo(0);
        expect(w.grounded).toBe(true);
    });
});
