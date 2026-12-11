import { describe, expect, it } from 'vitest';
import { zoneTask, dreameControl, dreameDevice, dreameZoneCommand, modeHides, settingLabel, zoneBox, dreameRooms, dreameRoomSwitches, dreameRoomTypes, fitRobotTransform, matchRooms, parseRobotPosition, robotStatusText, roomNameScore, robotErrorId, robotTaskId, robotFaultText, robotTaskPaused, robotStatusLine } from './robot';
import { DEMO_ROBOT, demoRobotMap, demoRobotStates } from '../iobroker/demoRobot';
import type { Vec2 } from './types';

const close = (a: Vec2 | null, b: Vec2, eps = 0.01) => {
    expect(a).not.toBeNull();
    expect(Math.abs(a![0] - b[0])).toBeLessThan(eps);
    expect(Math.abs(a![1] - b[1])).toBeLessThan(eps);
};

describe('parseRobotPosition', () => {
    it('reads the usual formats', () => {
        expect(parseRobotPosition('[-16,-84]')).toEqual([-16, -84]);
        expect(parseRobotPosition('[1200, 300, 90]')).toEqual([1200, 300]);
        expect(parseRobotPosition('{"x":5,"y":-7}')).toEqual([5, -7]);
        expect(parseRobotPosition('{"position":{"x":"1,5","y":"2"}}')).toEqual([1.5, 2]);
        expect(parseRobotPosition('"[3,4]"')).toEqual([3, 4]);
        expect(parseRobotPosition('10;20')).toEqual([10, 20]);
        expect(parseRobotPosition(12, 34)).toEqual([12, 34]);
    });
    it('rejects what is no position', () => {
        expect(parseRobotPosition(undefined)).toBeNull();
        expect(parseRobotPosition('kaputt')).toBeNull();
        expect(parseRobotPosition('[1]')).toBeNull();
        expect(parseRobotPosition(5)).toBeNull();
    });
});

describe('fitRobotTransform', () => {
    const plans: Vec2[] = [[3, 2.5], [8.5, 2], [3, 7], [9.7, 6.5]];
    const refs = (n: number) => plans.slice(0, n).map((plan, i) => ({ robot: demoRobotMap(plan), plan, label: `r${i}` }));

    it('needs two pairs', () => {
        expect(fitRobotTransform(refs(1))).toBeNull();
    });
    it('recovers the turned and mirrored demo map from two pairs', () => {
        const t = fitRobotTransform(refs(2))!;
        expect(t.mirrored).toBe(true);
        close(t.apply(demoRobotMap([1, 8.55])), [1, 8.55]);
        expect(t.scale).toBeCloseTo(1, 3);
    });
    it('finds the mirroring itself with three pairs', () => {
        const t = fitRobotTransform(refs(3))!;
        expect(t.mirrored).toBe(true);
        expect(t.residual).toBeLessThan(0.01);
        close(t.apply(demoRobotMap([5.5, 0.45])), [5.5, 0.45]);
    });
    it('fits a map that is not mirrored', () => {
        const map = ([x, y]: Vec2): Vec2 => [(x * 0.8 - y * 0.6) * 1000 + 500, (x * 0.6 + y * 0.8) * 1000 - 200];
        const t = fitRobotTransform(plans.map((plan, i) => ({ robot: map(plan), plan, label: `r${i}` })))!;
        expect(t.mirrored).toBe(false);
        close(t.apply(map([4, 4])), [4, 4]);
    });
    it('turns plan points back into robot coordinates', () => {
        const t = fitRobotTransform(refs(3), 'mm', undefined, { dx: 0.3, dy: -0.1, rot: 7 })!;
        for (const p of [[1, 1], [9, 7.5], [4.2, 0.3]] as Vec2[]) close(t.apply(t.invert(p)), p, 1e-6);
        const plain = fitRobotTransform(refs(3))!;
        close(plain.invert([5.5, 0.45]), demoRobotMap([5.5, 0.45]), 0.5);
    });
    it('leaves out a pair that does not fit (Mrs. Schrubbes: the robot\'s dining room reaches outside)', () => {
        const eg = [
            { robot: [575, 2975], plan: [6.275, 9.1], label: 'Raum: Küche' },
            { robot: [8350, 4750], plan: [5.75, 13.375], label: 'Raum: Esszimmer' },
            { robot: [25, 1725], plan: [5.175, 8.4877], label: 'Raum: Flur' },
            { robot: [5350, -1275], plan: [1.862, 13.888], label: 'Raum: Wohnzimmer' },
            { robot: [-2500, -1925], plan: [1.275, 5.95], label: 'Raum: WC' },
            { robot: [825, -1975], plan: [1.275, 9.35], label: 'Raum: Heizraum' },
        ] as { robot: Vec2; plan: Vec2; label: string }[];
        const t = fitRobotTransform(eg)!;
        expect(t.ignored).toEqual(['Raum: Esszimmer']);
        expect(t.scale).toBeGreaterThan(0.97);
        expect(t.scale).toBeLessThan(1.06);
        expect(t.residual).toBeLessThan(0.15);
        // pairs that fit are all kept
        expect(fitRobotTransform(refs(4))!.ignored).toEqual([]);
    });
    it('applies the fine adjustment', () => {
        const t = fitRobotTransform(refs(3), 'mm', undefined, { dx: 0.1, dy: -0.2, rot: 0 })!;
        close(t.apply(demoRobotMap([2, 2])), [2.1, 1.8]);
    });
});

describe('Dreame rooms', () => {
    it('finds the device of a datapoint', () => {
        expect(dreameDevice('dreame.0.787645625.map.robot')).toBe('dreame.0.787645625');
        expect(dreameDevice('roborock.0.x.y')).toBeNull();
    });
    it('reads the room list, names from types where none is given', () => {
        const values = Object.fromEntries(demoRobotStates().map(s => [s.id, s.val]));
        const rooms = dreameRooms(DEMO_ROBOT, values);
        expect(rooms.map(r => r.name)).toEqual(['Wohnzimmer', 'Küche', 'WC', 'Flur', 'Hauswirtschaftsraum']);
        expect(rooms[1].byType).toBe(true);
        expect(rooms[0].center).toEqual(demoRobotMap([3, 2.5]));
    });
    it('pairs rooms by name', () => {
        expect(roomNameScore('WC', 'Gäste-WC')).toBe(2);
        expect(roomNameScore('Hauswirtschaftsraum', 'Hauswirtschaft')).toBe(2);
        expect(roomNameScore('Waschraum', 'Hauswirtschaft')).toBe(1);
        const robot = [
            { id: '1', name: 'Wohnzimmer' },
            { id: '2', name: 'Küche' },
            { id: '3', name: 'WC' },
            { id: '4', name: 'Flur' },
            { id: '5', name: 'Hauswirtschaftsraum' },
        ];
        const plan = ['Flur', 'Wohnzimmer', 'Küche', 'Gäste-WC', 'Hauswirtschaft'];
        expect(matchRooms(robot, plan)).toEqual({ '1': 1, '2': 2, '3': 3, '4': 0, '5': 4 });
    });
});

describe('Dreame control', () => {
    const d = 'dreame.0.996256870';
    const ids = [
        `${d}.remote.startCleaning`, `${d}.remote.start-clean`, `${d}.remote.pause`, `${d}.remote.stop`, `${d}.remote.return-to-dock`, `${d}.remote.locate`,
        `${d}.remote.go-to-point.x`, `${d}.remote.go-to-point.y`, `${d}.remote.go-to-point.start`, `${d}.remote.custom-room-cleaning.start`,
        `${d}.remote.cleaning-mode`, `${d}.remote.suction-level`, `${d}.remote.water-volume`, `${d}.remote.start-custom-clean`,
        `${d}.status.status`, `${d}.status.state`, `${d}.status.battery-level`,
        ...['corridor', 'dining-hall', 'kitchen', 'living-room', 'room-5', 'room-7'].map(k => `${d}.remote.custom-room-cleaning.map-11.${k}`),
    ];
    it('finds the datapoints of the menu', () => {
        const c = dreameControl(d, ids);
        expect(c.commands).toEqual({
            start: `${d}.remote.startCleaning`,
            pause: `${d}.remote.pause`,
            stop: `${d}.remote.stop`,
            dock: `${d}.remote.return-to-dock`,
            locate: `${d}.remote.locate`,
        });
        expect(c.statusId).toBe(`${d}.status.status`);
        expect(c.gotoStartId).toBe(`${d}.remote.go-to-point.start`);
        expect(c.roomStartId).toBe(`${d}.remote.custom-room-cleaning.start`);
        expect(c.modeId).toBe(`${d}.remote.cleaning-mode`);
        expect(c.suctionId).toBe(`${d}.remote.suction-level`);
        expect(c.waterId).toBe(`${d}.remote.water-volume`);
        expect(c.zoneId).toBe(`${d}.remote.start-custom-clean`);
    });
    it('pairs the room switches with the rooms of the map (like Mrs. Schrubbes)', () => {
        const prefix = `${d}.map.maps.current.info.areaInfo`;
        const values: Record<string, string | number> = {};
        const area = (n: number, type: number, name = '') => {
            Object.assign(values, { [`${prefix}.${n}.areaName`]: name, [`${prefix}.${n}.areaType.type`]: type, [`${prefix}.${n}.centerX`]: n * 100, [`${prefix}.${n}.centerY`]: 0 });
        };
        area(1, 4);
        area(2, 5);
        area(3, 8);
        area(4, 1);
        area(5, 0, 'WC');
        area(7, 0, 'Heizraum');
        const rooms = dreameRooms(d, values);
        const sw = dreameRoomSwitches(d, ids, rooms, dreameRoomTypes(d, values));
        const by = Object.fromEntries(sw.map(s => [s.id.slice(s.id.lastIndexOf('.') + 1), s.room?.name]));
        expect(by).toEqual({ corridor: 'Flur', 'dining-hall': 'Esszimmer', kitchen: 'Küche', 'living-room': 'Wohnzimmer', 'room-5': 'WC', 'room-7': 'Heizraum' });
    });
    it('names the status', () => {
        expect(robotStatusText(6, null, true)).toBe('Lädt');
        expect(robotStatusText(2, { 2: 'Cleaning' }, true)).toBe('Cleaning');
        expect(robotStatusText(99, null, true)).toBe('99');
        expect(robotStatusText('Saugt')).toBe('Saugt');
        expect(robotStatusText(undefined)).toBeNull();
    });
});

describe('cleaning settings', () => {
    it('names the Dreame values in German', () => {
        expect(settingLabel('Sweeping')).toBe('Saugen');
        expect(settingLabel('Mopping')).toBe('Wischen');
        expect(settingLabel('Sweep+Mop')).toBe('Saugen + Wischen');
        expect(settingLabel('Turbo')).toBe('Turbo');
        expect(settingLabel('Medium')).toBe('Mittel');
        expect(settingLabel('Eigener Modus')).toBe('Eigener Modus');
    });
    it('leaves out water when only vacuuming and suction when only mopping', () => {
        expect(modeHides('Saugen')).toBe('water');
        expect(modeHides('Wischen')).toBe('suction');
        expect(modeHides('Saugen + Wischen')).toBeNull();
    });
});

describe('zones', () => {
    // the demo robot's map is turned by 90° and mirrored against the plan
    const refs = ([[3, 2.5], [8.5, 2], [3, 7]] as Vec2[]).map((plan, i) => ({ robot: demoRobotMap(plan), plan, label: `R${i}` }));
    const t = fitRobotTransform(refs, 'mm')!;
    it('turns two plan corners into a box of the robot map', () => {
        const { box, outline } = zoneBox(t, [[1, 1], [3, 2]]);
        const a = demoRobotMap([1, 1]);
        const b = demoRobotMap([3, 2]);
        expect(box[0]).toBeCloseTo(Math.min(a[0], b[0]), -1);
        expect(box[2]).toBeCloseTo(Math.max(a[0], b[0]), -1);
        expect(box[1]).toBeCloseTo(Math.min(a[1], b[1]), -1);
        expect(box[3]).toBeCloseTo(Math.max(a[1], b[1]), -1);
        expect(box[0]).toBeLessThan(box[2]);
        expect(box[1]).toBeLessThan(box[3]);
        // the map is turned by a right angle: the outline is the same rectangle on the plan
        const xs = outline.map(p => p[0]);
        const ys = outline.map(p => p[1]);
        expect(Math.min(...xs)).toBeCloseTo(1, 2);
        expect(Math.max(...xs)).toBeCloseTo(3, 2);
        expect(Math.min(...ys)).toBeCloseTo(1, 2);
        expect(Math.max(...ys)).toBeCloseTo(2, 2);
    });
    it('builds the Dreame zone command', () => {
        const cmd = JSON.parse(dreameZoneCommand([[-1000, 200, 500, 1800]], { suction: 2, water: 3 }));
        expect(cmd[0]).toEqual({ piid: 1, value: 19 });
        expect(JSON.parse(cmd[1].value)).toEqual({ areas: [[-1000, 200, 500, 1800, 1, 2, 3]] });
        const def = JSON.parse(JSON.parse(dreameZoneCommand([[0, 0, 1, 1]]))[1].value);
        expect(def.areas[0].slice(4)).toEqual([1, 1, 2]);
    });
});

describe('zoneTask', () => {
    const t0 = 1_000_000;
    it('waits for the robot to start, runs, and ends when it is back', () => {
        expect(zoneTask(6, { since: t0, running: false }, t0 + 5000)).toBe('waiting');
        expect(zoneTask(19, { since: t0, running: false }, t0 + 5000)).toBe('running');
        expect(zoneTask(1, { since: t0, running: true }, t0 + 60_000)).toBe('running');
        expect(zoneTask(3, { since: t0, running: true }, t0 + 60_000)).toBe('running');
        expect(zoneTask(6, { since: t0, running: true }, t0 + 60_000)).toBe('done');
        expect(zoneTask('0', { since: t0, running: true }, t0 + 60_000)).toBe('done');
    });
    it('gives up when the robot never starts', () => {
        expect(zoneTask(6, { since: t0, running: false }, t0 + 121_000)).toBe('done');
    });
});

describe('robot errors and interrupted tasks', () => {
    it('derives the Dreame error and task datapoints from the status datapoint', () => {
        expect(robotErrorId({ statusId: 'dreame.0.123.status.status' })).toBe('dreame.0.123.status.error');
        expect(robotTaskId({ statusId: 'dreame.0.123.status.status' })).toBe('dreame.0.123.status.task-status');
        expect(robotErrorId({ statusId: 'x.0.status', errorId: 'x.0.err' })).toBe('x.0.err');
        expect(robotErrorId({ statusId: 'x.0.status' })).toBeUndefined();
    });
    it('names errors by the value list, the Dreame list or the text', () => {
        expect(robotFaultText(107, null, true, 17)).toBe('Frischwassertank leer');
        expect(robotFaultText(107, { 107: 'Fresh water tank empty' }, true)).toBe('Fresh water tank empty');
        expect(robotFaultText(0, null, true)).toBeNull();
        expect(robotFaultText('Kein Fehler', null, false)).toBeNull();
        expect(robotFaultText(0, { 0: 'No error' }, true)).toBeNull();
        expect(robotFaultText('Bürste blockiert', null, false)).toBe('Bürste blockiert');
        // cleaning again: the error left in the datapoint is over
        expect(robotFaultText(107, null, true, 18)).toBeNull();
    });
    it('shows an unfinished task instead of standby, an error before all', () => {
        expect(robotTaskPaused(8)).toBe(true);
        expect(robotTaskPaused(0)).toBe(false);
        expect(robotTaskPaused(3, { 3: 'Segment cleaning' })).toBe(false);
        expect(robotStatusLine({ status: 'Standby', statusValue: 17, fault: null, paused: true, dreame: true })).toBe('Reinigung unterbrochen');
        expect(robotStatusLine({ status: 'Pausiert', statusValue: 1, fault: null, paused: true, dreame: true })).toBe('Pausiert');
        expect(robotStatusLine({ status: 'Standby', statusValue: 17, fault: 'Frischwassertank leer', paused: true, dreame: true })).toBe('⚠ Frischwassertank leer');
    });
});
