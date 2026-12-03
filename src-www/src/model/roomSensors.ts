/**
 * Room sensors besides temperature and humidity: motion, smoke, fine
 * particles and CO₂ – how their values are read and rated.
 */
import { normalizeValue, type StateValue } from '../iobroker/backend';

/** Traffic light for air quality. */
export type AirLevel = 'good' | 'fair' | 'poor';

/** CO₂ in ppm, after the German Umweltbundesamt: below 1000 fine, up to 2000 conspicuous (air out), above unacceptable. */
export function co2Level(ppm: number): AirLevel {
    return ppm < 1000 ? 'good' : ppm <= 2000 ? 'fair' : 'poor';
}

/** Fine particles PM2.5 in µg/m³: up to 15 (WHO daily guideline) good, up to 35 moderate, above poor. */
export function particlesLevel(ug: number): AirLevel {
    return ug <= 15 ? 'good' : ug <= 35 ? 'fair' : 'poor';
}

export type Range = [number, number];

/** Comfort temperatures by kind of room (°C), first match of the name wins. */
export const TEMP_PRESETS: { name: string; match: RegExp; range: Range }[] = [
    { name: 'Schlafzimmer', match: /schlaf|bedroom|sleep/, range: [16, 19] },
    { name: 'Kinderzimmer', match: /kind|nursery|baby/, range: [20, 22] },
    { name: 'Bad', match: /bad|dusch|bath|shower|wc|toilet/, range: [21, 24] },
    { name: 'Küche', match: /küche|kueche|kitchen/, range: [18, 22] },
    { name: 'Flur / Treppenhaus', match: /flur|diele|treppe|eingang|corridor|hall|stair/, range: [17, 21] },
    { name: 'Keller / Hauswirtschaft', match: /keller|hauswirt|wasch|heizung|vorrat|abstell|lager|basement|laundry|storage/, range: [14, 20] },
    { name: 'Garage / Werkstatt', match: /garage|werkstatt|schuppen|gartenhaus|carport|workshop|shed/, range: [5, 18] },
    { name: 'Wohnraum / Büro', match: /^/, range: [19, 23] },
];

/** The kind of room a name stands for (a room without a name counts as a living room). */
export function tempPresetFor(name: string | undefined) {
    const n = (name ?? '').toLowerCase();
    return TEMP_PRESETS.find(p => p.match.test(n)) ?? TEMP_PRESETS[TEMP_PRESETS.length - 1];
}
export const DEFAULT_HUMIDITY: Range = [40, 60];
/** Bathrooms are allowed to be damper for a while after a shower. */
const BATH_HUMIDITY: Range = [40, 70];

/** The comfort temperature of a room: its own setting, else by its name. */
export function comfortTemp(meta: { name?: string; comfort?: { temp?: Range } } | undefined): Range {
    if (meta?.comfort?.temp) return meta.comfort.temp;
    return tempPresetFor(meta?.name).range;
}

export function comfortHumidity(meta: { name?: string; comfort?: { humidity?: Range } } | undefined): Range {
    if (meta?.comfort?.humidity) return meta.comfort.humidity;
    return /bad|dusch|bath|shower/.test((meta?.name ?? '').toLowerCase()) ? BATH_HUMIDITY : DEFAULT_HUMIDITY;
}

/** Room temperature: inside the comfort range good, up to 2 °C colder or 3 °C warmer still acceptable, beyond poor. */
export function temperatureLevel(t: number, [lo, hi]: Range = [19, 23]): AirLevel {
    if (t >= lo && t <= hi) return 'good';
    return t >= lo - 2 && t <= hi + 3 ? 'fair' : 'poor';
}

/** Relative humidity in %: inside the comfort range (default 40–60) good, 10 % beyond still acceptable, else poor (dry air, mould). */
export function humidityLevel(rh: number, [lo, hi]: Range = DEFAULT_HUMIDITY): AirLevel {
    if (rh >= lo && rh <= hi) return 'good';
    return rh >= lo - 10 && rh <= hi + 10 ? 'fair' : 'poor';
}

export const AIR_COLORS: Record<AirLevel, string> = { good: '#2e8b57', fair: '#d4a017', poor: '#c0392b' };

/** Is a detector (motion, smoke) reporting? true/1/"true"/"on"/"alarm"; numbers above 0. */
export function sensorActive(v: StateValue | undefined): boolean {
    if (v === undefined || v === null) return false;
    if (typeof v === 'string') {
        const t = v.trim().toLowerCase();
        if (['alarm', 'fire', 'smoke', 'motion', 'on', 'true', 'detected', 'yes', 'ja'].includes(t)) return true;
        if (['', 'off', 'false', 'no', 'nein', 'ok', 'idle', 'clear'].includes(t)) return false;
        const n = Number(t);
        return Number.isFinite(n) && n > 0;
    }
    return normalizeValue(v) > 0;
}

/** A measured number, or undefined. */
export function numberOf(v: StateValue | undefined): number | undefined {
    if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
    if (typeof v === 'string' && v.trim() !== '') {
        const n = Number(v.replace(',', '.'));
        return Number.isFinite(n) ? n : undefined;
    }
    return undefined;
}
