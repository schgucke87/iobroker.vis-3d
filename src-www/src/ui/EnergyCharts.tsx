/**
 * Energies from meter readings: today's values in the energy card, and an
 * evaluation window with bar charts per hour / day / month from the history
 * adapter, to compare several meters.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { EnergyConfig, EnergyMeter } from '../model/types';
import {
    bucketEnergies,
    canDeriveConsumption,
    consumptionOf,
    CONSUMPTION,
    CONSUMPTION_SLOT,
    counterAt,
    formatEnergy,
    meterFactor,
    periodOf,
    RANGES,
    seriesColor,
    toSamples,
    todayPeriod,
    type Period,
    type RangeKind,
    type Sample,
} from '../model/meters';
import { num } from '../model/energy';
import { getBackend, useConnection } from '../iobroker/connect';

interface Series {
    id: string;
    name: string;
    slot: number;
    /** CSS colour: the user's own or the palette slot. */
    color: string;
}

/** The series one can show: the derived consumption first, then the meters in palette order. */
function seriesOf(c: EnergyConfig): Series[] {
    const meters = (c.meters ?? []).filter(m => m.stateId).sort((a, b) => a.slot - b.slot);
    const list: Series[] = meters.map(m => ({ id: m.id, name: m.name || m.stateId, slot: m.slot, color: seriesColor(m.slot, m.color) }));
    if (canDeriveConsumption(c)) list.unshift({ id: CONSUMPTION, name: 'Verbrauch', slot: CONSUMPTION_SLOT, color: seriesColor(CONSUMPTION_SLOT, c.consumptionColor) });
    return list;
}

const HOUR = 3600000;

async function loadSamples(c: EnergyConfig, m: EnergyMeter, start: number, end: number, step: number): Promise<Sample[]> {
    const b = getBackend();
    if (!b?.getHistory) throw new Error('Diese Verbindung liefert keine Verlaufsdaten.');
    // from a while before the start: the history only stores changes, the counter at the start is the last one before
    const raw = await b.getHistory(m.stateId, { start: start - Math.max(step, 6 * HOUR), end, step, instance: c.historyInstance });
    return toSamples(raw, meterFactor(m));
}

// ---------------------------------------------------------------- today (energy card)

/** Counter at midnight per meter, read once per day (and again every 30 minutes, in case it was missing). */
const midnightCache = new Map<string, { day: number; at: number; val: number | undefined }>();

/** Today's energy per meter (live counter − counter at midnight) and the derived consumption, in kWh. */
export function useTodayEnergies(c: EnergyConfig | undefined): (Series & { kwh: number | undefined })[] {
    const meters = useMemo(() => (c?.meters ?? []).filter(m => m.stateId), [c?.meters]);
    const live = useConnection(s => s.values);
    const [, bump] = useState(0);
    const day = todayPeriod().start;
    useEffect(() => {
        let gone = false;
        const load = () => {
            const { start } = todayPeriod();
            for (const m of meters) {
                const key = `${m.stateId}|${c?.historyInstance ?? ''}`;
                const cached = midnightCache.get(key);
                if (cached && cached.day === start && (cached.val !== undefined || Date.now() - cached.at < 30 * 60000)) continue;
                midnightCache.set(key, { day: start, at: Date.now(), val: cached?.day === start ? cached.val : undefined });
                loadSamples(c!, m, start, start + HOUR, HOUR / 4)
                    .then(s => {
                        midnightCache.set(key, { day: start, at: Date.now(), val: counterAt(s, start, HOUR) });
                        if (!gone) bump(n => n + 1);
                    })
                    .catch(() => undefined);
            }
        };
        load();
        const t = setInterval(load, 5 * 60000);
        return () => {
            gone = true;
            clearInterval(t);
        };
    }, [meters, c, day]);
    if (!c) return [];
    const today = (m: EnergyMeter) => {
        const cur = num(live[m.stateId]?.val);
        const mid = midnightCache.get(`${m.stateId}|${c.historyInstance ?? ''}`);
        if (cur === undefined || mid?.day !== day || mid.val === undefined) return undefined;
        const now = cur * meterFactor(m);
        return now >= mid.val ? now - mid.val : now; // reset since midnight
    };
    const rows = seriesOf(c).map(s => {
        const m = meters.find(x => x.id === s.id);
        return { ...s, kwh: m ? today(m) : consumptionOf(meters, today) };
    });
    return rows;
}

/** "Heute" rows in the energy card. */
export function MeterToday({ config, onOpen }: { config: EnergyConfig; onOpen: () => void }) {
    const rows = useTodayEnergies(config);
    if (!rows.length) return null;
    return (
        <div className="meter-today">
            <div className="meter-today-head">
                <span>Heute</span>
                <button className="meter-open" onClick={onOpen} title="Verlauf als Diagramm">
                    📊 Auswertung
                </button>
            </div>
            {rows.map(r => (
                <div key={r.id} className="meter-row">
                    <span className="series-swatch" style={{ background: r.color }} />
                    <span className="meter-name">{r.name}</span>
                    <span className="meter-val">{formatEnergy(r.kwh)}</span>
                </div>
            ))}
        </div>
    );
}

// ---------------------------------------------------------------- evaluation window

const PREF = 'vis3d.energyCharts';
function loadPrefs(): { range: RangeKind; hidden: string[]; table: boolean } {
    try {
        const v = JSON.parse(localStorage.getItem(PREF) ?? '{}');
        return { range: RANGES.some(r => r.kind === v.range) ? v.range : 'week', hidden: Array.isArray(v.hidden) ? v.hidden : [], table: !!v.table };
    } catch {
        return { range: 'week', hidden: [], table: false };
    }
}

interface Loaded {
    key: string;
    energies: Record<string, (number | undefined)[]>;
    error?: string;
}

export function EnergyChartsDialog({ config, onClose }: { config: EnergyConfig; onClose: () => void }) {
    const initial = useMemo(loadPrefs, []);
    const [range, setRange] = useState<RangeKind>(initial.range);
    const [offset, setOffset] = useState(0);
    const [hidden, setHidden] = useState<string[]>(initial.hidden);
    const [table, setTable] = useState(initial.table);
    useEffect(() => {
        try {
            localStorage.setItem(PREF, JSON.stringify({ range, hidden, table }));
        } catch {
            /* storage blocked */
        }
    }, [range, hidden, table]);
    useEffect(() => {
        const close = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
        window.addEventListener('keydown', close);
        return () => window.removeEventListener('keydown', close);
    }, [onClose]);

    const period = useMemo(() => periodOf(range, new Date(), offset), [range, offset]);
    const all = useMemo(() => seriesOf(config), [config]);
    const shown = all.filter(s => !hidden.includes(s.id));
    const key = `${range}|${period.start}|${JSON.stringify(config.meters)}|${config.historyInstance ?? ''}`;
    const [data, setData] = useState<Loaded | null>(null);

    useEffect(() => {
        let gone = false;
        const meters = (config.meters ?? []).filter(m => m.stateId);
        Promise.all(meters.map(m => loadSamples(config, m, period.start, period.end, period.step)))
            .then(samples => {
                const energies: Loaded['energies'] = {};
                meters.forEach((m, i) => (energies[m.id] = bucketEnergies(samples[i], period.buckets, Date.now(), period.step)));
                if (canDeriveConsumption(config)) energies[CONSUMPTION] = period.buckets.map((_, b) => consumptionOf(meters, m => energies[m.id][b]));
                if (!gone) setData({ key, energies });
            })
            .catch(e => !gone && setData({ key, energies: {}, error: String((e as Error)?.message ?? e) }));
        return () => {
            gone = true;
        };
    }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

    const loading = data?.key !== key;
    const energies = loading ? null : data!.energies;
    const totals = shown.map(s => {
        const vals = energies?.[s.id] ?? [];
        const known = vals.filter((v): v is number => v !== undefined);
        return { ...s, total: known.length ? known.reduce((a, b) => a + b, 0) : undefined };
    });
    const empty = !!energies && !data?.error && shown.every(s => (energies[s.id] ?? []).every(v => v === undefined));

    return (
        <div className="modal-backdrop" onPointerDown={e => e.target === e.currentTarget && onClose()}>
            <div className="modal energy-charts" role="dialog" aria-label="Energie-Auswertung">
                <header>
                    <h2>📊 Energie-Auswertung</h2>
                    <button className="ai-close" onClick={onClose} title="Schließen">
                        ×
                    </button>
                </header>
                <div className="ec-controls">
                    <div className="ec-seg" role="tablist">
                        {RANGES.map(r => (
                            <button
                                key={r.kind}
                                className={r.kind === range ? 'active' : ''}
                                onClick={() => {
                                    setRange(r.kind);
                                    setOffset(0);
                                }}
                            >
                                {r.label}
                            </button>
                        ))}
                    </div>
                    <div className="ec-nav">
                        <button onClick={() => setOffset(o => o - 1)} title="Zurück">
                            ‹
                        </button>
                        <span className="ec-title">{period.title}</span>
                        <button onClick={() => setOffset(o => o + 1)} disabled={offset >= 0} title="Weiter">
                            ›
                        </button>
                        {offset !== 0 && <button onClick={() => setOffset(0)}>Aktuell</button>}
                    </div>
                    <label className="ec-table-toggle">
                        <input type="checkbox" checked={table} onChange={e => setTable(e.target.checked)} /> Tabelle
                    </label>
                </div>
                {/* series to compare: tap to show or hide; the totals of the period */}
                <div className="ec-series">
                    {all.map(s => {
                        const on = !hidden.includes(s.id);
                        const t = totals.find(x => x.id === s.id);
                        return (
                            <button
                                key={s.id}
                                className={`ec-chip ${on ? 'on' : ''}`}
                                aria-pressed={on}
                                onClick={() => setHidden(h => (on ? [...h, s.id] : h.filter(x => x !== s.id)))}
                                title={on ? 'Ausblenden' : 'Einblenden'}
                            >
                                <span className="series-swatch" style={{ background: on ? s.color : 'transparent', borderColor: s.color }} />
                                <span className="ec-chip-name">{s.name}</span>
                                {on && <b>{loading ? '…' : formatEnergy(t?.total)}</b>}
                            </button>
                        );
                    })}
                </div>
                {data?.error && !loading ? (
                    <div className="error">{data.error}</div>
                ) : loading ? (
                    <div className="loading">Lade Verlauf …</div>
                ) : empty ? (
                    <div className="ec-empty">
                        Keine Verlaufsdaten für diesen Zeitraum. Ist für die Zählerstände die Aufzeichnung im History-Adapter aktiviert
                        {config.historyInstance ? ` (${config.historyInstance})` : ''}?
                    </div>
                ) : table ? (
                    <EnergyTable period={period} series={shown} energies={energies!} />
                ) : (
                    <BarChart period={period} series={shown} energies={energies!} />
                )}
                {canDeriveConsumption(config) && <div className="hint-small ec-hint">Verbrauch = PV-Erzeugung + Netzbezug − Einspeisung (Speicherverluste nicht berücksichtigt).</div>}
            </div>
        </div>
    );
}

function EnergyTable({ period, series, energies }: { period: Period; series: Series[]; energies: Record<string, (number | undefined)[]> }) {
    return (
        <div className="ec-table-wrap">
            <table className="ec-table">
                <thead>
                    <tr>
                        <th>Zeitraum</th>
                        {series.map(s => (
                            <th key={s.id}>{s.name}</th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {period.buckets.map((b, i) => (
                        <tr key={b.start}>
                            <td>{b.title}</td>
                            {series.map(s => (
                                <td key={s.id}>{formatEnergy(energies[s.id]?.[i])}</td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}

/** A round step for the value axis (1, 2, 2.5, 5 × 10ⁿ). */
function niceStep(max: number, ticks = 4): number {
    const raw = max / ticks;
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    for (const m of [1, 2, 2.5, 5, 10]) if (raw <= m * p) return m * p;
    return 10 * p;
}

/** Grouped bars per hour / day / month; hover or tap a column for its values. */
function BarChart({ period, series, energies }: { period: Period; series: Series[]; energies: Record<string, (number | undefined)[]> }) {
    const box = useRef<HTMLDivElement>(null);
    const [width, setWidth] = useState(640);
    useLayoutEffect(() => {
        const el = box.current;
        if (!el) return;
        const ro = new ResizeObserver(() => setWidth(el.clientWidth));
        ro.observe(el);
        setWidth(el.clientWidth);
        return () => ro.disconnect();
    }, []);
    const [hover, setHover] = useState<number | null>(null);

    const n = period.buckets.length;
    const H = 240;
    const pad = { l: 46, r: 8, t: 22, b: 24 };
    const pw = Math.max(50, width - pad.l - pad.r);
    const ph = H - pad.t - pad.b;
    const max = Math.max(0.001, ...series.flatMap(s => (energies[s.id] ?? []).map(v => v ?? 0)));
    const step = niceStep(max);
    const top = Math.ceil(max / step) * step;
    const y = (v: number) => pad.t + ph - (v / top) * ph;
    const col = pw / n;
    const groupW = col * (series.length > 1 ? 0.84 : 0.7);
    const gap = series.length > 1 && groupW / series.length > 5 ? 2 : series.length > 1 ? 1 : 0;
    const barW = Math.max(1, (groupW - gap * (series.length - 1)) / Math.max(1, series.length));
    const labelEvery = Math.ceil(n / Math.max(1, Math.floor(pw / 28)));
    const ticks: number[] = [];
    for (let v = 0; v <= top + 1e-9; v += step) ticks.push(v);
    const unit = top >= 1000 ? 'MWh' : 'kWh';
    const fmtTick = (v: number) => (unit === 'MWh' ? v / 1000 : v).toLocaleString('de-DE', { maximumFractionDigits: 2 });

    const tip = hover !== null ? period.buckets[hover] : null;
    const tipLeft = hover !== null ? Math.min(Math.max(pad.l + col * hover + col / 2, 90), width - 90) : 0;

    return (
        <div className="ec-chart" ref={box} onPointerLeave={() => setHover(null)}>
            <svg width={width} height={H} role="img" aria-label={`Balkendiagramm ${period.title}`}>
                {ticks.map(t => (
                    <g key={t}>
                        <line x1={pad.l} x2={pad.l + pw} y1={y(t)} y2={y(t)} className={t === 0 ? 'ec-base' : 'ec-grid'} />
                        <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" className="ec-axis">
                            {fmtTick(t)}
                        </text>
                    </g>
                ))}
                <text x={pad.l - 6} y={10} textAnchor="end" className="ec-axis ec-unit">
                    {unit}
                </text>
                {hover !== null && <rect x={pad.l + col * hover} y={pad.t} width={col} height={ph} className="ec-hover" />}
                {period.buckets.map((b, i) => {
                    const x0 = pad.l + col * i + (col - groupW) / 2;
                    return (
                        <g key={b.start}>
                            {series.map((s, j) => {
                                const v = energies[s.id]?.[i];
                                if (v === undefined || v <= 0) return null;
                                const h = Math.max(1, (v / top) * ph);
                                const r = Math.min(4, barW / 2, h);
                                const x = x0 + j * (barW + gap);
                                const yt = pad.t + ph - h;
                                // rounded data end, square at the baseline
                                return (
                                    <path
                                        key={s.id}
                                        d={`M${x},${pad.t + ph}V${yt + r}Q${x},${yt} ${x + r},${yt}H${x + barW - r}Q${x + barW},${yt} ${x + barW},${yt + r}V${pad.t + ph}Z`}
                                        fill={s.color}
                                    />
                                );
                            })}
                            {i % labelEvery === 0 && (
                                <text x={pad.l + col * i + col / 2} y={H - 7} textAnchor="middle" className="ec-axis">
                                    {b.label}
                                </text>
                            )}
                            {/* hit area: the whole column */}
                            <rect x={pad.l + col * i} y={pad.t} width={col} height={ph + pad.b} fill="transparent" onPointerEnter={() => setHover(i)} onPointerDown={() => setHover(i)} />
                        </g>
                    );
                })}
            </svg>
            {tip && (
                <div className="ec-tip" style={{ left: tipLeft }}>
                    <div className="ec-tip-title">{tip.title}</div>
                    {series.every(s => energies[s.id]?.[hover!] === undefined) && <div className="ec-tip-none">noch keine Werte</div>}
                    {series.some(s => energies[s.id]?.[hover!] !== undefined) && series.map(s => (
                        <div key={s.id} className="ec-tip-row">
                            <span className="series-swatch" style={{ background: s.color }} />
                            <span>{s.name}</span>
                            <b>{formatEnergy(energies[s.id]?.[hover!])}</b>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
