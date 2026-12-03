/**
 * A simulated Dreame robot vacuum for the demo: datapoints shaped like the
 * Dreame adapter's (map.robot, the room list of the current map, status) and
 * a cleaning run through the ground floor, reported every two seconds.
 *
 * Its map is turned and mirrored against the floor plan and has its own
 * origin, like a real robot's, so the calibration has something to do.
 */
import type { Vec2 } from '../model/types';

export const DEMO_ROBOT = 'dreame.0.000000001';
export const DEMO_ROBOT_POSITION = `${DEMO_ROBOT}.map.robot`;
export const DEMO_ROBOT_STATUS = `${DEMO_ROBOT}.state.status`;

/** Plan (m) → robot map (mm). */
export const demoRobotMap = ([px, py]: Vec2): Vec2 => [Math.round((4 - py) * 1000 + 37), Math.round((6 - px) * 1000 - 21)];

/** Where the station stands on the plan (EG hall, at the wall by the front door). */
export const DEMO_DOCK: Vec2 = [1.0, 8.55];

/** Ground floor rooms as the robot knows them: own name, or only a room type. */
const AREAS: { name?: string; type: number; box: [number, number, number, number] }[] = [
    { name: 'Wohnzimmer', type: 1, box: [0, 0, 6, 5] },
    { type: 4, box: [6, 0, 11, 4] },
    { name: 'WC', type: 6, box: [6, 4, 8.5, 9] },
    { type: 8, box: [0, 5, 6, 9] },
    { type: 9, box: [8.5, 4, 11, 9] },
];

/** The cleaning run (plan, m): hall, through the door into the living room, back to the station. */
const ROUTE: Vec2[] = [
    DEMO_DOCK, [1, 7.4], [5.5, 7.4], [5.5, 6.2], [0.5, 6.2], [3, 5.6], [3, 4.6], [0.4, 4.6], [0.4, 0.45], [1.3, 0.45], [1.3, 1.5], [4.6, 1.5],
    [4.6, 0.45], [5.5, 0.45], [5.2, 2.9], [4.6, 2.9], [4.6, 4.6], [3, 4.6], [3, 5.4], [3, 7.4], [1, 7.4], DEMO_DOCK,
];
const SPEED = 0.3; // m/s
const REPORT = 2000; // ms
const DOCKED = 30_000; // ms at the station between runs

const fmt = (p: Vec2) => JSON.stringify(demoRobotMap(p));

/** The robot's datapoints with their start values (docked). */
export function demoRobotStates(): { id: string; name: string; role: string; type: 'string' | 'number'; val: string | number }[] {
    const prefix = `${DEMO_ROBOT}.map.maps.current.info.areaInfo`;
    const out: ReturnType<typeof demoRobotStates> = [
        { id: DEMO_ROBOT_POSITION, name: 'Roboter-Position', role: 'json', type: 'string', val: fmt(DEMO_DOCK) },
        { id: DEMO_ROBOT_STATUS, name: 'Status', role: 'text', type: 'string', val: 'Lädt an der Station' },
    ];
    AREAS.forEach((a, i) => {
        const [x1, y1, x2, y2] = a.box;
        const p = demoRobotMap([x1, y1]);
        const q = demoRobotMap([x2, y2]);
        const c = demoRobotMap([(x1 + x2) / 2, (y1 + y2) / 2]);
        const n = i + 1;
        const add = (f: string, val: string | number) => out.push({ id: `${prefix}.${n}.${f}`, name: f, role: 'state', type: typeof val === 'number' ? 'number' : 'string', val });
        add('areaName', a.name ?? '');
        add('areaType.type', a.type);
        add('centerX', c[0]);
        add('centerY', c[1]);
        add('minX', Math.min(p[0], q[0]));
        add('maxX', Math.max(p[0], q[0]));
        add('minY', Math.min(p[1], q[1]));
        add('maxY', Math.max(p[1], q[1]));
    });
    return out;
}

/** Position along the route after `t` ms of driving, or null when the run is over. */
function along(t: number): Vec2 | null {
    let left = (t / 1000) * SPEED;
    for (let i = 1; i < ROUTE.length; i++) {
        const a = ROUTE[i - 1];
        const b = ROUTE[i];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (left <= len) {
            const f = len ? left / len : 0;
            // a little wobble, like a real robot's reports
            const j = () => (Math.random() - 0.5) * 0.03;
            return [a[0] + (b[0] - a[0]) * f + j(), a[1] + (b[1] - a[1]) * f + j()];
        }
        left -= len;
    }
    return null;
}

/** Runs the robot: docked, then a cleaning run, again and again. */
export function runDemoRobot(set: (id: string, val: string) => void): void {
    let start = Date.now() + 5000; // the first run starts soon after loading
    setInterval(() => {
        const now = Date.now();
        if (now < start) return;
        const p = along(now - start);
        if (p) {
            set(DEMO_ROBOT_STATUS, 'Saugt');
            set(DEMO_ROBOT_POSITION, fmt(p));
        } else {
            set(DEMO_ROBOT_POSITION, fmt(DEMO_DOCK));
            set(DEMO_ROBOT_STATUS, 'Lädt an der Station');
            start = now + DOCKED;
        }
    }, REPORT);
}
