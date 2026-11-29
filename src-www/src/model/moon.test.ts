import { describe, expect, it } from 'vitest';
import { moonPhase, moonPhaseName, moonPosition } from './sun';

describe('moon', () => {
    it('knows full and new moon', () => {
        const full = moonPhase(new Date('2024-01-25T17:54:00Z'));
        expect(full.fraction).toBeGreaterThan(0.98);
        expect(moonPhaseName(full)).toBe('Vollmond');
        const nu = moonPhase(new Date('2024-01-11T11:57:00Z'));
        expect(nu.fraction).toBeLessThan(0.02);
        expect(moonPhaseName(nu)).toBe('Neumond');
    });
    it('tells waxing from waning', () => {
        const first = moonPhase(new Date('2024-01-18T03:53:00Z')); // first quarter
        expect(first.waxing).toBe(true);
        expect(Math.abs(first.fraction - 0.5)).toBeLessThan(0.06);
        expect(moonPhaseName(first)).toBe('Erstes Viertel');
        const last = moonPhase(new Date('2024-02-02T23:18:00Z')); // last quarter
        expect(last.waxing).toBe(false);
        expect(moonPhaseName(last)).toBe('Letztes Viertel');
    });
    it('full moon is up at midnight, down at noon', () => {
        // full moon 2024-01-25, Berlin
        expect(moonPosition(new Date('2024-01-25T23:00:00Z'), 52.5, 13.4).altitude).toBeGreaterThan(0.5);
        expect(moonPosition(new Date('2024-01-25T11:00:00Z'), 52.5, 13.4).altitude).toBeLessThan(0);
    });
});
