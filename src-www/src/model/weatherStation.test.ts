import { describe, expect, it } from 'vitest';
import { activeWarnings, chartSensors, formatWeather, nearestPoint, pointStats, segments, toPoints, valueAxis, weatherCondition, weatherForecasts, weatherBase, weatherItemIds, weatherSensorId } from './weatherStation';
import type { MenuItem } from './types';

const item = (p: Partial<MenuItem> = {}): MenuItem => ({ id: 'w', kind: 'weather', label: 'Wetter', x: 0, y: 0, w: 3, h: 2, ...p });

describe('weather station', () => {
    it('uses the script folder by default and own datapoints first', () => {
        expect(weatherBase(item())).toBe('0_userdata.0.wetter.');
        expect(weatherBase(item({ weatherBase: 'javascript.0.wetter' }))).toBe('javascript.0.wetter.');
        expect(weatherSensorId(item(), 'pressure')).toBe('0_userdata.0.wetter.pressure_sealevel');
        expect(weatherSensorId(item(), 'temp')).toBeUndefined();
        expect(weatherSensorId(item({ weatherIds: { temp: 'hm.1.T' } }), 'temp')).toBe('hm.1.T');
        expect(weatherSensorId(item({ weatherIds: { pm25: '-' } }), 'pm25')).toBeUndefined();
        expect(weatherSensorId(item({ weatherBase: '-' }), 'rain')).toBeUndefined();
    });

    it('subscribes the script values and the sensors', () => {
        const ids = weatherItemIds(item({ weatherIds: { temp: 'hm.1.T' } }));
        expect(ids).toContain('0_userdata.0.wetter.current_weather_icon');
        expect(ids).toContain('0_userdata.0.wetter.rain_today');
        expect(ids).toContain('hm.1.T');
        expect(new Set(ids).size).toBe(ids.length);
    });

    it('groups temperature and dew point in one chart', () => {
        expect(chartSensors(item({ weatherIds: { temp: 'hm.1.T' } }), 'temp')).toEqual(['temp', 'dewpoint']);
        expect(chartSensors(item(), 'wind')).toEqual([]);
    });

    it('lists active warnings, else the warning text', () => {
        const vals: Record<string, unknown> = { warning_frost: true, warning_storm: 'false', warning_text: 'Frost' };
        expect(activeWarnings(f => vals[f]).map(w => w.label)).toEqual(['Frost']);
        expect(activeWarnings(f => ({ warning_text: 'Keine Warnungen' })[f as 'warning_text'])).toEqual([]);
        expect(activeWarnings(f => ({ warning_text: 'Glätte' })[f as 'warning_text'])[0].label).toBe('Glätte');
    });

    it('formats values with unit and decimals', () => {
        expect(formatWeather(12.345, 'temp')).toBe('12,3 °C');
        expect(formatWeather(78.4, 'humidity')).toBe('78 %');
        expect(formatWeather(undefined, 'wind')).toBe('–');
    });

    it('works with history points', () => {
        const pts = toPoints([{ ts: 30, val: '3' }, { ts: 10, val: 1 }, { ts: 20, val: null }, { ts: 99, val: 5 }], 0, 50);
        expect(pts).toEqual([
            { ts: 10, val: 1 },
            { ts: 30, val: 3 },
        ]);
        expect(pointStats(pts)).toEqual({ min: 1, avg: 2, max: 3 });
        expect(pointStats(pts, [{ ts: 10, val: -1 }], [{ ts: 30, val: 9 }])).toEqual({ min: -1, avg: 2, max: 9 });
        expect(pointStats([])).toEqual({});
        expect(nearestPoint(pts, 24, 10)?.ts).toBe(30);
        expect(nearestPoint(pts, 70, 10)).toBeUndefined();
        expect(segments([...pts, { ts: 100, val: 4 }], 25).map(s => s.length)).toEqual([2, 1]);
    });

    it('keeps a minimum value range on round ticks', () => {
        const p = valueAxis(1024.8, 1024.9, 8);
        expect(p.top - p.bottom).toBeGreaterThanOrEqual(8);
        expect(p.bottom).toBeLessThanOrEqual(1024.8);
        expect(p.ticks.every(t => Number.isInteger(t / p.step + 1e-9) || Math.abs(Math.round(t / p.step) - t / p.step) < 1e-6)).toBe(true);
        expect(valueAxis(2, 3, 20, true)).toMatchObject({ bottom: 0 });
        expect(valueAxis(-3.6, 5.1, 5)).toMatchObject({ bottom: -5, top: 7.5, step: 2.5 });
        expect(valueAxis(Infinity, -Infinity, 10, true).ticks[0]).toBe(0);
    });

    it('recognises the weather for the background', () => {
        expect(weatherCondition('☀️', 'Sonnig')).toBe('sunny');
        expect(weatherCondition('🌙', 'Klar')).toBe('night');
        expect(weatherCondition('🌤️', 'Heiter')).toBe('partly');
        expect(weatherCondition('⛅', 'Wolkig')).toBe('cloudy');
        expect(weatherCondition('☁️', 'Bedeckt')).toBe('cloudy');
        expect(weatherCondition('🌦️', 'Leichter Regen')).toBe('rain');
        expect(weatherCondition('🌨️', 'Schneefall')).toBe('snow');
        expect(weatherCondition('⛈️', 'Gewittrig')).toBe('thunder');
        expect(weatherCondition('🌫️', 'Neblig')).toBe('fog');
        expect(weatherCondition('', '')).toBeUndefined();
    });

    it('collects the forecasts with their details', () => {
        const v: Record<string, unknown> = {
            forecast_text: 'Regenwahrscheinlichkeit steigt',
            forecast_icon: '🌧️',
            rain_probability: 60,
            thunderstorm_probability: 0,
            evening_forecast_text: 'Trocken',
            night_forecast_text: 'Klar und kalt',
            night_min_temp: -2.36,
            fog_probability: 30,
            temp_forecast_text: '',
        };
        const f = weatherForecasts(k => v[k]);
        expect(f.map(x => x.key)).toEqual(['next', 'evening', 'night']);
        expect(f[0].details).toEqual(['🌧 60 %']);
        expect(f[1].icon).toBe('🌆');
        expect(f[2].details).toEqual(['min. -2,4 °C', '🌫 30 %']);
        expect(weatherForecasts(() => undefined)).toEqual([]);
    });
});
