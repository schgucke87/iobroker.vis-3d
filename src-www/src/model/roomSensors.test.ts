import { describe, expect, it } from 'vitest';
import { co2Level, comfortHumidity, comfortTemp, humidityLevel, temperatureLevel, numberOf, particlesLevel, sensorActive } from './roomSensors';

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
    it('rates the room temperature', () => {
        expect(temperatureLevel(21)).toBe('good');
        expect(temperatureLevel(19)).toBe('good');
        expect(temperatureLevel(18.3)).toBe('fair');
        expect(temperatureLevel(24.5)).toBe('fair');
        expect(temperatureLevel(15)).toBe('poor');
        expect(temperatureLevel(27)).toBe('poor');
    });
    it('uses the comfort range of the room', () => {
        expect(comfortTemp({ name: 'Schlafzimmer' })).toEqual([16, 19]);
        expect(comfortTemp({ name: 'Gäste-WC' })).toEqual([21, 24]);
        // a room without a name (or without any room data) must not break the panel
        expect(comfortTemp({ name: '' })).toEqual([19, 23]);
        expect(comfortTemp(undefined)).toEqual([19, 23]);
        expect(comfortTemp({ name: 'Wohnzimmer' })).toEqual([19, 23]);
        expect(comfortTemp({ name: 'Schlafzimmer', comfort: { temp: [15, 17] } })).toEqual([15, 17]);
        expect(comfortHumidity({ name: 'Bad' })).toEqual([40, 70]);
        expect(comfortHumidity({ name: 'Küche' })).toEqual([40, 60]);
        expect(temperatureLevel(18, comfortTemp({ name: 'Schlafzimmer' }))).toBe('good');
        expect(temperatureLevel(23.7, comfortTemp({ name: 'Bad' }))).toBe('good');
        expect(humidityLevel(68, comfortHumidity({ name: 'Bad' }))).toBe('good');
    });
    it('rates humidity by the comfort range', () => {
        expect(humidityLevel(45)).toBe('good');
        expect(humidityLevel(60)).toBe('good');
        expect(humidityLevel(35)).toBe('fair');
        expect(humidityLevel(29)).toBe('poor');
        expect(humidityLevel(65)).toBe('fair');
        expect(humidityLevel(72)).toBe('poor');
        expect(humidityLevel(25)).toBe('poor');
        expect(humidityLevel(78)).toBe('poor');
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

import { thermostatStep } from './behaviors';
describe('thermostat', () => {
    it('steps the set temperature within its range', () => {
        expect(thermostatStep(21, 1)).toBe(21.5);
        expect(thermostatStep(21, -1)).toBe(20.5);
        expect(thermostatStep(21.3, 1)).toBe(22);
        expect(thermostatStep(30, 1)).toBe(30);
        expect(thermostatStep(5, -1, 1)).toBe(5);
        expect(thermostatStep(19.9, 1, 0.1)).toBe(20);
    });
});

import { nextThermostatMode, thermostatMode } from './behaviors';
import { parseStatesList } from '../iobroker/socketBackend';
describe('thermostat mode', () => {
    const item = { id: 't', kind: 'thermostat' as const, label: '', x: 0, y: 0, w: 2, h: 2, modeId: 'x' };
    it('knows heating and cooling with the default values', () => {
        expect(thermostatMode(item, 'heat')).toBe('heat');
        expect(thermostatMode(item, 'COOL')).toBe('cool');
        expect(thermostatMode(item, 'off')).toBeUndefined();
        expect(nextThermostatMode(item, 'heat')).toEqual({ mode: 'cool', value: 'cool' });
        expect(nextThermostatMode(item, 'cool')).toEqual({ mode: 'heat', value: 'heat' });
        expect(nextThermostatMode(item, undefined).mode).toBe('heat');
    });
    it('uses the numbers of the device and offers auto/off when set', () => {
        const ac = { ...item, modeHeat: '1', modeCool: '3', modeOff: '0' };
        expect(thermostatMode(ac, 3)).toBe('cool');
        expect(thermostatMode(ac, '1')).toBe('heat');
        expect(thermostatMode(ac, 0)).toBe('off');
        expect(nextThermostatMode(ac, 'cool')).toEqual({ mode: 'off', value: 0 });
        expect(nextThermostatMode(ac, 'off')).toEqual({ mode: 'heat', value: 1 });
    });
    it('reads value lists of datapoints', () => {
        expect(parseStatesList('0:Aus;1:Heizen;3:Kühlen')).toEqual({ 0: 'Aus', 1: 'Heizen', 3: 'Kühlen' });
        expect(parseStatesList({ heat: 'Heizen' })).toEqual({ heat: 'Heizen' });
        expect(parseStatesList(['Aus', 'An'])).toEqual({ 0: 'Aus', 1: 'An' });
        expect(parseStatesList(undefined)).toBeNull();
    });
});
