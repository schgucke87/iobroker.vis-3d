import type { EnergyConfig, EnergyPoint, EnergyPointKind } from './types';

/** One datapoint's current value in the flow. */
export interface EnergyPart {
    id: string;
    kind: EnergyPointKind;
    name: string;
    icon?: string;
    /**
     * W with the flow's signs: pv produced, grid + = drawing, battery + = charging,
     * house / consumer used; undefined when unknown.
     */
    power?: number;
    /** battery: state of charge, %. */
    soc?: number;
}

/** Energy values in W (SoC in %, today in kWh); undefined when not configured or unknown. */
export interface EnergyValues {
    pv?: number;
    house?: number;
    soc?: number;
    /** + = charging, − = discharging. */
    battery?: number;
    /** + = drawing from the grid, − = feeding in. */
    grid?: number;
    /** The single datapoints (several PV systems, meters, batteries, consumers). */
    parts?: EnergyPart[];
    /** W: from this power on a line counts as flowing. */
    flowMin?: number;
}

/** Default: below 15 W a line of the flow counts as idle. */
export const FLOW_MIN = 15;

export function num(v: unknown): number | undefined {
    if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (typeof v === 'string' && v.trim() !== '') {
        const n = Number(v.replace(',', '.'));
        return Number.isFinite(n) ? n : undefined;
    }
    return undefined;
}

export const ENERGY_KINDS: { kind: EnergyPointKind; label: string; icon: string; color: string; hint: string }[] = [
    { kind: 'pv', label: 'PV-Anlage', icon: '☀', color: '#f2b705', hint: 'Erzeugung' },
    { kind: 'grid', label: 'Netz', icon: '⚡', color: '#8a94a6', hint: 'positiv = Bezug' },
    { kind: 'battery', label: 'Speicher', icon: '🔋', color: '#3bb273', hint: 'positiv = Laden' },
    { kind: 'house', label: 'Hausverbrauch', icon: '🏠', color: '#3d7be0', hint: 'Verbrauch des Hauses' },
    { kind: 'consumer', label: 'Verbraucher', icon: '🔌', color: '#9b6bd6', hint: 'Teil des Hausverbrauchs, z. B. Wallbox' },
];
export const energyKind = (k: EnergyPointKind) => ENERGY_KINDS.find(x => x.kind === k)!;

/** The power datapoints: the free list, or those of the single fields of older projects. */
export function energyPoints(c: EnergyConfig | undefined): EnergyPoint[] {
    if (!c) return [];
    if (c.points) return c.points;
    const out: EnergyPoint[] = [];
    if (c.pvPower) out.push({ id: 'pv', kind: 'pv', stateId: c.pvPower });
    if (c.gridPower) out.push({ id: 'grid', kind: 'grid', stateId: c.gridPower, invert: c.invertGrid || undefined });
    if (c.batteryPower || c.batterySoc) out.push({ id: 'battery', kind: 'battery', stateId: c.batteryPower, socId: c.batterySoc, invert: c.invertBattery || undefined });
    if (c.housePower) out.push({ id: 'house', kind: 'house', stateId: c.housePower });
    return out;
}

/** The configuration with the free list (the single fields of older projects moved into it). */
export function withPoints(c: EnergyConfig): EnergyConfig {
    const { pvPower: _a, housePower: _b, batterySoc: _c, batteryPower: _d, gridPower: _e, invertBattery: _f, invertGrid: _g, ...rest } = c;
    return { ...rest, points: energyPoints(c) };
}

/** Datapoint ids of an energy configuration. */
export function energyStateIds(c: EnergyConfig | undefined): string[] {
    if (!c) return [];
    return [...energyPoints(c).flatMap(p => [p.stateId, p.socId]), ...(c.meters ?? []).map(m => m.stateId)].filter((id): id is string => !!id);
}

/** State-of-charge datapoints (not device batteries for the system status). */
export const energySocIds = (c: EnergyConfig | undefined) => energyPoints(c).flatMap(p => (p.kind === 'battery' && p.socId ? [p.socId] : []));

/** Whether a kind has a power datapoint. */
export const energyHas = (c: EnergyConfig | undefined, kind: EnergyPointKind) => energyPoints(c).some(p => p.kind === kind && !!p.stateId);

/** Raw datapoint values → watts with the configured signs; totals per kind and the single parts. */
export function energyValues(c: EnergyConfig, raw: (id: string | undefined) => unknown): EnergyValues {
    const k = c.inKw ? 1000 : 1;
    const points = energyPoints(c);
    const parts: EnergyPart[] = points.map(p => {
        const n = p.stateId ? num(raw(p.stateId)) : undefined;
        return {
            id: p.id,
            kind: p.kind,
            name: p.name?.trim() || energyKind(p.kind).label,
            icon: p.icon,
            power: n === undefined ? undefined : n * k * (p.invert ? -1 : 1),
            soc: p.kind === 'battery' && p.socId ? num(raw(p.socId)) : undefined,
        };
    });
    // the sum of a kind; unknown while one of its datapoints is
    const sum = (kind: EnergyPointKind) => {
        const of = parts.filter(x => x.kind === kind && points.find(p => p.id === x.id)?.stateId);
        if (!of.length || of.some(x => x.power === undefined)) return undefined;
        return of.reduce((a, x) => a + x.power!, 0);
    };
    const socs = parts.filter(x => x.kind === 'battery' && x.soc !== undefined).map(x => x.soc!);
    const v: EnergyValues = {
        pv: sum('pv'),
        house: sum('house'),
        soc: socs.length ? socs.reduce((a, x) => a + x, 0) / socs.length : undefined,
        battery: sum('battery'),
        grid: sum('grid'),
        parts,
        flowMin: c.flowMin,
    };
    const hasGrid = energyHas(c, 'grid');
    const hasBattery = energyHas(c, 'battery');
    // one missing value of the balance PV + grid = house + battery can be worked out from the others
    if (v.house === undefined && v.pv !== undefined && v.grid !== undefined) v.house = Math.max(0, v.pv + v.grid - (v.battery ?? 0));
    if (v.grid === undefined && !hasGrid && v.pv !== undefined && v.house !== undefined && (!hasBattery || v.battery !== undefined)) v.grid = v.house + (v.battery ?? 0) - v.pv;
    return v;
}

/** "850 W", "4,2 kW". */
export function formatPower(w: number | undefined, signed = false): string {
    if (w === undefined) return '–';
    const a = Math.abs(w);
    const sign = signed && w < 0 ? '−' : '';
    if (a >= 1000) return `${sign}${(a / 1000).toFixed(a >= 10000 ? 0 : 1).replace('.', ',')} kW`;
    return `${sign}${Math.round(a)} W`;
}

export const hasEnergy = (c: EnergyConfig | undefined) => energyStateIds(c).length > 0;

/** Where the PV power goes right now (W, adding up to `pv`). */
export interface PvSplit {
    pv: number;
    house: number;
    battery: number;
    grid: number;
}

/** Splits the PV power into what the house uses, what charges the battery and what is fed in. */
export function pvSplit(v: EnergyValues): PvSplit | null {
    if (v.pv === undefined) return null;
    const pv = Math.max(0, v.pv);
    const grid = Math.min(pv, v.grid !== undefined && v.grid < 0 ? -v.grid : 0);
    const battery = Math.min(pv - grid, v.battery !== undefined && v.battery > 0 ? v.battery : 0);
    return { pv, house: pv - grid - battery, battery, grid };
}

/** Share of the house's consumption covered without the grid right now, % (undefined without house and grid power). */
export function autarky(v: EnergyValues): number | undefined {
    if (v.house === undefined || v.grid === undefined || v.house <= 0) return undefined;
    return Math.round(Math.max(0, Math.min(1, 1 - Math.max(0, v.grid) / v.house)) * 100);
}
