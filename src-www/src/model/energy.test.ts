import { describe, expect, it } from 'vitest';
import { autarky, energyValues, formatPower, pvSplit } from './energy';
import { pvLayout } from '../geometry/roofFeatures';

describe('energy', () => {
    it('applies signs and units, and fills in the house consumption', () => {
        const raw: Record<string, unknown> = { pv: '4,2', bat: 1.5, grid: 0.3 };
        const v = energyValues({ pvPower: 'pv', batteryPower: 'bat', gridPower: 'grid', inKw: true, invertGrid: true }, id => (id ? raw[id] : undefined));
        expect(v.pv).toBeCloseTo(4200);
        expect(v.grid).toBeCloseTo(-300); // feeding in
        expect(v.house).toBeCloseTo(4200 - 300 - 1500);
    });
    it('formats powers', () => {
        expect(formatPower(850)).toBe('850 W');
        expect(formatPower(4230)).toBe('4,2 kW');
        expect(formatPower(-1500, true)).toBe('−1,5 kW');
    });
    it('fits modules into a PV field', () => {
        const l = pvLayout({ id: 'a', type: 'pv', x: 0, y: 0, width: 8.16, length: 3.5, panelWp: 430 });
        expect([l.cols, l.rows, l.count]).toEqual([7, 2, 14]);
        expect(l.kwp).toBeCloseTo(6.02);
    });
});

describe('pv widget', () => {
    it('splits the PV power into house, battery and feed-in', () => {
        expect(pvSplit({ pv: 5000, grid: -1000, battery: 1500, house: 2500 })).toEqual({ pv: 5000, house: 2500, battery: 1500, grid: 1000 });
        // battery charged partly from the grid: at most what the PV leaves
        expect(pvSplit({ pv: 1000, grid: 500, battery: 3000 })).toEqual({ pv: 1000, house: 0, battery: 1000, grid: 0 });
        expect(pvSplit({ pv: 800 })).toEqual({ pv: 800, house: 800, battery: 0, grid: 0 });
        expect(pvSplit({ house: 300 })).toBeNull();
    });
    it('computes the autarky from house and grid power', () => {
        expect(autarky({ house: 2000, grid: 500 })).toBe(75);
        expect(autarky({ house: 2000, grid: -800 })).toBe(100);
        expect(autarky({ house: 2000 })).toBeUndefined();
    });
});
