import { describe, expect, it } from 'vitest';
import { roleRank } from './Datapoints';

describe('datapoint picker', () => {
    it('sorts fitting roles first without hiding any', () => {
        expect(roleRank('value.temperature', 'value.temperature')).toBe(0);
        expect(roleRank('sensor.motion', 'sensor.motion')).toBe(0);
        // same kind of value, different family (state.motion, value.co2 vs. value.co2.ppm)
        expect(roleRank('state.motion', 'sensor.motion')).toBe(1);
        expect(roleRank('value.co2.ppm', 'value.co2')).toBe(0);
        expect(roleRank('value', 'value.co2')).toBe(2);
        expect(roleRank('switch.light', 'value.co2')).toBe(3);
        expect(roleRank(undefined, 'value.co2')).toBe(3);
        expect(roleRank('switch', undefined)).toBe(0);
    });
});
