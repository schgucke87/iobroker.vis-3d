import type { MenuItem } from './types';

/**
 * The door and blind widgets: what their datapoints say. Same conventions as the
 * doors and windows of the 3D view (ioBroker switch.lock: true = unlocked; a shutter:
 * 0 = closed, 100 = open – both can be inverted).
 */

const truthy = (v: unknown) => (typeof v === 'string' ? v === 'true' || v === '1' || v.toLowerCase() === 'on' : !!v);
const known = (v: unknown) => v !== undefined && v !== null && v !== '';

/** Values written to lock / unlock. */
export const doorLockValues = (i: Pick<MenuItem, 'lockInvert'>): { lock: boolean; unlock: boolean } => (i.lockInvert ? { lock: true, unlock: false } : { lock: false, unlock: true });

export interface DoorState {
    /** undefined while unknown or without lock datapoint */
    locked?: boolean;
    /** undefined while unknown or without contact */
    open?: boolean;
    /** what the tile says */
    text: string;
    /** look: secure (locked and shut), unlocked, open, unknown */
    tone: 'locked' | 'unlocked' | 'open' | 'unknown';
}

export function doorState(i: Pick<MenuItem, 'lockId' | 'lockInvert' | 'contactId' | 'contactInvert'>, lockVal: unknown, contactVal: unknown): DoorState {
    const locked = i.lockId && known(lockVal) ? truthy(lockVal) === !!i.lockInvert : undefined;
    const open = i.contactId && known(contactVal) ? truthy(contactVal) !== !!i.contactInvert : undefined;
    if (open) return { locked, open, text: 'Offen', tone: 'open' };
    if (locked === true) return { locked, open, text: 'Verriegelt', tone: 'locked' };
    if (locked === false) return { locked, open, text: open === false ? 'Zu · entriegelt' : 'Entriegelt', tone: 'unlocked' };
    if (open === false) return { locked, open, text: 'Zu', tone: 'locked' };
    return { locked, open, text: '–', tone: 'unknown' };
}

/** Values of a blind's position datapoint for open and closed, and its range. */
export function blindRange(i: Pick<MenuItem, 'blindInvert' | 'blindMax'>): { open: number; closed: number; max: number } {
    const max = i.blindMax || 100;
    return i.blindInvert ? { open: 0, closed: max, max } : { open: max, closed: 0, max };
}

/** How far a blind is closed, 0 (open) – 100 (closed); undefined while unknown. */
export function blindClosedPct(i: Pick<MenuItem, 'blindInvert' | 'blindMax'>, v: unknown): number | undefined {
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v.replace(',', '.')) : NaN;
    if (!Number.isFinite(n)) return undefined;
    const { max } = blindRange(i);
    const pct = Math.min(100, Math.max(0, (n / max) * 100));
    return Math.round(i.blindInvert ? pct : 100 - pct);
}

/** The datapoint value for a blind closed `pct` percent. */
export function blindValueFor(i: Pick<MenuItem, 'blindInvert' | 'blindMax'>, closedPct: number): number {
    const { max } = blindRange(i);
    const pct = Math.min(100, Math.max(0, closedPct));
    const v = ((i.blindInvert ? pct : 100 - pct) / 100) * max;
    return Math.round(v * 100) / 100;
}

/** "Offen", "Zu", "60 % zu" */
export function blindText(closedPct: number | undefined): string {
    if (closedPct === undefined) return '–';
    if (closedPct <= 2) return 'Offen';
    if (closedPct >= 98) return 'Zu';
    return `${closedPct} % zu`;
}

/** Slats: how far closed (0 = open/horizontal, 100 = closed); the value to write. */
export const tiltClosedPct = (i: Pick<MenuItem, 'tiltInvert'>, v: unknown) => {
    const n = typeof v === 'number' ? v : Number(v);
    if (!Number.isFinite(n)) return undefined;
    const pct = Math.min(100, Math.max(0, n));
    return Math.round(i.tiltInvert ? pct : 100 - pct);
};
export const tiltValueFor = (i: Pick<MenuItem, 'tiltInvert'>, closedPct: number) => Math.round(i.tiltInvert ? closedPct : 100 - closedPct);
