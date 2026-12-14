import { describe, expect, it } from 'vitest';
import { autarky, energyStateIds, energyValues, formatPower, pvSplit, withPoints } from './energy';
import { pvLayout } from '../geometry/roofFeatures';

describe('energy', () => {
    it('applies signs and units, and fills in the house consumption', () => {
        const raw: Record<string, unknown> = { pv: '4,2', bat: 1.5, grid: 0.3 };
        const v = energyValues({ pvPower: 'pv', batteryPower: 'bat', gridPower: 'grid', inKw: true, invertGrid: true }, id => (id ? raw[id] : undefined));
        expect(v.pv).toBeCloseTo(4200);
        expect(v.grid).toBeCloseTo(-300); // feeding in
        expect(v.house).toBeCloseTo(4200 - 300 - 1500);
    });
    it('sums any number of datapoints per kind', () => {
        const raw: Record<string, unknown> = { s: 3000, n: 1200, g1: 500, g2: -200, b1: 400, b2: -100, s1: 80, s2: 40, wb: 3700 };
        const c = {
            points: [
                { id: 'a', kind: 'pv' as const, name: 'Süd', stateId: 's' },
                { id: 'b', kind: 'pv' as const, name: 'Nord', stateId: 'n' },
                { id: 'c', kind: 'grid' as const, stateId: 'g1' },
                { id: 'd', kind: 'grid' as const, stateId: 'g2' },
                { id: 'e', kind: 'battery' as const, stateId: 'b1', socId: 's1' },
                { id: 'f', kind: 'battery' as const, stateId: 'b2', socId: 's2', invert: true },
                { id: 'g', kind: 'consumer' as const, name: 'Wallbox', stateId: 'wb' },
            ],
        };
        const v = energyValues(c, id => (id ? raw[id] : undefined));
        expect(v.pv).toBe(4200);
        expect(v.grid).toBe(300);
        expect(v.battery).toBe(500); // second battery inverted
        expect(v.soc).toBe(60);
        expect(v.house).toBe(4200 + 300 - 500);
        expect(v.parts?.map(p => [p.id, p.power])).toEqual([['a', 3000], ['b', 1200], ['c', 500], ['d', -200], ['e', 400], ['f', 100], ['g', 3700]]);
        expect(energyStateIds(c)).toEqual(expect.arrayContaining(['s', 'n', 'g1', 'g2', 'b1', 'b2', 's1', 's2', 'wb']));
    });
    it('passes the flow threshold on', () => {
        expect(energyValues({ pvPower: 'pv', flowMin: 50 }, () => 100).flowMin).toBe(50);
        expect(energyValues({ pvPower: 'pv' }, () => 100).flowMin).toBeUndefined();
    });
    it('leaves a sum open while one of its datapoints is unknown', () => {
        const c = { points: [{ id: 'a', kind: 'pv' as const, stateId: 's' }, { id: 'b', kind: 'pv' as const, stateId: 'n' }] };
        expect(energyValues(c, id => (id === 's' ? 1000 : undefined)).pv).toBeUndefined();
    });
    it('turns the old single fields into points and drops them', () => {
        const c = withPoints({ pvPower: 'pv', gridPower: 'grid', invertGrid: true, inKw: true });
        expect(c.points?.map(p => [p.kind, p.stateId, !!p.invert])).toEqual([['pv', 'pv', false], ['grid', 'grid', true]]);
        expect(c.pvPower).toBeUndefined();
        expect(c.inKw).toBe(true);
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
