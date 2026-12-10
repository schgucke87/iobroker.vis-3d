/**
 * Weather station widget: the values a forecast script writes into a folder
 * (current weather, forecast, warnings, rain amounts …) plus the station's
 * sensors, whose history is shown as charts per day / week / month / year.
 */
import type { MenuItem } from './types';
import { num } from './energy';
import type { RangeKind } from './meters';

/** The folder of the local forecast script (Wetterstation_Vorhersage). */
export const DEFAULT_WEATHER_BASE = '0_userdata.0.wetter.';

/** The measurements with history charts. */
export type WeatherSensor = 'temp' | 'dewpoint' | 'humidity' | 'pressure' | 'wind' | 'rain' | 'pm25' | 'illumination';

export interface WeatherSensorDef {
    label: string;
    unit: string;
    decimals: number;
    /** Datapoint in the script folder used when no own one is set. */
    field?: string;
    /** Role for the datapoint picker. */
    role: string;
    /** The chart it is drawn in (temperature and dew point share one: same unit). */
    chart: WeatherChart;
    /** Palette slot of the series. */
    slot: number;
    /** rain: a counter, drawn as amount per hour / day / month. */
    counter?: boolean;
    /** Lowest and highest value of each interval drawn as a band around the mean. */
    band?: boolean;
}

export const WEATHER_SENSORS: Record<WeatherSensor, WeatherSensorDef> = {
    temp: { label: 'Temperatur', unit: '°C', decimals: 1, role: 'value.temperature', chart: 'temp', slot: 2, band: true },
    dewpoint: { label: 'Taupunkt', unit: '°C', decimals: 1, field: 'dewpoint', role: 'value.temperature', chart: 'temp', slot: 1 },
    humidity: { label: 'Luftfeuchte', unit: '%', decimals: 0, role: 'value.humidity', chart: 'humidity', slot: 1 },
    pressure: { label: 'Luftdruck', unit: 'hPa', decimals: 1, field: 'pressure_sealevel', role: 'value.pressure', chart: 'pressure', slot: 7 },
    wind: { label: 'Wind', unit: 'km/h', decimals: 0, role: 'value.speed.wind', chart: 'wind', slot: 3, band: true },
    rain: { label: 'Regen', unit: 'mm', decimals: 1, field: 'rain_today', role: 'value.precipitation', chart: 'rain', slot: 1, counter: true },
    pm25: { label: 'Feinstaub PM2.5', unit: 'µg/m³', decimals: 0, field: 'pm25', role: 'value', chart: 'pm25', slot: 5 },
    illumination: { label: 'Helligkeit', unit: 'lx', decimals: 0, role: 'value.brightness', chart: 'illumination', slot: 4 },
};

export type WeatherChart = 'temp' | 'humidity' | 'pressure' | 'wind' | 'rain' | 'pm25' | 'illumination';

/** The charts; `span`: the smallest value range shown (so small changes do not look dramatic), `zero`: the axis starts at 0. */
export const WEATHER_CHARTS: { chart: WeatherChart; title: string; unit: string; span: number; zero?: boolean }[] = [
    { chart: 'temp', title: 'Temperatur', unit: '°C', span: 5 },
    { chart: 'rain', title: 'Regen', unit: 'mm', span: 1, zero: true },
    { chart: 'humidity', title: 'Luftfeuchte', unit: '%', span: 20, zero: true },
    { chart: 'pressure', title: 'Luftdruck', unit: 'hPa', span: 8 },
    { chart: 'wind', title: 'Wind', unit: 'km/h', span: 10, zero: true },
    { chart: 'pm25', title: 'Feinstaub PM2.5', unit: 'µg/m³', span: 10, zero: true },
    { chart: 'illumination', title: 'Helligkeit', unit: 'lx', span: 100, zero: true },
];

/**
 * The value axis of a chart: from `lo` to `hi`, widened to at least `span`
 * around the data (from 0 when `zero`), on round ticks.
 */
export function valueAxis(lo: number, hi: number, span: number, zero = false): { bottom: number; top: number; step: number; ticks: number[] } {
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
        lo = 0;
        hi = span;
    }
    if (zero) lo = Math.min(0, lo);
    if (hi - lo < span) {
        const mid = (hi + lo) / 2;
        if (zero && lo >= 0 && mid - span / 2 < 0) {
            lo = 0;
            hi = Math.max(hi, span);
        } else {
            lo = mid - span / 2;
            hi = mid + span / 2;
        }
    }
    const raw = (hi - lo) / 4;
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map(m => m * p).find(s => raw <= s) ?? 10 * p;
    const bottom = Math.floor(lo / step + 1e-9) * step;
    const top = Math.max(bottom + step, Math.ceil(hi / step - 1e-9) * step);
    const ticks: number[] = [];
    for (let v = bottom; v <= top + step / 1000; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
    return { bottom, top, step, ticks };
}

/** The datapoints of the script shown in the tile (relative to the folder). */
export const WEATHER_FIELDS = [
    'current_weather_text',
    'current_weather_icon',
    'forecast_text',
    'forecast_icon',
    'temp_trend_icon',
    'pressure_trend_symbol',
    'wind_direction_text',
    'wind_chill',
    'rain_probability',
    'rain_rate',
    'rain_intensity_text',
    'night_min_temp',
    'temp_forecast_text',
    'thunderstorm_probability',
    'fog_probability',
    'air_quality_text',
    'air_quality_icon',
    'evening_forecast_text',
    'evening_forecast_icon',
    'night_forecast_text',
    'night_forecast_icon',
    'warning_text',
    'warning_frost',
    'warning_storm',
    'warning_squall',
    'warning_heavy_rain',
    'warning_thunderstorm',
    'warning_strong_pressure_drop',
    'fog_warning',
    'allergy_warning',
] as const;
export type WeatherField = (typeof WEATHER_FIELDS)[number];

/** The script folder with a trailing dot ('' when switched off with "-"). */
export function weatherBase(i: Pick<MenuItem, 'weatherBase'>): string {
    const b = (i.weatherBase ?? DEFAULT_WEATHER_BASE).trim();
    if (!b || b === '-') return '';
    return b.endsWith('.') ? b : `${b}.`;
}

/** The datapoint of a measurement: the own one, else the script's (if it writes one); "-" switches it off. */
export function weatherSensorId(i: Pick<MenuItem, 'weatherBase' | 'weatherIds'>, key: WeatherSensor): string | undefined {
    const own = i.weatherIds?.[key]?.trim();
    if (own === '-') return undefined;
    if (own) return own;
    const f = WEATHER_SENSORS[key].field;
    const base = weatherBase(i);
    return f && base ? base + f : undefined;
}

export const weatherFieldId = (i: Pick<MenuItem, 'weatherBase'>, f: WeatherField): string | undefined => {
    const base = weatherBase(i);
    return base ? base + f : undefined;
};

/** All datapoints the tile reads (for the subscription). */
export function weatherItemIds(i: MenuItem): string[] {
    const ids: string[] = [];
    for (const f of WEATHER_FIELDS) {
        const id = weatherFieldId(i, f);
        if (id) ids.push(id);
    }
    for (const k of Object.keys(WEATHER_SENSORS) as WeatherSensor[]) {
        const id = weatherSensorId(i, k);
        if (id) ids.push(id);
    }
    return [...new Set(ids)];
}

// ---------------------------------------------------------------- warnings

export const WEATHER_WARNINGS: { field: WeatherField; label: string; icon: string }[] = [
    { field: 'warning_thunderstorm', label: 'Gewitter', icon: '⛈️' },
    { field: 'warning_storm', label: 'Sturm', icon: '🌪️' },
    { field: 'warning_squall', label: 'Böen', icon: '💨' },
    { field: 'warning_heavy_rain', label: 'Starkregen', icon: '🌧️' },
    { field: 'warning_frost', label: 'Frost', icon: '❄️' },
    { field: 'warning_strong_pressure_drop', label: 'Druckabfall', icon: '📉' },
    { field: 'fog_warning', label: 'Nebel', icon: '🌫️' },
    { field: 'allergy_warning', label: 'Feinstaub', icon: '😷' },
];

export const truthyValue = (v: unknown) => v === true || v === 1 || v === 'true' || v === '1';

/** The warnings that are on; without the flags the script's warning text (unless it says there are none). */
export function activeWarnings(get: (f: WeatherField) => unknown): { label: string; icon: string }[] {
    const on = WEATHER_WARNINGS.filter(w => truthyValue(get(w.field)));
    if (on.length) return on.map(({ label, icon }) => ({ label, icon }));
    const text = String(get('warning_text') ?? '').trim();
    if (text && !/^keine/i.test(text)) return [{ label: text, icon: '⚠️' }];
    return [];
}

// ---------------------------------------------------------------- values

/** "12,4 °C", "–" when unknown. */
export function formatWeather(v: number | undefined, key: WeatherSensor, withUnit = true): string {
    if (v === undefined || !Number.isFinite(v)) return '–';
    const d = WEATHER_SENSORS[key];
    const s = v.toLocaleString('de-DE', { minimumFractionDigits: d.decimals, maximumFractionDigits: d.decimals, useGrouping: false });
    return withUnit ? `${s} ${d.unit}` : s;
}

export const numberValue = (v: unknown): number | undefined => num(v as never);

// ---------------------------------------------------------------- history

/** Resolution of the line charts per range: one point every … (ms). */
export function lineStep(kind: RangeKind): number {
    const MIN = 60000;
    if (kind === 'day') return 10 * MIN;
    if (kind === 'week') return 60 * MIN;
    if (kind === 'month') return 4 * 60 * MIN;
    return 24 * 60 * MIN;
}

export interface Point {
    ts: number;
    val: number;
}

/** History entries as sorted numeric points within [start, end). */
export function toPoints(raw: { ts: number; val: unknown }[], start = -Infinity, end = Infinity): Point[] {
    const out: Point[] = [];
    for (const r of raw) {
        const v = num(r.val as never);
        if (v !== undefined && Number.isFinite(v) && Number.isFinite(r.ts) && r.ts >= start && r.ts < end) out.push({ ts: r.ts, val: v });
    }
    return out.sort((a, b) => a.ts - b.ts);
}

/** Lowest, mean and highest value (undefined without points). */
export function pointStats(points: Point[], low: Point[] = points, high: Point[] = points): { min?: number; avg?: number; max?: number } {
    if (!points.length) return {};
    const sum = points.reduce((a, p) => a + p.val, 0);
    const lo = low.length ? low : points;
    const hi = high.length ? high : points;
    return { min: Math.min(...lo.map(p => p.val)), avg: sum / points.length, max: Math.max(...hi.map(p => p.val)) };
}

/** The point nearest to t (within `reach` ms), for the crosshair. */
export function nearestPoint(points: Point[], t: number, reach: number): Point | undefined {
    let best: Point | undefined;
    for (const p of points) if (Math.abs(p.ts - t) <= reach && (!best || Math.abs(p.ts - t) < Math.abs(best.ts - t))) best = p;
    return best;
}

/**
 * Splits a line where data is missing (gap longer than `maxGap`), so a
 * stopped recording is not bridged with a straight line.
 */
export function segments(points: Point[], maxGap: number): Point[][] {
    const out: Point[][] = [];
    let cur: Point[] = [];
    for (const p of points) {
        if (cur.length && p.ts - cur[cur.length - 1].ts > maxGap) {
            out.push(cur);
            cur = [];
        }
        cur.push(p);
    }
    if (cur.length) out.push(cur);
    return out;
}

/** The sensors drawn in a chart that have a datapoint. */
export function chartSensors(i: Pick<MenuItem, 'weatherBase' | 'weatherIds'>, chart: WeatherChart): WeatherSensor[] {
    return (Object.keys(WEATHER_SENSORS) as WeatherSensor[]).filter(k => WEATHER_SENSORS[k].chart === chart && !!weatherSensorId(i, k));
}

// ---------------------------------------------------------------- background

export type WeatherCondition = 'sunny' | 'night' | 'partly' | 'cloudy' | 'rain' | 'snow' | 'thunder' | 'fog';

/** The kind of weather from the script's icon and text (for the tile's background); undefined when unknown. */
export function weatherCondition(icon: unknown, text: unknown): WeatherCondition | undefined {
    const i = String(icon ?? '');
    const t = String(text ?? '').toLowerCase();
    if (/⛈|🌩/.test(i) || /gewitter/.test(t)) return 'thunder';
    if (/🌨|❄/.test(i) || /schnee/.test(t)) return 'snow';
    if (/🌧|🌦|☔/.test(i) || /regen|schauer|niesel/.test(t)) return 'rain';
    if (/🌫/.test(i) || /nebel|neblig|dunst/.test(t)) return 'fog';
    if (/🌙|🌜|🌛/.test(i) || /^klar/.test(t)) return 'night';
    if (/⛅|🌤|🌥/.test(i) || /heiter|leicht bewölkt|wolkig/.test(t)) return /wolkig/.test(t) && !/leicht/.test(t) ? 'cloudy' : 'partly';
    if (/☁/.test(i) || /bedeckt|bewölkt/.test(t)) return 'cloudy';
    if (/☀|🌞/.test(i) || /sonnig/.test(t)) return 'sunny';
    return undefined;
}

// ---------------------------------------------------------------- forecasts

export interface WeatherForecast {
    key: 'next' | 'evening' | 'night' | 'temp';
    /** "Prognose", "Abend", "Nacht", "Trend" (temperature). */
    label: string;
    icon: string;
    text: string;
    /** Probabilities, night minimum … */
    details: string[];
}

const pct = (v: unknown) => {
    const n = num(v as never);
    return n === undefined ? undefined : Math.round(n);
};

/** The script's forecasts that have a text: the next hours, evening, night, temperature. */
export function weatherForecasts(get: (f: WeatherField) => unknown): WeatherForecast[] {
    const t = (f: WeatherField) => (get(f) === undefined || get(f) === null ? '' : String(get(f)).trim());
    const out: WeatherForecast[] = [];
    const rain = pct(get('rain_probability'));
    const thunder = pct(get('thunderstorm_probability'));
    const fog = pct(get('fog_probability'));
    if (t('forecast_text'))
        out.push({
            key: 'next',
            label: 'Prognose',
            icon: t('forecast_icon') || '🔮',
            text: t('forecast_text'),
            details: [
                rain !== undefined ? `🌧 ${rain} %` : '',
                thunder ? `⛈ ${thunder} %` : '',
            ].filter(Boolean),
        });
    if (t('evening_forecast_text')) out.push({ key: 'evening', label: 'Abend', icon: t('evening_forecast_icon') || '🌆', text: t('evening_forecast_text'), details: [] });
    if (t('night_forecast_text')) {
        const min = num(get('night_min_temp') as never);
        out.push({
            key: 'night',
            label: 'Nacht',
            icon: t('night_forecast_icon') || '🌙',
            text: t('night_forecast_text'),
            details: [min !== undefined ? `min. ${formatWeather(min, 'temp')}` : '', fog ? `🌫 ${fog} %` : ''].filter(Boolean),
        });
    }
    if (t('temp_forecast_text')) out.push({ key: 'temp', label: 'Trend', icon: t('temp_trend_icon') || '🌡️', text: t('temp_forecast_text'), details: [] });
    return out;
}
