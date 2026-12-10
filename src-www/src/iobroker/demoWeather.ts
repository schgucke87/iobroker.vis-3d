/**
 * Simulated weather station for the demo: a forecast script folder
 * (demo.0.wetter.*) and station sensors with a plausible history
 * (daily and seasonal temperature cycle, showers, pressure systems).
 */
import type { HistoryAggregate } from './backend';

const H = 3600000;
const DAY = 24 * H;

export const DEMO_WEATHER_BASE = 'demo.0.wetter.';
export const DEMO_WEATHER_SENSORS = {
    temp: 'demo.0.wetterstation.temperatur',
    humidity: 'demo.0.wetterstation.luftfeuchte',
    wind: 'demo.0.wetterstation.wind',
} as const;

function hash(n: number): number {
    const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
    return x - Math.floor(x);
}
/** Smooth noise: interpolated hash per `period`. */
function smooth(t: number, period: number, seed: number): number {
    const i = Math.floor(t / period);
    const f = (t - i * period) / period;
    const k = (1 - Math.cos(f * Math.PI)) / 2;
    return hash(i + seed) * (1 - k) + hash(i + 1 + seed) * k;
}

const summerOf = (t: number) => {
    const d = new Date(t);
    const doy = (t - new Date(d.getFullYear(), 0, 1).getTime()) / DAY;
    return 0.5 - 0.5 * Math.cos(((doy - 15) / 365) * 2 * Math.PI);
};
const hourOf = (t: number) => {
    const d = new Date(t);
    return d.getHours() + d.getMinutes() / 60;
};

/** mm of rain in the hour containing t. */
function rainHour(t: number): number {
    const h = Math.floor(t / H);
    const wet = smooth(t, 2 * DAY, 11) > 0.62; // rainy spells of a day or two
    if (!wet || hash(h * 3 + 1) < 0.45) return 0;
    return Math.round(hash(h * 5 + 2) * 2.4 * 10) / 10;
}

export function demoWeatherValue(key: keyof typeof DEMO_WEATHER_SENSORS | 'pressure' | 'dewpoint' | 'pm25' | 'rain_today', t: number): number {
    const summer = summerOf(t);
    const hd = hourOf(t);
    const daily = Math.cos(((hd - 15) / 24) * 2 * Math.PI); // warmest at 15:00
    const temp = 1 + 18 * summer + (4 + 4 * summer) * daily + (smooth(t, 3 * DAY, 3) - 0.5) * 8;
    const humidity = Math.min(99, Math.max(30, 72 - daily * 18 + (rainHour(t) > 0 ? 20 : 0) + (smooth(t, DAY, 5) - 0.5) * 10));
    switch (key) {
        case 'temp':
            return Math.round(temp * 10) / 10;
        case 'humidity':
            return Math.round(humidity);
        case 'dewpoint': {
            const a = 17.62;
            const b = 243.12;
            const g = Math.log(humidity / 100) + (a * temp) / (b + temp);
            return Math.round(((b * g) / (a - g)) * 10) / 10;
        }
        case 'wind':
            return Math.round(Math.max(0, 4 + 18 * smooth(t, 0.5 * DAY, 7) ** 2 + 6 * hash(Math.floor(t / (10 * 60000)))));
        case 'pressure':
            return Math.round((1013 + (smooth(t, 4 * DAY, 9) - 0.5) * 34) * 10) / 10;
        case 'pm25':
            return Math.round(4 + 14 * smooth(t, DAY, 13) + (hd > 17 && hd < 23 ? 5 : 0));
        case 'rain_today': {
            const d = new Date(t);
            const mid = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
            let sum = 0;
            for (let h = mid; h + H <= t; h += H) sum += rainHour(h);
            sum += rainHour(t) * ((t % H) / H);
            return Math.round(sum * 10) / 10;
        }
    }
}

const KEY_OF: Record<string, Parameters<typeof demoWeatherValue>[0]> = {
    [DEMO_WEATHER_SENSORS.temp]: 'temp',
    [DEMO_WEATHER_SENSORS.humidity]: 'humidity',
    [DEMO_WEATHER_SENSORS.wind]: 'wind',
    [`${DEMO_WEATHER_BASE}pressure_sealevel`]: 'pressure',
    [`${DEMO_WEATHER_BASE}dewpoint`]: 'dewpoint',
    [`${DEMO_WEATHER_BASE}pm25`]: 'pm25',
    [`${DEMO_WEATHER_BASE}rain_today`]: 'rain_today',
};

export const isDemoWeather = (id: string) => id in KEY_OF;

/** History of a demo weather datapoint: one aggregated value per step. */
export function demoWeatherHistory(id: string, start: number, end: number, step: number, aggregate: HistoryAggregate = 'max'): { ts: number; val: number }[] {
    const key = KEY_OF[id];
    if (!key) return [];
    const now = Date.now();
    const out: { ts: number; val: number }[] = [];
    const s = Math.max(step, 60000);
    const sub = Math.max(60000, s / 6);
    for (let t = Math.floor(start / s) * s; t < Math.min(end, now); t += s) {
        const vals: number[] = [];
        for (let u = t; u < Math.min(t + s, now); u += sub) vals.push(demoWeatherValue(key, u));
        if (!vals.length) continue;
        const v = aggregate === 'min' ? Math.min(...vals) : aggregate === 'average' ? vals.reduce((a, b) => a + b, 0) / vals.length : Math.max(...vals);
        out.push({ ts: Math.min(t + s / 2, now), val: Math.round(v * 10) / 10 });
    }
    return out;
}

/** The script folder's current values for the demo. */
export function demoWeatherScript(now = Date.now()): Record<string, string | number | boolean> {
    const temp = demoWeatherValue('temp', now);
    const tempBefore = demoWeatherValue('temp', now - 3 * H);
    const p = demoWeatherValue('pressure', now);
    const pBefore = demoWeatherValue('pressure', now - 3 * H);
    const raining = rainHour(now) > 0;
    const night = hourOf(now) < 6 || hourOf(now) > 21;
    const trend = (d: number, t1: number) => (d > t1 * 2 ? '⬆️' : d > t1 ? '↗️' : d < -t1 * 2 ? '⬇️' : d < -t1 ? '↘️' : '➡️');
    const pm = demoWeatherValue('pm25', now);
    return {
        current_weather_text: raining ? 'Leichter Regen' : night ? 'Leicht bewölkt' : 'Heiter',
        current_weather_icon: raining ? '🌦️' : night ? '☁️' : '🌤️',
        forecast_text: p - pBefore < -1 ? 'Regenwahrscheinlichkeit steigt' : 'Schönes Wetter hält an',
        forecast_icon: p - pBefore < -1 ? '🌧️' : '☀️',
        temp_trend_icon: trend(temp - tempBefore, 1),
        pressure_trend_symbol: trend(p - pBefore, 1),
        pressure_sealevel: p,
        wind_direction_text: ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'][Math.floor(smooth(now, DAY, 17) * 8)],
        wind_chill: Math.round((temp - (demoWeatherValue('wind', now) > 10 && temp < 10 ? 2.5 : 0)) * 10) / 10,
        rain_probability: p - pBefore < -1 ? 60 : 10,
        rain_rate: rainHour(now),
        rain_intensity_text: raining ? 'Leichter Regen' : 'Kein Regen',
        rain_today: demoWeatherValue('rain_today', now),
        temp_forecast_text: temp - tempBefore > 1 ? 'Temperatur steigt' : temp - tempBefore < -1 ? 'Temperatur fällt' : 'Temperatur gleichbleibend',
        thunderstorm_probability: 0,
        fog_probability: temp < 6 ? 20 : 0,
        night_min_temp: Math.round((temp - 6) * 10) / 10,
        dewpoint: demoWeatherValue('dewpoint', now),
        pm25: pm,
        air_quality_text: pm <= 10 ? 'Sehr gut' : 'Gut',
        air_quality_icon: pm <= 10 ? '🟢' : '🟡',
        evening_forecast_text: 'Trocken',
        evening_forecast_icon: '🌤️',
        night_forecast_text: temp < 6 ? 'Klar und kalt' : 'Bewölkt bis klar',
        night_forecast_icon: temp < 6 ? '❄️' : '🌙',
        warning_frost: temp < 6,
        warning_storm: false,
        warning_squall: false,
        warning_heavy_rain: false,
        warning_thunderstorm: false,
        warning_strong_pressure_drop: false,
        fog_warning: false,
        allergy_warning: false,
        warning_text: temp < 6 ? 'Frostgefahr in der Nacht' : 'Keine Warnungen',
    };
}
