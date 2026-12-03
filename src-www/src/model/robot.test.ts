import { describe, expect, it } from 'vitest';
import { dreameDevice, dreameRooms, fitRobotTransform, matchRooms, parseRobotPosition, roomNameScore } from './robot';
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
