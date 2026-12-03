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

/** Room temperature in °C: 19–23 comfortable, 17–19 and 23–26 still acceptable, colder or warmer poor. */
export function temperatureLevel(t: number): AirLevel {
    if (t >= 19 && t <= 23) return 'good';
    return t >= 17 && t <= 26 ? 'fair' : 'poor';
}

/** Relative humidity in %: 40–60 comfortable, 30–40 and 60–70 still acceptable, drier or damper (mould) poor. */
export function humidityLevel(rh: number): AirLevel {
    if (rh >= 40 && rh <= 60) return 'good';
    return rh >= 30 && rh <= 70 ? 'fair' : 'poor';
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
