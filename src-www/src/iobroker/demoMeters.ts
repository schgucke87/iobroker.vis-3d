/**
 * Simulated energy meters for the demo: counters built from an hourly profile
 * (PV with seasons and cloudy days, household with morning/evening peaks, a
 * heat pump in winter), so the charts have a few years of plausible history.
 */
const H = 3600000;
/** The meters start counting here. */
const EPOCH = new Date(2024, 0, 1).getTime();

export const DEMO_METERS = {
    pv: 'demo.0.energie.zaehler_pv',
    import: 'demo.0.energie.zaehler_bezug',
    export: 'demo.0.energie.zaehler_einspeisung',
    heatpump: 'demo.0.energie.zaehler_waermepumpe',
} as const;

/** Deterministic noise 0…1 per integer. */
function hash(n: number): number {
    const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
    return x - Math.floor(x);
}

/** kWh of each meter in the hour starting at `t`. */
function hour(t: number): { pv: number; import: number; export: number; heatpump: number } {
    const d = new Date(t);
    const doy = Math.floor((t - new Date(d.getFullYear(), 0, 1).getTime()) / (24 * H));
    const summer = 0.5 - 0.5 * Math.cos(((doy - 10) / 365) * 2 * Math.PI); // 0 in winter, 1 in summer
    const h = d.getHours() + 0.5;
    const dayLen = 8 + 8 * summer;
    const rise = 13 - dayLen / 2;
    const sun = h > rise && h < rise + dayLen ? Math.sin(((h - rise) / dayLen) * Math.PI) : 0;
    const clouds = 0.25 + 0.75 * hash(Math.floor(t / (24 * H)));
    const pv = 8.5 * (0.25 + 0.75 * summer) * sun * clouds;
    const heatpump = (1 - summer) * (0.6 + 0.5 * hash(Math.floor(t / H))) + 0.12; // also warm water
    const peaks = (h > 6 && h < 9 ? 0.6 : 0) + (h > 17 && h < 22 ? 0.9 : 0);
    const house = 0.28 + peaks * (0.7 + 0.6 * hash(Math.floor(t / H) + 7)) + heatpump;
    // what PV does not cover comes from the grid, the surplus goes to it (PV + import − export = house)
    const net = house - pv;
    return { pv, heatpump, import: Math.max(0, net), export: Math.max(0, -net) };
}

const cumulative: { pv: number; import: number; export: number; heatpump: number }[] = [{ pv: 0, import: 0, export: 0, heatpump: 0 }];

/** Counter (kWh) of a meter at time t. */
export function demoCounter(kind: keyof typeof DEMO_METERS, t: number): number {
    if (t <= EPOCH) return 0;
    const hours = Math.floor((t - EPOCH) / H);
    while (cumulative.length <= hours + 1) {
        const i = cumulative.length - 1;
        const e = hour(EPOCH + i * H);
        const c = cumulative[i];
        cumulative.push({ pv: c.pv + e.pv, import: c.import + e.import, export: c.export + e.export, heatpump: c.heatpump + e.heatpump });
    }
    const part = (t - EPOCH - hours * H) / H;
    return cumulative[hours][kind] + (cumulative[hours + 1][kind] - cumulative[hours][kind]) * part;
}

/** Meter kind of a demo datapoint id. */
export const demoMeterKind = (id: string) => (Object.keys(DEMO_METERS) as (keyof typeof DEMO_METERS)[]).find(k => DEMO_METERS[k] === id);

/** Like the history adapter with aggregate "max": one value per step, plus the value before the start. */
export function demoMeterHistory(id: string, start: number, end: number, step: number): { ts: number; val: number }[] {
    const kind = demoMeterKind(id);
    if (!kind) return [];
    const out: { ts: number; val: number }[] = [];
    const now = Date.now();
    const scale = kind === 'heatpump' ? 1000 : 1; // the heat pump meter counts in Wh
    for (let t = start - step; t < Math.min(end, now); t += step) {
        const at = Math.min(t + step, now);
        out.push({ ts: at, val: Math.round(demoCounter(kind, at) * scale * 1000) / 1000 });
    }
    return out;
}
