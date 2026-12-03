/**
 * Energy meters (Zählerstände): counters that only grow, e.g. the PV
 * production or the grid meter's import and export registers. The energy of
 * a period is the counter at its end minus the counter at its start; the
 * history adapter delivers the counters of the past.
 */
import type { EnergyConfig, EnergyMeter, MeterKind } from './types';
import { num } from './energy';

export const METER_KINDS: { kind: MeterKind; label: string }[] = [
    { kind: 'pv', label: 'PV-Erzeugung' },
    { kind: 'import', label: 'Netzbezug' },
    { kind: 'export', label: 'Einspeisung' },
    { kind: 'other', label: 'Sonstiger Zähler' },
];

/** Colour slots of the chart palette (CSS --series-N); slot 1 is the derived consumption. */
export const CONSUMPTION_SLOT = 1;
export const SERIES_SLOTS = 8;

/** The palette colours of the slots (light theme), for colour pickers; the view uses the CSS variables. */
export const SERIES_HEX = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];

/** Colour of a series: the user's own, else the palette slot (follows light/dark mode). */
export const seriesColor = (slot: number, own?: string) => own || `var(--series-${slot})`;

/** The id of the derived consumption series (PV + import − export). */
export const CONSUMPTION = 'consumption';

export const meterFactor = (m: EnergyMeter) => (m.unit === 'Wh' ? 0.001 : 1);

/** The first colour slot no meter uses yet (2…8), so a meter keeps its colour when others come and go. */
export function freeSlot(meters: EnergyMeter[]): number {
    for (let s = 2; s <= SERIES_SLOTS; s++) if (!meters.some(m => m.slot === s)) return s;
    return 2 + (meters.length % (SERIES_SLOTS - 1));
}

/** Can the household consumption be worked out (PV + import − export)? Needs at least an import meter. */
export function canDeriveConsumption(c: EnergyConfig | undefined): boolean {
    return !!c?.meters?.some(m => m.kind === 'import' && m.stateId);
}

/** Consumption from the meters' energies of one period (kWh); undefined while a part is unknown. */
export function consumptionOf(meters: EnergyMeter[], energy: (m: EnergyMeter) => number | undefined): number | undefined {
    let sum = 0;
    let any = false;
    for (const m of meters) {
        if (m.kind === 'other' || !m.stateId) continue;
        const e = energy(m);
        if (e === undefined) return undefined;
        sum += m.kind === 'export' ? -e : e;
        if (m.kind === 'import') any = true;
    }
    return any ? Math.max(0, sum) : undefined;
}

// ---------------------------------------------------------------- periods

export type RangeKind = 'day' | 'week' | 'month' | 'year';

export const RANGES: { kind: RangeKind; label: string }[] = [
    { kind: 'day', label: 'Tag' },
    { kind: 'week', label: 'Woche' },
    { kind: 'month', label: 'Monat' },
    { kind: 'year', label: 'Jahr' },
];

export interface Bucket {
    start: number;
    end: number;
    /** Short axis label: "14", "Mo", "3", "Mär". */
    label: string;
    /** Long label for the tooltip and the table. */
    title: string;
}

export interface Period {
    kind: RangeKind;
    start: number;
    end: number;
    title: string;
    buckets: Bucket[];
    /** Step of the history query (ms): fine enough for the bucket borders. */
    step: number;
}

const DAY = 86400000;
const HOUR = 3600000;
const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
const MONTHS_LONG = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const dmy = (d: Date) => `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`;

/**
 * The period of the given kind that contains `anchor`, `offset` periods back (-1) or ahead (+1),
 * split into its bars: hours of a day, days of a week or month, months of a year (local time).
 */
export function periodOf(kind: RangeKind, anchor: Date, offset = 0): Period {
    const buckets: Bucket[] = [];
    if (kind === 'day') {
        const d = startOfDay(anchor);
        d.setDate(d.getDate() + offset);
        for (let h = 0; h < 24; h++) {
            const s = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h);
            const e = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h + 1);
            buckets.push({ start: +s, end: +e, label: String(h), title: `${dmy(d)}, ${h}–${h + 1} Uhr` });
        }
        const today = startOfDay(new Date());
        const title = +d === +today ? `Heute, ${dmy(d)}` : `${WEEKDAYS[d.getDay()]}, ${dmy(d)}`;
        return { kind, start: buckets[0].start, end: buckets[23].end, title, buckets, step: HOUR / 4 };
    }
    if (kind === 'week') {
        const d = startOfDay(anchor);
        d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + offset * 7); // Monday
        for (let i = 0; i < 7; i++) {
            const s = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i);
            const e = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i + 1);
            buckets.push({ start: +s, end: +e, label: WEEKDAYS[s.getDay()], title: `${WEEKDAYS[s.getDay()]}, ${dmy(s)}` });
        }
        const last = new Date(buckets[6].start);
        return { kind, start: buckets[0].start, end: buckets[6].end, title: `${dmy(d)} – ${dmy(last)}`, buckets, step: HOUR };
    }
    if (kind === 'month') {
        const y = anchor.getFullYear();
        const m = anchor.getMonth() + offset;
        const first = new Date(y, m, 1);
        const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
        for (let i = 1; i <= days; i++) {
            const s = new Date(first.getFullYear(), first.getMonth(), i);
            const e = new Date(first.getFullYear(), first.getMonth(), i + 1);
            buckets.push({ start: +s, end: +e, label: String(i), title: `${WEEKDAYS[s.getDay()]}, ${dmy(s)}` });
        }
        return { kind, start: buckets[0].start, end: buckets[days - 1].end, title: `${MONTHS_LONG[first.getMonth()]} ${first.getFullYear()}`, buckets, step: 2 * HOUR };
    }
    const y = anchor.getFullYear() + offset;
    for (let i = 0; i < 12; i++) {
        const s = new Date(y, i, 1);
        const e = new Date(y, i + 1, 1);
        buckets.push({ start: +s, end: +e, label: MONTHS[i], title: `${MONTHS_LONG[i]} ${y}` });
    }
    return { kind, start: buckets[0].start, end: buckets[11].end, title: String(y), buckets, step: DAY / 2 };
}

/** Since midnight today. */
export function todayPeriod(now = new Date()): { start: number; end: number } {
    return { start: +startOfDay(now), end: +now };
}

// ---------------------------------------------------------------- counters → energies

export interface Sample {
    ts: number;
    val: number;
}

/** History values as numbers (in kWh), sorted by time; unusable entries dropped. */
export function toSamples(raw: { ts: number; val: unknown }[], factor = 1): Sample[] {
    const out: Sample[] = [];
    for (const r of raw) {
        const v = num(r.val);
        if (v !== undefined && Number.isFinite(r.ts)) out.push({ ts: r.ts, val: v * factor });
    }
    return out.sort((a, b) => a.ts - b.ts);
}

/**
 * The counter at a moment: the last sample at or before it. Before the first
 * sample the counter is unknown (undefined) – unless the first sample comes
 * within `grace` ms after the moment (the history only stores changes).
 */
export function counterAt(samples: Sample[], t: number, grace = 0): number | undefined {
    let lo = 0;
    let hi = samples.length - 1;
    let found = -1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (samples[mid].ts <= t) {
            found = mid;
            lo = mid + 1;
        } else hi = mid - 1;
    }
    if (found >= 0) return samples[found].val;
    return samples.length && samples[0].ts - t <= grace ? samples[0].val : undefined;
}

/**
 * Energy of each bucket from counter samples: counter at the end minus at the start.
 * A counter that went down (meter replaced, reset) counts from its new value.
 * Buckets in the future, or before the first sample, are undefined.
 * `now`: the running bucket ends at the latest sample.
 */
export function bucketEnergies(samples: Sample[], buckets: { start: number; end: number }[], now = Date.now(), grace = 0): (number | undefined)[] {
    return buckets.map(b => {
        if (b.start >= now) return undefined;
        const a = counterAt(samples, b.start, grace);
        const e = counterAt(samples, Math.min(b.end, now), grace);
        if (a === undefined || e === undefined) return undefined;
        // a reset inside the bucket: the part after it
        let sum = 0;
        let prev = a;
        for (const s of samples) {
            if (s.ts <= b.start) continue;
            if (s.ts > Math.min(b.end, now)) break;
            sum += s.val >= prev ? s.val - prev : s.val;
            prev = s.val;
        }
        return Math.max(0, sum);
    });
}

/** "12,4 kWh", "860 Wh", "1,23 MWh". */
export function formatEnergy(kwh: number | undefined): string {
    if (kwh === undefined) return '–';
    const a = Math.abs(kwh);
    if (a >= 1000) return `${(kwh / 1000).toFixed(2).replace('.', ',')} MWh`;
    if (a < 1) return `${Math.round(kwh * 1000)} Wh`;
    return `${kwh.toFixed(a >= 100 ? 0 : 1).replace('.', ',')} kWh`;
}

/** Datapoint ids of the meters (for the live values). */
export const meterStateIds = (c: EnergyConfig | undefined) => (c?.meters ?? []).map(m => m.stateId).filter((id): id is string => !!id);
