/**
 * Walking through the house (Rundgang): a person 1.75 m tall who stays on the
 * floor, climbs steps (stairs, terraces, door sills) up to STEP high, slides
 * along walls and falls down where there is nothing under the feet.
 *
 * The world is only asked two questions, so this works on the real scene
 * (raycasts) and on simple test worlds alike.
 */

export interface WalkWorld {
    /** Height of the highest surface below `top` at (x, z), or null if there is none. */
    groundBelow(x: number, top: number, z: number): number | null;
    /** Distance to the first obstacle from (x, y, z) in the horizontal direction (dx, dz), up to `far`; null if free. */
    obstacle(x: number, y: number, z: number, dx: number, dz: number, far: number): number | null;
}

export interface Walker {
    x: number;
    /** Height of the feet. */
    y: number;
    z: number;
    /** Vertical speed (m/s), while falling or jumping. */
    vy: number;
    grounded: boolean;
}

/** Highest step that is simply walked up (stairs, sills, a garden terrace). */
export const STEP = 0.45;
/** How far from walls the body stays (m). */
export const RADIUS = 0.28;
export const EYE = 1.65;
export const WALK_SPEED = 1.5;
export const RUN_SPEED = 3.5;
const GRAVITY = 9.81;
/** Heights above the feet where walls are felt: above a step, at the hips and at the head. */
const BODY = [STEP + 0.05, 1.0, 1.6];

/**
 * Advances the walker by one frame. `move` is the wanted horizontal movement
 * in metres for this frame (world x, z).
 */
export function walkStep(w: Walker, move: [number, number], dt: number, world: WalkWorld, jump = false): Walker {
    let { x, y, z, vy, grounded } = w;

    // horizontal: each axis on its own, so the walker slides along walls it meets at an angle
    const tryAxis = (dx: number, dz: number) => {
        const len = Math.hypot(dx, dz);
        if (len < 1e-6) return;
        const ux = dx / len;
        const uz = dz / len;
        let allowed = len;
        for (const h of BODY) {
            const d = world.obstacle(x, y + h, z, ux, uz, len + RADIUS);
            if (d !== null) allowed = Math.min(allowed, Math.max(0, d - RADIUS));
        }
        x += ux * allowed;
        z += uz * allowed;
    };
    tryAxis(move[0], 0);
    tryAxis(0, move[1]);

    // keep the body off walls it already touches (e.g. after turning at a corner)
    for (const h of BODY.slice(1)) {
        for (let k = 0; k < 8; k++) {
            const a = (k / 8) * Math.PI * 2;
            const ux = Math.cos(a);
            const uz = Math.sin(a);
            const d = world.obstacle(x, y + h, z, ux, uz, RADIUS);
            if (d !== null && d < RADIUS) {
                x -= ux * (RADIUS - d);
                z -= uz * (RADIUS - d);
            }
        }
    }

    // vertical: stand on the highest surface within a step, fall otherwise
    const ground = world.groundBelow(x, y + STEP, z);
    if (jump && grounded) {
        vy = 3.6;
        grounded = false;
    }
    if (grounded && ground !== null && y - ground <= STEP) {
        // walking up or down a step (stairs): follow the floor directly
        y = ground;
        vy = 0;
    } else if (ground === null && grounded) {
        // nothing under the feet at all (outside the world): stay where we are
        vy = 0;
    } else {
        vy -= GRAVITY * dt;
        y += vy * dt;
        if (ground !== null && y <= ground) {
            y = ground;
            vy = 0;
            grounded = true;
        } else if (ground === null && y < w.y - 20) {
            // fell out of the world: back to where we were
            y = w.y;
            vy = 0;
            grounded = true;
        } else grounded = false;
    }
    return { x, y, z, vy, grounded };
}
