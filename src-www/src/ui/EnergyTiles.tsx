import { useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useEditor } from '../model/store';
import { projectStyle } from '../model/style';
import type { MenuItem, Project } from '../model/types';
import { autarky, energyHas, formatPower, hasEnergy, pvSplit } from '../model/energy';
import { formatEnergy } from '../model/meters';
import { pvLayout } from '../geometry/roofFeatures';
import { useEnergy } from '../iobroker/connect';
import { getBackend } from '../iobroker/connect';
import { EnergyFlow } from './Energy';
import { EnergyChartsDialog, useTodayEnergies } from './EnergyCharts';

const IDLE = 15; // W: below this the PV system counts as idle

/** Peak power of the PV arrays drawn on the roofs, kWp (0: none drawn). */
export function drawnPvPeak(p: Project): number {
    let kwp = 0;
    for (const f of p.floors) for (const rf of f.roof?.features ?? []) if (rf.type === 'pv') kwp += pvLayout(rf).kwp;
    return kwp;
}

/** The energy settings, the current values and the charts dialog shared by both tiles. */
function useEnergyTile(live: boolean) {
    const config = useEditor(s => projectStyle(s.project).energy);
    const v = useEnergy(config);
    const today = useTodayEnergies(config);
    const [charts, setCharts] = useState(false);
    const canChart = live && !!config?.meters?.some(m => m.stateId) && !!getBackend()?.getHistory;
    const dialog = charts && config && createPortal(<EnergyChartsDialog config={config} onClose={() => setCharts(false)} />, document.body);
    return { config, v, today, canChart, open: () => canChart && setCharts(true), dialog };
}

const notSetUp = (icon: string, label: string, what: string) => (
    <div className="menu-item mi-energy mi-energy-empty">
        <span className="mi-energy-icon">{icon}</span>
        <span className="mi-label">{label}</span>
        <span className="mi-energy-hint">{what} unter Gestaltung → Energiefluss einrichten</span>
    </div>
);

/** Energy flow widget: the flow picture of the 3D view's energy card, today's energies below when tall enough. */
export function EnergyFlowTile({ item: i, live }: { item: MenuItem; live: boolean }) {
    const { config, v, today, canChart, open, dialog } = useEnergyTile(live);
    if (!config || !v || !hasEnergy(config)) return notSetUp(i.icon || '⚡', i.label, 'Leistungen');
    const flow = [v.pv, v.house, v.grid, v.battery, v.soc].some(x => x !== undefined);
    // today's energies beside the flow on wide tiles, below it on tall ones
    const rows = today.filter(r => r.kwh !== undefined);
    const side = i.w >= 5 && i.h >= 2;
    const below = !side && i.h >= 4;
    const showToday = (side || below || !flow) && rows.length > 0;
    return (
        <div className={`menu-item mi-energy mi-flow${side ? ' side' : ''}${canChart ? ' clickable' : ''}`} onClick={open} title={canChart ? 'Verlauf als Diagramm' : undefined}>
            {i.h >= 2 && (
                <span className="mi-energy-head">
                    {i.icon || '⚡'} {i.label}
                    {canChart && <span className="mi-energy-more">📊</span>}
                </span>
            )}
            <div className="mi-flow-body">
                {flow && (
                    <div className="mi-flow-pic">
                        <EnergyFlow v={v} fit />
                    </div>
                )}
                {showToday && (
                    <div className="mi-flow-today">
                        <span className="mi-flow-today-head">Heute</span>
                        {rows.map(r => (
                            <div key={r.id} className="meter-row">
                                <span className="series-swatch" style={{ background: r.color }} />
                                <span className="meter-name">{r.name}</span>
                                <span className="meter-val">{formatEnergy(r.kwh)}</span>
                            </div>
                        ))}
                    </div>
                )}
            </div>
            {dialog}
        </div>
    );
}

const SPLIT = [
    { k: 'house', name: 'Haus', color: '#3d7be0' },
    { k: 'battery', name: 'Akku', color: '#3bb273' },
    { k: 'grid', name: 'Netz', color: '#8a94a6' },
] as const;

/** PV widget: current power (against the peak), where it goes, today's yield and the autarky. */
export function PvTile({ item: i, live }: { item: MenuItem; live: boolean }) {
    const { config, v, today, canChart, open, dialog } = useEnergyTile(live);
    const drawn = useEditor(s => drawnPvPeak(s.project));
    if (!config || !energyHas(config, 'pv') || !v) return notSetUp(i.icon || '☀️', i.label, 'PV-Leistung');
    const split = pvSplit(v);
    const pv = split?.pv;
    const peak = (i.pvPeak ?? drawn) * 1000;
    const pvIds = new Set((config.meters ?? []).filter(m => m.kind === 'pv').map(m => m.id));
    const yieldRows = today.filter(r => pvIds.has(r.id) && r.kwh !== undefined);
    const yieldKwh = yieldRows.length ? yieldRows.reduce((a, r) => a + (r.kwh ?? 0), 0) : undefined;
    const aut = autarky(v);
    const idle = pv === undefined || pv < IDLE;
    const size = i.h >= 2 ? (i.w >= 3 ? 'large' : 'medium') : i.w >= 2 ? 'wide' : 'small';
    const share = peak > 0 && pv !== undefined ? Math.min(1, pv / peak) : undefined;
    return (
        <div
            className={`menu-item mi-energy mi-pv ${size}${idle ? ' idle' : ''}${canChart ? ' clickable' : ''}`}
            style={(i.color ? { '--accent-item': i.color } : {}) as CSSProperties}
            onClick={open}
            title={canChart ? 'Verlauf als Diagramm' : undefined}
        >
            {size !== 'small' && size !== 'wide' && (
                <span className="mi-energy-head">
                    {i.icon || '☀️'} {i.label}
                    {canChart && <span className="mi-energy-more">📊</span>}
                </span>
            )}
            <div className="mi-pv-now">
                <span className={`mi-pv-sun${idle ? '' : ' on'}`} aria-hidden>
                    {idle ? '🌙' : i.icon || '☀️'}
                </span>
                <div className="mi-pv-main">
                    <span className="mi-pv-power">{formatPower(pv)}</span>
                    <span className="mi-pv-sub">
                        {idle
                            ? 'keine Erzeugung'
                            : share !== undefined && size !== 'small'
                              ? `${Math.round(share * 100)} % von ${(peak / 1000).toFixed(1).replace('.', ',')} kWp`
                              : size === 'small'
                                ? i.label
                                : 'Erzeugung'}
                    </span>
                </div>
                {size === 'wide' && yieldKwh !== undefined && <span className="mi-pv-yield-inline">{formatEnergy(yieldKwh)}</span>}
            </div>
            {share !== undefined && size !== 'small' && size !== 'wide' && (
                <div className="mi-pv-peak" title="Anteil an der Spitzenleistung">
                    <span style={{ width: `${share * 100}%` }} />
                </div>
            )}
            {size === 'large' && split && !idle && (
                <div className="mi-pv-split">
                    <div className="mi-pv-split-bar" aria-hidden>
                        {SPLIT.map(s => split[s.k] >= IDLE && <span key={s.k} style={{ flexGrow: split[s.k], background: s.color }} />)}
                    </div>
                    <div className="mi-pv-split-legend">
                        {SPLIT.map(
                            s =>
                                split[s.k] >= IDLE && (
                                    <span key={s.k}>
                                        <i style={{ background: s.color }} />
                                        {s.name} {formatPower(split[s.k])}
                                    </span>
                                ),
                        )}
                    </div>
                </div>
            )}
            {(size === 'large' || size === 'medium') && (yieldKwh !== undefined || aut !== undefined) && (
                <div className="mi-pv-facts">
                    {yieldKwh !== undefined && (
                        <span title="Erzeugung seit Mitternacht">
                            Heute <b>{formatEnergy(yieldKwh)}</b>
                        </span>
                    )}
                    {aut !== undefined && (size === 'large' || yieldKwh === undefined) && (
                        <span title="Anteil des Hausverbrauchs, der gerade ohne Netzbezug gedeckt wird">
                            Autarkie <b>{aut} %</b>
                        </span>
                    )}
                </div>
            )}
            {dialog}
        </div>
    );
}

/** Designer: the PV widget's peak power (empty: from the drawn arrays). */
export function PvItemProps({ item: i, onChange }: { item: MenuItem; onChange: (p: Partial<MenuItem>) => void }) {
    const drawn = useEditor(s => drawnPvPeak(s.project));
    return (
        <>
            <label className="field compact">
                <span>Spitzenleistung</span>
                <input
                    type="number"
                    min={0}
                    step={0.1}
                    value={i.pvPeak ?? ''}
                    placeholder={drawn ? drawn.toFixed(2).replace(/\.?0+$/, '') : '–'}
                    onChange={e => onChange({ pvPeak: e.target.value === '' ? undefined : Math.max(0, Number(e.target.value)) })}
                />
                <span>kWp</span>
            </label>
            <div className="hint-small">
                Zeigt die aktuelle PV-Leistung (Anteil an der Spitzenleistung), wohin sie gerade fließt (Haus, Akku, Netz), den Ertrag heute und die
                Autarkie. Leer: die Spitzenleistung der aufs Dach gezeichneten Module. Die Datenpunkte kommen aus Gestaltung → Energiefluss.
            </div>
        </>
    );
}
