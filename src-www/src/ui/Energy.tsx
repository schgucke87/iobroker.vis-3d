import { useState } from 'react';
import { useEditor } from '../model/store';
import { projectStyle } from '../model/style';
import type { EnergyConfig } from '../model/types';
import { formatPower, hasEnergy, type EnergyValues } from '../model/energy';
import { useEnergy } from '../iobroker/connect';
import { StateIdField } from './Datapoints';

const KEY = 'vis3d.energyCard';
function loadPref(fallback: string): string {
    try {
        return localStorage.getItem(KEY) ?? fallback;
    } catch {
        return fallback;
    }
}
function savePref(v: string) {
    try {
        localStorage.setItem(KEY, v);
    } catch {
        /* private mode */
    }
}

/** Gestaltung → Energie: the datapoints of the PV system, battery and grid. */
export function EnergySettings() {
    const project = useEditor(s => s.project);
    const e = projectStyle(project).energy ?? {};
    const set = (patch: Partial<EnergyConfig>) => {
        const next: EnergyConfig = { ...e, ...patch };
        for (const k of Object.keys(next) as (keyof EnergyConfig)[]) if (next[k] === undefined || next[k] === '' || next[k] === false) delete next[k];
        useEditor.getState().updateStyle({ energy: Object.keys(next).length ? next : undefined });
    };
    const id = (k: 'pvPower' | 'housePower' | 'batterySoc' | 'batteryPower' | 'gridPower' | 'pvToday') => (v: string) => set({ [k]: v || undefined });
    return (
        <>
            <h3>Energie</h3>
            <div className="hint-small">PV-Leistung, Verbrauch, Speicher und Netz – angezeigt als Energiefluss in der 3D-Ansicht und an der PV-Anlage auf dem Dach (Dach → + PV-Anlage).</div>
            <StateIdField label="PV-Leistung" value={e.pvPower} roleHint="value.power" onChange={id('pvPower')} />
            <StateIdField label="Hausverbrauch" value={e.housePower} roleHint="value.power" onChange={id('housePower')} />
            <StateIdField label="Speicher Ladestand (%)" value={e.batterySoc} roleHint="value.battery" onChange={id('batterySoc')} />
            <StateIdField label="Speicher Leistung" value={e.batteryPower} roleHint="value.power" onChange={id('batteryPower')} />
            {e.batteryPower && (
                <label className="field check">
                    <input type="checkbox" checked={!!e.invertBattery} onChange={ev => set({ invertBattery: ev.target.checked })} />
                    <span>Positiv = Entladen (statt Laden)</span>
                </label>
            )}
            <StateIdField label="Netz" value={e.gridPower} roleHint="value.power" onChange={id('gridPower')} />
            {e.gridPower && (
                <label className="field check">
                    <input type="checkbox" checked={!!e.invertGrid} onChange={ev => set({ invertGrid: ev.target.checked })} />
                    <span>Positiv = Einspeisung (statt Bezug)</span>
                </label>
            )}
            <StateIdField label="PV-Ertrag heute (kWh)" value={e.pvToday} roleHint="value.energy" onChange={id('pvToday')} />
            <label className="field check">
                <input type="checkbox" checked={!!e.inKw} onChange={ev => set({ inKw: ev.target.checked })} />
                <span>Leistungen in kW (statt W)</span>
            </label>
            {hasEnergy(e) && (
                <label className="field check">
                    <input type="checkbox" checked={!e.hideCard} onChange={ev => set({ hideCard: !ev.target.checked })} />
                    <span>Energiefluss in der 3D-Ansicht zeigen</span>
                </label>
            )}
            <div className="hint-small">Fehlt der Hausverbrauch oder das Netz, wird er aus den anderen Werten berechnet.</div>
        </>
    );
}

/** Energy flow card in the 3D view (collapsible to a one-line chip). */
export function EnergyCard() {
    const project = useEditor(s => s.project);
    const config = projectStyle(project).energy;
    const v = useEnergy(config);
    const [open, setOpen] = useState(() => loadPref(window.innerWidth > 700 ? 'open' : 'closed') === 'open');
    if (!config || !v || !hasEnergy(config) || config.hideCard) return null;
    const toggle = () => {
        savePref(open ? 'closed' : 'open');
        setOpen(!open);
    };
    if (!open)
        return (
            <button className="energy-chip" onClick={toggle} title="Energiefluss aufklappen">
                <span className="chev">▸</span> {v.pv !== undefined && <>☀ {formatPower(v.pv)}</>}
                {v.soc !== undefined && <> · 🔋 {Math.round(v.soc)} %</>}
                {v.pv === undefined && v.soc === undefined && v.house !== undefined && <>🏠 {formatPower(v.house)}</>}
            </button>
        );
    return (
        <div className="energy-card">
            <button className="energy-head" onClick={toggle} title="Einklappen">
                <span className="chev">▾</span> ⚡ Energie
            </button>
            <EnergyFlow v={v} />
            {v.today !== undefined && <div className="energy-today">Heute {v.today.toFixed(1).replace('.', ',')} kWh PV-Ertrag</div>}
        </div>
    );
}

const MIN = 15; // W: below this a line counts as idle

/** PV on top, grid left, house right, battery at the bottom; dashes flow along the lines with the energy. */
export function EnergyFlow({ v }: { v: EnergyValues }) {
    const hub = { x: 110, y: 82 };
    const nodes = {
        pv: { x: 110, y: 24, icon: '☀', color: '#f2b705' },
        grid: { x: 34, y: 82, icon: '⚡', color: '#8a94a6' },
        house: { x: 186, y: 82, icon: '🏠', color: '#3d7be0' },
        battery: { x: 110, y: 140, icon: '🔋', color: '#3bb273' },
    };
    // flow towards the hub (> 0) or away from it (< 0)
    const flows: Record<keyof typeof nodes, number | undefined> = {
        pv: v.pv,
        grid: v.grid,
        house: v.house === undefined ? undefined : -v.house,
        battery: v.battery === undefined ? undefined : -v.battery,
    };
    const labels: Record<keyof typeof nodes, string | null> = {
        pv: v.pv === undefined ? null : formatPower(v.pv),
        grid: v.grid === undefined ? null : formatPower(v.grid),
        house: v.house === undefined ? null : formatPower(v.house),
        battery: v.battery === undefined && v.soc === undefined ? null : v.soc !== undefined ? `${Math.round(v.soc)} %` : formatPower(v.battery),
    };
    const sub: Partial<Record<keyof typeof nodes, string>> = {
        grid: v.grid === undefined || Math.abs(v.grid) < MIN ? undefined : v.grid > 0 ? 'Bezug' : 'Einspeisung',
        battery:
            v.battery === undefined || Math.abs(v.battery) < MIN
                ? undefined
                : `${v.battery > 0 ? 'lädt' : 'entlädt'} ${formatPower(v.battery)}`,
    };
    return (
        <svg className="energy-flow" viewBox="0 0 220 172" width="220" height="172">
            {(Object.keys(nodes) as (keyof typeof nodes)[]).map(k => {
                const n = nodes[k];
                const f = flows[k];
                if (labels[k] === null) return null;
                const active = f !== undefined && Math.abs(f) >= MIN;
                // dashes run from the source to the sink
                const [x1, y1, x2, y2] = !active || (f ?? 0) > 0 ? [n.x, n.y, hub.x, hub.y] : [hub.x, hub.y, n.x, n.y];
                return (
                    <line
                        key={`l${k}`}
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        className={active ? 'flow active' : 'flow'}
                        stroke={active ? n.color : undefined}
                        style={active ? { animationDuration: `${Math.max(0.35, 2.2 - Math.log10(Math.abs(f!)) * 0.45)}s` } : undefined}
                    />
                );
            })}
            <circle cx={hub.x} cy={hub.y} r={3} className="hub" />
            {(Object.keys(nodes) as (keyof typeof nodes)[]).map(k => {
                const n = nodes[k];
                if (labels[k] === null) return null;
                const soc = k === 'battery' && v.soc !== undefined ? Math.min(100, Math.max(0, v.soc)) : null;
                const R = 17;
                const C = 2 * Math.PI * R;
                const below = k === 'battery';
                return (
                    <g key={k}>
                        <circle cx={n.x} cy={n.y} r={R} className="node" stroke={n.color} />
                        {soc !== null && (
                            <circle
                                cx={n.x}
                                cy={n.y}
                                r={R}
                                className="soc"
                                stroke={n.color}
                                strokeDasharray={`${(C * soc) / 100} ${C}`}
                                transform={`rotate(-90 ${n.x} ${n.y})`}
                            />
                        )}
                        <text x={n.x} y={n.y + 5} textAnchor="middle" className="icon">
                            {n.icon}
                        </text>
                        <text x={k === 'grid' ? 4 : k === 'house' ? 216 : n.x + 26} y={below ? n.y - 2 : k === 'pv' ? n.y + 4 : n.y + 32} textAnchor={k === 'grid' || k === 'pv' || below ? 'start' : 'end'} className="value">
                            {labels[k]}
                        </text>
                        {sub[k] && (
                            <text x={k === 'grid' ? 4 : k === 'house' ? 216 : n.x + 26} y={below ? n.y + 12 : n.y + 43} textAnchor={k === 'house' ? 'end' : 'start'} className="sub">
                                {sub[k]}
                            </text>
                        )}
                    </g>
                );
            })}
        </svg>
    );
}
