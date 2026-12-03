import { describe, expect, it } from 'vitest';
import { co2Level, numberOf, particlesLevel, sensorActive } from './roomSensors';

describe('room sensors', () => {
    it('rates CO₂ like the Umweltbundesamt', () => {
        expect(co2Level(650)).toBe('good');
        expect(co2Level(999)).toBe('good');
        expect(co2Level(1000)).toBe('fair');
        expect(co2Level(2000)).toBe('fair');
        expect(co2Level(2400)).toBe('poor');
    });
    it('rates fine particles (PM2.5)', () => {
        expect(particlesLevel(8)).toBe('good');
        expect(particlesLevel(15)).toBe('good');
        expect(particlesLevel(30)).toBe('fair');
        expect(particlesLevel(60)).toBe('poor');
    });
    it('reads detector states of all kinds', () => {
        for (const v of [true, 1, 2, 'true', 'ALARM', 'on', 'detected', '1']) expect(sensorActive(v)).toBe(true);
        for (const v of [false, 0, 'false', 'off', 'OK', '', null, undefined, '0']) expect(sensorActive(v)).toBe(false);
    });
    it('reads numbers, also from text', () => {
        expect(numberOf(812)).toBe(812);
        expect(numberOf('12,5')).toBe(12.5);
        expect(numberOf('')).toBeUndefined();
        expect(numberOf(true)).toBeUndefined();
        expect(numberOf(null)).toBeUndefined();
    });
});
