import type { MenuItem } from './types';

/**
 * Household appliance widget (washing machine, dryer, dishwasher): whether it
 * runs, the remaining time, the end time, progress and program. Works with
 * what adapters offer: a status text (Home Connect, Miele, LG …), an on/off
 * datapoint or the power of a measuring plug, and a remaining time in
 * seconds, minutes, hours, "h:mm", [h, m] or as the end time.
 */

export type ApplianceType = 'washer' | 'dryer' | 'dishwasher' | 'other';
export type RemainingUnit = 'auto' | 's' | 'min' | 'h' | 'end';
export type AppliancePhase = 'off' | 'run' | 'pause' | 'wait' | 'done';

export const APPLIANCE_TYPES: Record<ApplianceType, { label: string; icon: string }> = {
    washer: { label: 'Waschmaschine', icon: '🫧' },
    dryer: { label: 'Trockner', icon: '🌀' },
    dishwasher: { label: 'Spülmaschine', icon: '🍽' },
    other: { label: 'Gerät', icon: '⚙️' },
};

export const PHASE_TEXT: Record<AppliancePhase, string> = {
    off: 'Aus',
    run: 'Läuft',
    pause: 'Pausiert',
    wait: 'Startet später',
    done: 'Fertig',
};

/** The last word of a status text ("BSH.Common.EnumType.OperationState.Run" → "run"). */
function statusWord(v: string): string {
    const s = v.trim().toLowerCase();
    const parts = s.split(/[.:/]/);
    return parts[parts.length - 1].replace(/[\s_-]+/g, '');
}

const DONE = /^(finished|finish|end|ended|done|complete|completed|fertig|ende|beendet|programmende|programended)$/;
const PAUSE = /^(pause|paused|pausiert|interrupted|unterbrochen|actionrequired|error|fehler|failure)$/;
const WAIT = /^(delayedstart|delayed|startverz(ö|oe)gerung|programmed|programmiert|waitingtostart|reserved|reservation)$/;
const OFF = /^(off|aus|inactive|inaktiv|idle|ready|bereit|standby|none|notconnected|disconnected|poweroff|0|false|)$/;

/**
 * Phase from the status datapoint. Numbers above `threshold` (default 5, for
 * the power of a measuring plug in W) or true count as running; texts are
 * matched by their last word. Without status the remaining time decides.
 */
export function appliancePhase(status: unknown, remainingSec: number | null, threshold = 5): AppliancePhase {
    if (status === undefined || status === null) return remainingSec && remainingSec > 0 ? 'run' : 'off';
    if (typeof status === 'boolean') return status ? 'run' : 'off';
    if (typeof status === 'number') return status > threshold ? 'run' : 'off';
    const text = String(status).trim();
    if (/^-?\d+([.,]\d+)?$/.test(text)) return Number(text.replace(',', '.')) > threshold ? 'run' : 'off';
    const w = statusWord(text);
    if (DONE.test(w)) return 'done';
    if (PAUSE.test(w)) return 'pause';
    if (WAIT.test(w)) return 'wait';
    if (OFF.test(w)) return 'off';
    return 'run';
}

/**
 * Remaining time in seconds from the remaining-time datapoint, or null if it
 * says nothing. `id` helps 'auto': Home Connect reports seconds.
 */
export function parseRemaining(v: unknown, unit: RemainingUnit = 'auto', now = Date.now(), id = ''): number | null {
    if (v === undefined || v === null || v === '') return null;
    // [h, m] (Miele)
    if (Array.isArray(v)) {
        const [h, m = 0, s = 0] = v.map(Number);
        return Number.isFinite(h) ? Math.max(0, h * 3600 + m * 60 + s) : null;
    }
    if (typeof v === 'string') {
        const t = v.trim();
        if (t.startsWith('[')) {
            try {
                return parseRemaining(JSON.parse(t), unit, now, id);
            } catch {
                return null;
            }
        }
        // h:mm or h:mm:ss
        const hm = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/.exec(t);
        if (hm) return Number(hm[1]) * 3600 + Number(hm[2]) * 60 + Number(hm[3] ?? 0);
        // ISO 8601 duration (PT1H23M)
        const iso = /^P(?:T)?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i.exec(t);
        if (iso && (iso[1] || iso[2] || iso[3])) return Number(iso[1] ?? 0) * 3600 + Number(iso[2] ?? 0) * 60 + Number(iso[3] ?? 0);
        // a date: the end time
        if (/^\d{4}-\d{2}-\d{2}T/.test(t)) {
            const end = Date.parse(t);
            return Number.isFinite(end) ? Math.max(0, Math.round((end - now) / 1000)) : null;
        }
        // "75 min", "1.5 h", "90"
        const m = /^(-?\d+(?:[.,]\d+)?)\s*(s|sek|sec|min|m|h|std)?\.?$/i.exec(t);
        if (!m) return null;
        const n = Number(m[1].replace(',', '.'));
        const u = m[2]?.toLowerCase();
        return parseRemaining(n, u ? (u.startsWith('s') && u !== 'std' ? 's' : u === 'h' || u === 'std' ? 'h' : 'min') : unit, now, id);
    }
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    let u = unit;
    if (u === 'auto') u = n > 1e9 ? 'end' : /BSH\.Common|homeconnect/i.test(id) ? 's' : 'min';
    switch (u) {
        case 'end': {
            const end = n > 1e11 ? n : n * 1000;
            return Math.max(0, Math.round((end - now) / 1000));
        }
        case 's':
            return Math.max(0, Math.round(n));
        case 'h':
            return Math.max(0, Math.round(n * 3600));
        default:
            return Math.max(0, Math.round(n * 60));
    }
}

/** "1:23 h", "45 min", "< 1 min". */
export function formatRemaining(sec: number): string {
    const min = Math.ceil(sec / 60);
    if (sec <= 0) return '0 min';
    if (min < 1) return '< 1 min';
    if (min < 60) return `${min} min`;
    return `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')} h`;
}

/** "14:35" – or "Mo 14:35" when it is not today. */
export function formatEnd(endMs: number, now = Date.now()): string {
    const d = new Date(endMs);
    const t = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    if (new Date(now).toDateString() === d.toDateString()) return t;
    return `${['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][d.getDay()]} ${t}`;
}

/** Progress 0…1 from a percent (0–100) or fraction (0–1) value. */
export function parseProgress(v: unknown): number | null {
    if (v === undefined || v === null || v === '') return null;
    const n = typeof v === 'number' ? v : Number(String(v).replace('%', '').replace(',', '.').trim());
    if (!Number.isFinite(n)) return null;
    return Math.min(1, Math.max(0, n > 1 ? n / 100 : n));
}

/** Program or phase text: the last word of enum ids ("…Program.Cotton" → "Cotton"). */
export function programText(v: unknown): string {
    if (v === undefined || v === null) return '';
    const s = String(v).trim();
    if (/^[A-Za-z]+(\.[A-Za-z0-9_]+){2,}$/.test(s)) return s.split('.').pop()!.replace(/_/g, ' ');
    return s;
}

export interface ApplianceView {
    phase: AppliancePhase;
    remaining: number | null;
    endsAt: number | null;
    progress: number | null;
    program: string;
}

/** Everything the tile shows, from the values of its datapoints. */
export function applianceView(
    i: Pick<MenuItem, 'remainingUnit' | 'remainingId' | 'runThreshold'>,
    vals: { status?: unknown; remaining?: unknown; progress?: unknown; program?: unknown },
    now = Date.now(),
): ApplianceView {
    const remaining = parseRemaining(vals.remaining, i.remainingUnit ?? 'auto', now, i.remainingId ?? '');
    const phase = appliancePhase(vals.status, remaining, i.runThreshold ?? 5);
    const active = phase === 'run' || phase === 'pause' || phase === 'wait';
    let progress = parseProgress(vals.progress);
    if (phase === 'done') progress = 1;
    return {
        phase,
        remaining: active ? remaining : null,
        endsAt: phase === 'run' && remaining !== null && remaining > 0 ? now + remaining * 1000 : null,
        progress: active || phase === 'done' ? progress : null,
        program: programText(vals.program),
    };
}
