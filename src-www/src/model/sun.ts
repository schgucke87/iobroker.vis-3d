/**
 * Position of the sun (after the formulas used by SunCalc / Astronomy
 * Answers), and the lighting that goes with it.
 */
const RAD = Math.PI / 180;
const DAY_MS = 86400000;
const J1970 = 2440588;
const J2000 = 2451545;
const OBLIQUITY = RAD * 23.4397;

const toDays = (date: Date) => date.getTime() / DAY_MS - 0.5 + J1970 - J2000;
const meanAnomaly = (d: number) => RAD * (357.5291 + 0.98560028 * d);
function eclipticLongitude(M: number) {
    const C = RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
    const P = RAD * 102.9372; // perihelion of the Earth
    return M + C + P + Math.PI;
}
/** Equatorial coordinates of an ecliptic longitude l and latitude b. */
const declination = (l: number, b = 0) => Math.asin(Math.sin(b) * Math.cos(OBLIQUITY) + Math.cos(b) * Math.sin(OBLIQUITY) * Math.sin(l));
const rightAscension = (l: number, b = 0) => Math.atan2(Math.sin(l) * Math.cos(OBLIQUITY) - Math.tan(b) * Math.sin(OBLIQUITY), Math.cos(l));
const siderealTime = (d: number, lw: number) => RAD * (280.16 + 360.9856235 * d) - lw;

export interface SunPosition {
    /** Height above the horizon in radians (negative at night). */
    altitude: number;
    /** Compass direction in radians, clockwise from north (0 = N, π/2 = E). */
    azimuth: number;
}

function horizontal(d: number, latitude: number, longitude: number, ra: number, dec: number): SunPosition {
    const lw = RAD * -longitude;
    const phi = RAD * latitude;
    const H = siderealTime(d, lw) - ra;
    const altitude = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
    // SunCalc's azimuth is measured from south, turn it into a compass bearing from north
    const fromSouth = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi));
    const azimuth = (fromSouth + Math.PI + 2 * Math.PI) % (2 * Math.PI);
    return { altitude, azimuth };
}

function sunCoords(d: number) {
    const L = eclipticLongitude(meanAnomaly(d));
    return { dec: declination(L), ra: rightAscension(L) };
}

export function sunPosition(date: Date, latitude: number, longitude: number): SunPosition {
    const d = toDays(date);
    const c = sunCoords(d);
    return horizontal(d, latitude, longitude, c.ra, c.dec);
}

/** Geocentric position of the moon (km for the distance). */
function moonCoords(d: number) {
    const L = RAD * (218.316 + 13.176396 * d); // mean longitude
    const M = RAD * (134.963 + 13.064993 * d); // mean anomaly
    const F = RAD * (93.272 + 13.22935 * d); // mean distance from the ascending node
    const l = L + RAD * 6.289 * Math.sin(M);
    const b = RAD * 5.128 * Math.sin(F);
    return { ra: rightAscension(l, b), dec: declination(l, b), dist: 385001 - 20905 * Math.cos(M) };
}

export function moonPosition(date: Date, latitude: number, longitude: number): SunPosition {
    const d = toDays(date);
    const c = moonCoords(d);
    return horizontal(d, latitude, longitude, c.ra, c.dec);
}

export interface MoonPhase {
    /** Lit part of the disc, 0 (new moon) … 1 (full moon). */
    fraction: number;
    /** 0 = new moon, 0.25 first quarter, 0.5 full moon, 0.75 last quarter. */
    phase: number;
    /** Angle between sun and moon as seen from the earth (elongation), radians. */
    elongation: number;
    waxing: boolean;
}

export function moonPhase(date: Date): MoonPhase {
    const d = toDays(date);
    const s = sunCoords(d);
    const m = moonCoords(d);
    const SUN_DIST = 149598000;
    const phi = Math.acos(Math.sin(s.dec) * Math.sin(m.dec) + Math.cos(s.dec) * Math.cos(m.dec) * Math.cos(s.ra - m.ra));
    const inc = Math.atan2(SUN_DIST * Math.sin(phi), m.dist - SUN_DIST * Math.cos(phi));
    const angle = Math.atan2(Math.cos(s.dec) * Math.sin(s.ra - m.ra), Math.sin(s.dec) * Math.cos(m.dec) - Math.cos(s.dec) * Math.sin(m.dec) * Math.cos(s.ra - m.ra));
    const sign = angle < 0 ? -1 : 1;
    return { fraction: (1 + Math.cos(inc)) / 2, phase: 0.5 + (0.5 * inc * sign) / Math.PI, elongation: phi, waxing: angle < 0 };
}

const PHASE_NAMES = ['Neumond', 'Zunehmende Sichel', 'Erstes Viertel', 'Zunehmender Mond', 'Vollmond', 'Abnehmender Mond', 'Letztes Viertel', 'Abnehmende Sichel'];
export function moonPhaseName(p: MoonPhase): string {
    return PHASE_NAMES[Math.round(p.phase * 8) % 8];
}

/**
 * Direction towards the sun in scene coordinates. `northAngle` is where north
 * points in the floor plan, in degrees clockwise from the plan's "up" (−Z):
 * 0 = north is up, 90 = north is to the right.
 */
export function sunDirection(sun: SunPosition, northAngle = 0): [number, number, number] {
    // compass bearing → bearing in the plan, clockwise from the plan's "up"
    const az = sun.azimuth + northAngle * RAD;
    const c = Math.cos(sun.altitude);
    return [Math.sin(az) * c, Math.sin(sun.altitude), -Math.cos(az) * c];
}

export interface DaylightSetup {
    hemiSky: string;
    hemiGround: string;
    hemi: number;
    sunColor: string;
    sun: number;
    /** 0 = night sky, 1 = full daylight sky. */
    day: number;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

function mixHex(a: string, b: string, t: number): string {
    const pa = [1, 3, 5].map(i => parseInt(a.slice(i, i + 2), 16));
    const pb = [1, 3, 5].map(i => parseInt(b.slice(i, i + 2), 16));
    return '#' + pa.map((v, i) => Math.round(lerp(v, pb[i], t)).toString(16).padStart(2, '0')).join('');
}

/**
 * Lighting for a sun altitude: night below −6° (civil twilight), warm low sun
 * up to ~10°, full daylight above.
 */
export function daylight(altitude: number): DaylightSetup {
    const deg = altitude / RAD;
    const night = { hemiSky: '#2a3656', hemiGround: '#151820', hemi: 0.35, sunColor: '#9fb3ff', sun: 0.0 };
    const dusk = { hemiSky: '#ffd7b0', hemiGround: '#6d5a58', hemi: 0.8, sunColor: '#ff9a5a', sun: 1.3 };
    const day = { hemiSky: '#dbe9ff', hemiGround: '#b8b0a0', hemi: 1.3, sunColor: '#fff6e8', sun: 1.9 };
    const mix = (a: typeof night, b: typeof night, t: number) => ({
        hemiSky: mixHex(a.hemiSky, b.hemiSky, t),
        hemiGround: mixHex(a.hemiGround, b.hemiGround, t),
        hemi: lerp(a.hemi, b.hemi, t),
        sunColor: mixHex(a.sunColor, b.sunColor, t),
        sun: lerp(a.sun, b.sun, t),
    });
    if (deg <= -6) return { ...night, day: 0 };
    if (deg <= 2) return { ...mix(night, dusk, clamp01((deg + 6) / 8)), day: clamp01((deg + 6) / 8) };
    if (deg <= 12) return { ...mix(dusk, day, clamp01((deg - 2) / 10)), day: 1 };
    return { ...day, day: 1 };
}

/** Somewhere in the middle of Germany, if ioBroker has no location configured. */
export const DEFAULT_LOCATION = { latitude: 51.0, longitude: 10.0 };

const PHASE_ICONS = ['🌑', '🌒', '🌓', '🌔', '🌕', '🌖', '🌗', '🌘'];
export function moonPhaseIcon(p: MoonPhase): string {
    return PHASE_ICONS[Math.round(p.phase * 8) % 8];
}
