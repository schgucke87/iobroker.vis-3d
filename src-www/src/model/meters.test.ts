import { describe, expect, it } from 'vitest';
import { bucketEnergies, consumptionOf, counterAt, formatEnergy, freeSlot, periodOf, toSamples } from './meters';
import type { EnergyMeter } from './types';

const meter = (kind: EnergyMeter['kind'], slot = 2): EnergyMeter => ({ id: kind, name: kind, stateId: `x.${kind}`, kind, slot });

describe('meter periods', () => {
    it('splits a day into 24 hours, a week into Monday…Sunday, a year into 12 months', () => {
        const anchor = new Date(2026, 2, 18, 15, 30); // Wednesday
        const d = periodOf('day', anchor);
        expect(d.buckets).toHaveLength(24);
        expect(new Date(d.start).getHours()).toBe(0);
        const w = periodOf('week', anchor);
        expect(w.buckets.map(b => b.label)).toEqual(['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']);
        expect(new Date(w.start).getDate()).toBe(16);
        expect(periodOf('month', anchor).buckets).toHaveLength(31);
        expect(periodOf('month', anchor, -1).buckets).toHaveLength(28);
        const y = periodOf('year', anchor, -1);
        expect(y.title).toBe('2025');
        expect(y.buckets).toHaveLength(12);
    });
});

describe('meter energies', () => {
    const t0 = new Date(2026, 0, 1).getTime();
    const H = 3600000;
    it('takes the counter at the end minus the counter at the start', () => {
        const s = toSamples([
            { ts: t0 - H, val: 100 },
            { ts: t0 + 2 * H, val: 101.5 },
            { ts: t0 + 5 * H, val: '103,5' },
        ]);
        expect(counterAt(s, t0)).toBe(100);
        const e = bucketEnergies(s, [{ start: t0, end: t0 + 3 * H }, { start: t0 + 3 * H, end: t0 + 6 * H }, { start: t0 + 6 * H, end: t0 + 9 * H }], t0 + 7 * H);
        expect(e[0]).toBeCloseTo(1.5);
        expect(e[1]).toBeCloseTo(2);
        expect(e[2]).toBeCloseTo(0); // running bucket, nothing counted yet
    });

    it('is unknown before the first value and in the future, and survives a meter reset', () => {
        const s = toSamples([
            { ts: t0 + H, val: 50 },
            { ts: t0 + 2 * H, val: 52 },
            { ts: t0 + 3 * H, val: 1 }, // new meter
            { ts: t0 + 4 * H, val: 3 },
        ]);
        const e = bucketEnergies(s, [{ start: t0, end: t0 + H / 2 }, { start: t0 + H, end: t0 + 5 * H }, { start: t0 + 9 * H, end: t0 + 10 * H }], t0 + 6 * H);
        expect(e[0]).toBeUndefined();
        expect(e[1]).toBeCloseTo(2 + 1 + 2);
        expect(e[2]).toBeUndefined();
    });

    it('works out the consumption as PV + import − export', () => {
        const kwh: Record<string, number> = { pv: 20, import: 5, export: 12, other: 3 };
        const ms = [meter('pv'), meter('import'), meter('export'), meter('other')];
        expect(consumptionOf(ms, m => kwh[m.kind])).toBe(13);
        expect(consumptionOf([meter('pv')], m => kwh[m.kind])).toBeUndefined();
        expect(consumptionOf(ms, m => (m.kind === 'pv' ? undefined : kwh[m.kind]))).toBeUndefined();
    });

    it('formats energies and hands out colour slots that stay', () => {
        expect(formatEnergy(12.44)).toBe('12,4 kWh');
        expect(formatEnergy(0.86)).toBe('860 Wh');
        expect(formatEnergy(1234)).toBe('1,23 MWh');
        expect(freeSlot([meter('pv', 2), meter('import', 4)])).toBe(3);
    });
});
