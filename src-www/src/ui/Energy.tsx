import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useEditor } from '../model/store';
import { projectStyle } from '../model/style';
import type { EnergyConfig } from '../model/types';
import { formatPower, hasEnergy, type EnergyValues } from '../model/energy';
import { useEnergy } from '../iobroker/connect';
import { StateIdField } from './Datapoints';
import type { EnergyMeter, MeterKind } from '../model/types';
import { canDeriveConsumption, CONSUMPTION_SLOT, freeSlot, METER_KINDS, SERIES_HEX, seriesColor } from '../model/meters';
import { uid } from '../model/ops';
import { EnergyChartsDialog, MeterToday } from './EnergyCharts';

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

/** Reads and writes the project's energy settings (empty values are dropped). */
function useEnergyConfig() {
    const project = useEditor(s => s.project);
    const e = projectStyle(project).energy ?? {};
    const set = (patch: Partial<EnergyConfig>) => {
        const next: EnergyConfig = { ...e, ...patch };
        for (const k of Object.keys(next) as (keyof EnergyConfig)[]) if (next[k] === undefined || next[k] === '' || next[k] === false) delete next[k];
        useEditor.getState().updateStyle({ energy: Object.keys(next).length ? next : undefined });
    };
    return [e, set] as const;
}

/** Gestaltung → Energiefluss: the power datapoints of the PV system, battery and grid. */
export function EnergySettings() {
    const [e, set] = useEnergyConfig();
    const id = (k: 'pvPower' | 'housePower' | 'batterySoc' | 'batteryPower' | 'gridPower') => (v: string) => set({ [k]: v || undefined });
    return (
        <>
            <div className="hint-small">Aktuelle Leistungen – als Energiefluss in der 3D-Ansicht und an der PV-Anlage auf dem Dach (Dach → + PV-Anlage).</div>
            <StateIdField label="PV-Leistung" value={e.pvPower} roleHint="value.power" onChange={id('pvPower')} />
            <StateIdField label="Hausverbrauch" value={e.housePower} roleHint="value.power" onChange={id('housePower')} />
            <StateIdField label="Netz" value={e.gridPower} roleHint="value.power" onChange={id('gridPower')} />
            {e.gridPower && (
                <label className="field check">
                    <input type="checkbox" checked={!!e.invertGrid} onChange={ev => set({ invertGrid: ev.target.checked })} />
                    <span>Positiv = Einspeisung (statt Bezug)</span>
                </label>
            )}
            <StateIdField label="Speicher Ladestand (%)" value={e.batterySoc} roleHint="value.battery" onChange={id('batterySoc')} />
            <StateIdField label="Speicher Leistung" value={e.batteryPower} roleHint="value.power" onChange={id('batteryPower')} />
            {e.batteryPower && (
                <label className="field check">
                    <input type="checkbox" checked={!!e.invertBattery} onChange={ev => set({ invertBattery: ev.target.checked })} />
                    <span>Positiv = Entladen (statt Laden)</span>
                </label>
            )}
            <label className="field check">
                <input type="checkbox" checked={!!e.inKw} onChange={ev => set({ inKw: ev.target.checked })} />
                <span>Leistungen in kW (statt W)</span>
            </label>
            {hasEnergy(e) && (
                <label className="field check">
                    <input type="checkbox" checked={!e.hideCard} onChange={ev => set({ hideCard: !ev.target.checked })} />
                    <span>Energie-Widget in der 3D-Ansicht zeigen</span>
                </label>
            )}
            <div className="hint-small">Fehlt der Hausverbrauch oder das Netz, wird er aus den anderen Werten berechnet. Den Ertrag von heute liefern die Zählerstände.</div>
        </>
    );
}

/** Colour of a chart series: the palette colours (tested for colour blindness) or any own colour. */
function SeriesColor({ slot, value, onChange }: { slot: number; value: string | undefined; onChange: (c: string | undefined) => void }) {
    const [open, setOpen] = useState(false);
    const current = value ?? SERIES_HEX[slot - 1];
    return (
        <span className="series-color">
            <button className="series-color-btn" style={{ background: seriesColor(slot, value) }} onClick={() => setOpen(!open)} title="Farbe wählen" aria-label="Farbe wählen" />
            {open && (
                <span className="series-color-pop">
                    {SERIES_HEX.map((c, i) => (
                        <button
                            key={c}
                            className={`swatch ${!value && i + 1 === slot ? 'active' : value?.toLowerCase() === c ? 'active' : ''}`}
                            style={{ background: c }}
                            title={i + 1 === slot ? 'Standard' : c}
                            onClick={() => {
                                // the slot's own palette colour = no own colour (it then follows the dark mode)
                                onChange(i + 1 === slot ? undefined : c);
                                setOpen(false);
                            }}
                        />
                    ))}
                    <input type="color" value={current} onChange={ev => onChange(ev.target.value)} title="Eigene Farbe" />
                </span>
            )}
        </span>
    );
}

/** Gestaltung → Zählerstände: free names, several meters, from the history adapter for the charts. */
export function MeterSettings() {
    const [e, set] = useEnergyConfig();
    const meters = e.meters ?? [];
    const update = (id: string, patch: Partial<EnergyMeter>) => set({ meters: meters.map(m => (m.id === id ? { ...m, ...patch } : m)) });
    const add = () => {
        const kinds = meters.map(m => m.kind);
        // suggest what is still missing: PV, import, export, then any meter
        const kind: MeterKind = (['pv', 'import', 'export'] as MeterKind[]).find(k => !kinds.includes(k)) ?? 'other';
        const name = METER_KINDS.find(k => k.kind === kind)!.label;
        set({ meters: [...meters, { id: uid('m'), name: kind === 'other' ? '' : name, stateId: '', kind, unit: 'kWh', slot: freeSlot(meters) }] });
    };
    return (
        <>
            <div className="hint-small">
                Zählerstände (kWh oder Wh, nur steigend) ergeben die Energie je Tag, Woche, Monat und Jahr – im Energie-Widget unter „📊 Auswertung“. Die
                Vergangenheit kommt aus dem History-Adapter: dort für jeden Zählerstand die Aufzeichnung aktivieren.
            </div>
            {meters.map(m => (
                <div key={m.id} className="meter-edit">
                    <div className="meter-edit-head">
                        <SeriesColor slot={m.slot} value={m.color} onChange={color => update(m.id, { color })} />
                        <input value={m.name} placeholder="Name, z. B. Wärmepumpe" onChange={ev => update(m.id, { name: ev.target.value })} />
                        <button className="ai-close" title="Zähler entfernen" onClick={() => set({ meters: meters.filter(x => x.id !== m.id) })}>
                            ×
                        </button>
                    </div>
                    <StateIdField label="Zählerstand" value={m.stateId || undefined} roleHint="value.energy" onChange={v => update(m.id, { stateId: v })} />
                    <div className="meter-edit-row">
                        <select value={m.kind} onChange={ev => update(m.id, { kind: ev.target.value as MeterKind })} title="Art des Zählers">
                            {METER_KINDS.map(k => (
                                <option key={k.kind} value={k.kind}>
                                    {k.label}
                                </option>
                            ))}
                        </select>
                        <select value={m.unit ?? 'kWh'} onChange={ev => update(m.id, { unit: ev.target.value as 'kWh' | 'Wh' })} title="Einheit des Zählerstands">
                            <option value="kWh">kWh</option>
                            <option value="Wh">Wh</option>
                        </select>
                    </div>
                </div>
            ))}
            <button onClick={add}>+ Zähler hinzufügen</button>
            {canDeriveConsumption(e) && (
                <div className="meter-edit meter-derived">
                    <div className="meter-edit-head">
                        <SeriesColor slot={CONSUMPTION_SLOT} value={e.consumptionColor} onChange={consumptionColor => set({ consumptionColor })} />
                        <span className="meter-derived-name">Verbrauch</span>
                    </div>
                    <div className="hint-small">Berechnet: PV-Erzeugung + Netzbezug − Einspeisung.</div>
                </div>
            )}
            {meters.length > 0 && (
                <label className="field">
                    <span>History-Instanz</span>
                    <input value={e.historyInstance ?? ''} placeholder="Standard aus ioBroker (z. B. history.0)" onChange={ev => set({ historyInstance: ev.target.value || undefined })} />
                </label>
            )}
        </>
    );
}

/** Energy flow card in the 3D view (collapsible to a one-line chip). */
export function EnergyCard() {
    const project = useEditor(s => s.project);
    const config = projectStyle(project).energy;
    const v = useEnergy(config);
    const [open, setOpen] = useState(() => loadPref(window.innerWidth > 700 ? 'open' : 'closed') === 'open');
    const [charts, setCharts] = useState(false);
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
            {[v.pv, v.house, v.grid, v.battery, v.soc].some(x => x !== undefined) && <EnergyFlow v={v} />}
            {config.meters?.some(m => m.stateId) && <MeterToday config={config} onOpen={() => setCharts(true)} />}
            {/* above everything, outside the 3D view's layers */}
            {charts && createPortal(<EnergyChartsDialog config={config} onClose={() => setCharts(false)} />, document.body)}
        </div>
    );
}

const MIN = 15; // W: below this a line counts as idle

/** PV on top, grid left, house right, battery at the bottom; dashes flow along the lines with the energy. */
export function EnergyFlow({ v, fit }: { v: EnergyValues; /** fills its box (widget) instead of the card's fixed size */ fit?: boolean }) {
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
        <svg className="energy-flow" viewBox="0 0 220 172" width={fit ? undefined : 220} height={fit ? undefined : 172}>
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
