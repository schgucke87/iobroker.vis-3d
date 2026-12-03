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

/** Plan (m) → robot map (mm). */
export const demoRobotMap = ([px, py]: Vec2): Vec2 => [Math.round((4 - py) * 1000 + 37), Math.round((6 - px) * 1000 - 21)];

/** Where the station stands on the plan (EG hall, at the wall by the front door). */
export const DEMO_DOCK: Vec2 = [1.0, 8.55];

/** Ground floor rooms as the robot knows them: own name, or only a room type; `sw` is the adapter's room switch name. */
const AREAS: { name?: string; type: number; box: [number, number, number, number]; sw: string; doors: Vec2[] }[] = [
    { name: 'Wohnzimmer', type: 1, box: [0, 0, 6, 5], sw: 'room-1', doors: [[3, 5]] },
    { type: 4, box: [6, 0, 11, 4], sw: 'kitchen', doors: [[3, 5], [6, 2.5]] },
    { name: 'WC', type: 6, box: [6, 4, 8.5, 9], sw: 'room-3', doors: [[6, 7]] },
    { type: 8, box: [0, 5, 6, 9], sw: 'corridor', doors: [] },
    { type: 9, box: [8.5, 4, 11, 9], sw: 'utility-room', doors: [[3, 5], [6, 2.5], [9.7, 4]] },
];

/** The cleaning run (plan, m): hall, through the door into the living room, back to the station. */
const ROUTE: Vec2[] = [
    [1, 7.4], [5.5, 7.4], [5.5, 6.2], [0.5, 6.2], [3, 5.6], [3, 4.6], [0.4, 4.6], [0.4, 0.45], [1.3, 0.45], [1.3, 1.5], [4.6, 1.5],
    [4.6, 0.45], [5.5, 0.45], [5.2, 2.9], [4.6, 2.9], [4.6, 4.6], [3, 4.6], [3, 5.4], [3, 7.4], [1, 7.4], DEMO_DOCK,
];
const SPEED = 0.3; // m/s
const REPORT = 2000; // ms
const DOCKED = 45_000; // ms at the station between automatic runs

const R = `${DEMO_ROBOT}.remote`;
const ROOMS = `${R}.custom-room-cleaning`;
export const DEMO_ROBOT_IDS = {
    status: `${DEMO_ROBOT}.status.status`,
    battery: `${DEMO_ROBOT}.status.battery-level`,
    start: `${R}.startCleaning`,
    pause: `${R}.pause`,
    stop: `${R}.stop`,
    dock: `${R}.return-to-dock`,
    locate: `${R}.locate`,
    gotoX: `${R}.go-to-point.x`,
    gotoY: `${R}.go-to-point.y`,
    gotoStart: `${R}.go-to-point.start`,
    roomStart: `${ROOMS}.start`,
};
const roomSwitch = (a: (typeof AREAS)[number]) => `${ROOMS}.map-3.${a.sw}`;

const fmt = (p: Vec2) => JSON.stringify(demoRobotMap(p));
/** Robot map (mm) → plan (m), the inverse of demoRobotMap. */
const toPlan = ([rx, ry]: Vec2): Vec2 => [6 - (ry + 21) / 1000, 4 - (rx - 37) / 1000];

type DemoState = { id: string; name: string; role: string; type: 'string' | 'number' | 'boolean'; val: string | number | boolean | null; write?: boolean };

/** The robot's datapoints with their start values (docked). */
export function demoRobotStates(): DemoState[] {
    const prefix = `${DEMO_ROBOT}.map.maps.current.info.areaInfo`;
    const I = DEMO_ROBOT_IDS;
    const out: DemoState[] = [
        { id: DEMO_ROBOT_POSITION, name: 'Roboter-Position', role: 'json', type: 'string', val: fmt(DEMO_DOCK) },
        { id: I.status, name: 'Status', role: 'value', type: 'number', val: 6 },
        { id: I.battery, name: 'Akku', role: 'value.battery', type: 'number', val: 100 },
        ...(['start', 'pause', 'stop', 'dock', 'locate', 'gotoStart', 'roomStart'] as const).map(k => ({ id: I[k], name: k, role: 'button', type: 'boolean' as const, val: null, write: true })),
        { id: I.gotoX, name: 'Ziel x', role: 'value', type: 'number', val: null, write: true },
        { id: I.gotoY, name: 'Ziel y', role: 'value', type: 'number', val: null, write: true },
        ...AREAS.map(a => ({ id: roomSwitch(a), name: a.sw, role: 'switch', type: 'boolean' as const, val: false, write: true })),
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

const areaAt = ([x, y]: Vec2) => AREAS.find(a => x >= a.box[0] && x <= a.box[2] && y >= a.box[1] && y <= a.box[3]) ?? AREAS[3];

/** A way from one point to another through the doors (via the hall). */
function way(from: Vec2, to: Vec2): Vec2[] {
    const a = areaAt(from);
    const b = areaAt(to);
    if (a === b) return [to];
    return [...[...a.doors].reverse(), ...b.doors, to];
}

/** Lanes across a room, 0.6 m apart. */
function lanes(a: (typeof AREAS)[number]): Vec2[] {
    const [x1, y1, x2, y2] = a.box.map((v, i) => v + (i < 2 ? 0.45 : -0.45));
    const out: Vec2[] = [];
    let left = true;
    for (let y = y1; y <= y2 + 1e-6; y += 0.6) {
        out.push(left ? [x1, y] : [x2, y], left ? [x2, y] : [x1, y]);
        left = !left;
    }
    return out;
}

/**
 * The simulated robot: drives along a path, reports every two seconds and
 * answers the commands of the menu (start, pause, stop, station, drive to a
 * point, clean rooms).
 */
export class DemoRobot {
    private pos: Vec2 = DEMO_DOCK;
    private path: Vec2[] = [];
    private status = 6;
    private battery = 100;
    private paused = false;
    /** What happens when the path is driven: charge at the station, or wait (and return after a while). */
    private then: 'charge' | 'return' | 'idle' = 'charge';
    private since = Date.now() - DOCKED + 5000; // the first run starts soon after loading

    constructor(
        private get: (id: string) => unknown,
        private set: (id: string, val: string | number | boolean) => void,
    ) {
        setInterval(() => this.tick(), REPORT);
    }

    private go(path: Vec2[], status: number, then: DemoRobot['then']) {
        this.path = path;
        this.status = status;
        this.then = then;
        this.paused = false;
        this.since = Date.now();
        this.report();
    }

    private home() {
        this.go([...way(this.pos, DEMO_DOCK)], 3, 'charge');
    }

    /** Called for every write to a datapoint. */
    command(id: string, val: unknown) {
        const I = DEMO_ROBOT_IDS;
        if (val !== true && val !== 'true' && val !== 1) return;
        switch (id) {
            case I.start:
                if (this.paused) {
                    this.paused = false;
                    this.status = 2;
                    this.report();
                } else this.go([...way(this.pos, ROUTE[0]), ...ROUTE], 2, 'charge');
                break;
            case I.pause:
                if (!this.path.length) return;
                this.paused = true;
                this.status = 1;
                this.report();
                break;
            case I.stop:
                this.go([], 0, 'idle');
                break;
            case I.dock:
                this.home();
                break;
            case I.gotoStart: {
                const x = Number(this.get(I.gotoX));
                const y = Number(this.get(I.gotoY));
                if (Number.isFinite(x) && Number.isFinite(y)) this.go(way(this.pos, toPlan([x, y])), 23, 'idle');
                break;
            }
            case I.roomStart: {
                const chosen = AREAS.filter(a => this.get(roomSwitch(a)) === true || this.get(roomSwitch(a)) === 'true');
                if (!chosen.length) return;
                let at = this.pos;
                const path: Vec2[] = [];
                for (const a of chosen) {
                    const l = lanes(a);
                    path.push(...way(at, l[0]), ...l);
                    at = l[l.length - 1];
                }
                path.push(...way(at, DEMO_DOCK));
                this.go(path, 18, 'charge');
                break;
            }
        }
    }

    private tick() {
        const now = Date.now();
        if (this.path.length && !this.paused) {
            let left = (SPEED * REPORT) / 1000;
            while (left > 0 && this.path.length) {
                const [tx, ty] = this.path[0];
                const d = Math.hypot(tx - this.pos[0], ty - this.pos[1]);
                if (d <= left) {
                    this.pos = this.path.shift()!;
                    left -= d;
                } else {
                    this.pos = [this.pos[0] + ((tx - this.pos[0]) / d) * left, this.pos[1] + ((ty - this.pos[1]) / d) * left];
                    left = 0;
                }
            }
            this.battery = Math.max(5, this.battery - 0.15);
            if (!this.path.length) {
                if (this.then === 'charge') this.status = 6;
                else this.status = 0;
                this.since = now;
            }
            this.report();
            return;
        }
        if (this.status === 6) {
            this.battery = Math.min(100, this.battery + 1);
            this.set(DEMO_ROBOT_IDS.battery, Math.round(this.battery));
            if (now - this.since > DOCKED) this.go([...ROUTE], 2, 'charge');
        } else if (this.status === 0 && now - this.since > 30_000) this.home();
    }

    private report() {
        // a little wobble, like a real robot's reports
        const j = () => (this.path.length && !this.paused ? (Math.random() - 0.5) * 0.03 : 0);
        this.set(DEMO_ROBOT_POSITION, fmt([this.pos[0] + j(), this.pos[1] + j()]));
        this.set(DEMO_ROBOT_IDS.status, this.status);
        this.set(DEMO_ROBOT_IDS.battery, Math.round(this.battery));
    }
}
