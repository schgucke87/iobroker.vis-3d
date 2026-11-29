import { describe, expect, it } from 'vitest';
import { energyValues, formatPower } from './energy';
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
