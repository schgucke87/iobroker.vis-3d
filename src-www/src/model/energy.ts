import type { EnergyConfig } from './types';

/** Energy values in W (SoC in %, today in kWh); undefined when not configured or unknown. */
export interface EnergyValues {
    pv?: number;
    house?: number;
    soc?: number;
    /** + = charging, − = discharging. */
    battery?: number;
    /** + = drawing from the grid, − = feeding in. */
    grid?: number;
}

export function num(v: unknown): number | undefined {
    if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (typeof v === 'string' && v.trim() !== '') {
        const n = Number(v.replace(',', '.'));
        return Number.isFinite(n) ? n : undefined;
    }
    return undefined;
}

/** Datapoint ids of an energy configuration. */
export function energyStateIds(c: EnergyConfig | undefined): string[] {
    if (!c) return [];
    return [c.pvPower, c.housePower, c.batterySoc, c.batteryPower, c.gridPower, ...(c.meters ?? []).map(m => m.stateId)].filter(
        (id): id is string => !!id,
    );
}

/** Raw datapoint values → watts with the configured signs. */
export function energyValues(c: EnergyConfig, raw: (id: string | undefined) => unknown): EnergyValues {
    const k = c.inKw ? 1000 : 1;
    const power = (id: string | undefined, invert = false) => {
        const n = num(raw(id));
        return n === undefined ? undefined : n * k * (invert ? -1 : 1);
    };
    const v: EnergyValues = {
        pv: power(c.pvPower),
        house: power(c.housePower),
        soc: num(raw(c.batterySoc)),
        battery: power(c.batteryPower, c.invertBattery),
        grid: power(c.gridPower, c.invertGrid),
    };
    // one missing value of the balance PV + grid = house + battery can be worked out from the others
    if (v.house === undefined && v.pv !== undefined && v.grid !== undefined) v.house = Math.max(0, v.pv + v.grid - (v.battery ?? 0));
    if (v.grid === undefined && v.pv !== undefined && v.house !== undefined && c.gridPower === undefined && (c.batteryPower === undefined || v.battery !== undefined))
        v.grid = v.house + (v.battery ?? 0) - v.pv;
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
