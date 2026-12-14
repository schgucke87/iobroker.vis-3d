import { useState } from 'react';
import { bodyPortal } from './bodyPortal';
import { useEditor } from '../model/store';
import { projectStyle } from '../model/style';
import type { EnergyConfig, EnergyPoint, EnergyPointKind } from '../model/types';
import { ENERGY_KINDS, energyKind, FLOW_MIN, energyPoints, formatPower, hasEnergy, type EnergyPart, type EnergyValues } from '../model/energy';
import { EmojiInput } from './EmojiPicker';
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

const ICON_SUGGEST: Record<EnergyPointKind, string[]> = {
    pv: ['☀', '🌞', '🔆', '🏠', '🏡', '🏚️', '🚗'],
    grid: ['⚡', '🔌', '🏭', '📟'],
    battery: ['🔋', '🪫', '🚗'],
    house: ['🏠', '🏡', '🏢'],
    consumer: ['🔌', '🚗', '♨️', '🌡', '🫧', '🍳', '💻', '🛁', '🏊'],
};

const INVERT_TEXT: Record<EnergyPointKind, string> = {
    pv: 'Vorzeichen umkehren',
    grid: 'Positiv = Einspeisung (statt Bezug)',
    battery: 'Positiv = Entladen (statt Laden)',
    house: 'Vorzeichen umkehren',
    consumer: 'Vorzeichen umkehren',
};

/** Gestaltung → Energiefluss: any number of power datapoints – PV systems, grid meters, batteries, house, consumers. */
export function EnergySettings() {
    const [e, set] = useEnergyConfig();
    const points = energyPoints(e);
    // writing the list also drops the single fields of older projects
    const setPoints = (next: EnergyPoint[]) =>
        set({ points: next, pvPower: undefined, housePower: undefined, batterySoc: undefined, batteryPower: undefined, gridPower: undefined, invertBattery: undefined, invertGrid: undefined });
    const update = (id: string, patch: Partial<EnergyPoint>) => setPoints(points.map(p => (p.id === id ? { ...p, ...patch } : p)));
    const add = (kind: EnergyPointKind) => setPoints([...points, { id: uid('ep'), kind }]);
    const order = (k: EnergyPointKind) => ENERGY_KINDS.findIndex(x => x.kind === k);
    const shown = [...points].sort((a, b) => order(a.kind) - order(b.kind));
    return (
        <>
            <div className="hint-small">
                Aktuelle Leistungen – als Energiefluss in der 3D-Ansicht, im Energie-Widget und an der PV-Anlage auf dem Dach. Von jeder Art beliebig viele:
                zwei PV-Anlagen oder Zähler werden addiert und einzeln gezeigt; Verbraucher (Wallbox, Wärmepumpe …) hängen am Haus.
            </div>
            {shown.map(p => {
                const k = energyKind(p.kind);
                const same = points.filter(x => x.kind === p.kind).length;
                return (
                    <div key={p.id} className="meter-edit energy-point-edit">
                        <div className="meter-edit-head">
                            <EmojiInput className="energy-point-icon" value={p.icon} placeholder={k.icon} suggest={ICON_SUGGEST[p.kind]} onChange={icon => update(p.id, { icon: icon || undefined })} />
                            <input
                                value={p.name ?? ''}
                                placeholder={same > 1 || p.kind === 'consumer' ? `Name, z. B. ${p.kind === 'pv' ? 'PV Süd' : p.kind === 'consumer' ? 'Wallbox' : `${k.label} 2`}` : k.label}
                                onChange={ev => update(p.id, { name: ev.target.value || undefined })}
                            />
                            <button className="ai-close" title="Entfernen" onClick={() => setPoints(points.filter(x => x.id !== p.id))}>
                                ×
                            </button>
                            <select value={p.kind} onChange={ev => update(p.id, { kind: ev.target.value as EnergyPointKind })} title="Art">
                                {ENERGY_KINDS.map(x => (
                                    <option key={x.kind} value={x.kind}>
                                        {x.label}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <StateIdField label={`Leistung (${k.hint})`} value={p.stateId} roleHint="value.power" onChange={v => update(p.id, { stateId: v || undefined })} />
                        {p.kind === 'battery' && <StateIdField label="Ladestand (%)" value={p.socId} roleHint="value.battery" onChange={v => update(p.id, { socId: v || undefined })} />}
                        {p.stateId && (
                            <label className="field check">
                                <input type="checkbox" checked={!!p.invert} onChange={ev => update(p.id, { invert: ev.target.checked || undefined })} />
                                <span>{INVERT_TEXT[p.kind]}</span>
                            </label>
                        )}
                    </div>
                );
            })}
            <div className="energy-add">
                {ENERGY_KINDS.map(x => (
                    <button key={x.kind} onClick={() => add(x.kind)} title={`${x.label} hinzufügen`}>
                        + {x.icon} {x.label}
                    </button>
                ))}
            </div>
            <label className="field check">
                <input type="checkbox" checked={!!e.inKw} onChange={ev => set({ inKw: ev.target.checked })} />
                <span>Leistungen in kW (statt W)</span>
            </label>
            <label className="field">
                <span>Fluss anzeigen ab</span>
                <span className="input-unit">
                    <input
                        type="number"
                        min={0}
                        step={5}
                        value={e.flowMin ?? FLOW_MIN}
                        onChange={ev => {
                            const v = parseFloat(ev.target.value);
                            if (Number.isFinite(v) && v >= 0) set({ flowMin: v === FLOW_MIN ? undefined : v });
                        }}
                    />
                    <em>W</em>
                </span>
            </label>
            <div className="hint-small">
                Unter diesem Wert bleibt eine Leitung ruhig (grau) – z. B. höher stellen, wenn der Akku im Leerlauf um ein paar Watt schwankt. Gilt auch für
                „lädt/entlädt“ und „Bezug/Einspeisung“.
            </div>
            {hasEnergy(e) && (
                <label className="field check">
                    <input type="checkbox" checked={!e.hideCard} onChange={ev => set({ hideCard: !ev.target.checked })} />
                    <span>Energie-Widget in der 3D-Ansicht zeigen</span>
                </label>
            )}
            <div className="hint-small">
                Fehlt der Hausverbrauch oder das Netz, wird er aus den anderen Werten berechnet (Verbraucher zählen zum Haus). Den Ertrag von heute liefern
                die Zählerstände.
            </div>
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
            {charts && bodyPortal(<EnergyChartsDialog config={config} onClose={() => setCharts(false)} />)}
        </div>
    );
}

const R = 17;
const COL = 104; // distance of nodes side by side (top, bottom)
const ROW = 64; // distance of nodes one above the other (left, consumers)

type FlowNode = {
    key: string;
    kind: EnergyPart['kind'];
    x: number;
    y: number;
    icon: string;
    color: string;
    /** W towards the hub (or, for consumers, away from the house) – > 0 into the hub. */
    flow?: number;
    value: string;
    sub?: string;
    soc?: number;
    title: string;
    /** Where the labels go: beside (right) or below the node. */
    label: 'right' | 'below';
};

const short = (s: string) => (s.length > 14 ? `${s.slice(0, 13)}…` : s);

/** The nodes of the flow and the size of the picture. */
function flowLayout(v: EnergyValues) {
    const MIN = v.flowMin ?? FLOW_MIN;
    const parts = v.parts ?? [];
    const of = (k: EnergyPart['kind']) => parts.filter(p => p.kind === k);
    const look = (k: EnergyPart['kind'], icon?: string) => ({ icon: icon || energyKind(k).icon, color: energyKind(k).color });
    // several of a kind: each its own node; derived values (no datapoint) as one node
    const pvs = of('pv');
    const grids = of('grid').length ? of('grid') : v.grid !== undefined ? [{ id: 'grid', kind: 'grid' as const, name: 'Netz', power: v.grid }] : [];
    const batteries = of('battery');
    const consumers = of('consumer');
    const house = v.house !== undefined || of('house').length > 0;
    const named = (p: EnergyPart | { name: string }, many: boolean) => (many ? short(p.name) : undefined);

    const n = Math.max(1, pvs.length, batteries.length);
    const side = Math.max(1, grids.length, consumers.length);
    const spread = ((side - 1) * ROW) / 2;
    const hubX = Math.max(105, 36 + 69 + ((n - 1) * COL) / 2);
    const rightX = hubX + 69 + ((n - 1) * COL) / 2;
    const consumerX = rightX + 78;
    const topY = 24;
    const hubY = topY + 58 + spread;
    const bottomY = hubY + 58 + spread;
    const row = (count: number, i: number) => hubX + (i - (count - 1) / 2) * COL;
    const col = (count: number, i: number) => hubY + (i - (count - 1) / 2) * ROW;

    const nodes: FlowNode[] = [];
    pvs.forEach((p, i) =>
        nodes.push({ key: p.id, kind: 'pv', x: row(pvs.length, i), y: topY, ...look('pv', p.icon), flow: p.power, value: formatPower(p.power), sub: named(p, pvs.length > 1 || p.name !== 'PV-Anlage'), title: p.name, label: 'right' }),
    );
    grids.forEach((p, i) => {
        const w = p.power;
        const dir = w === undefined || Math.abs(w) < MIN ? undefined : w > 0 ? 'Bezug' : 'Einspeisung';
        nodes.push({
            key: p.id,
            kind: 'grid',
            x: 36,
            y: col(grids.length, i),
            ...look('grid', 'icon' in p ? p.icon : undefined),
            flow: w,
            value: formatPower(w),
            sub: [named(p, grids.length > 1), dir].filter(Boolean).join(' · ') || undefined,
            title: p.name,
            label: 'below',
        });
    });
    if (house) {
        const own = of('house')[0];
        nodes.push({ key: 'house', kind: 'house', x: rightX, y: hubY, ...look('house', own?.icon), flow: v.house === undefined ? undefined : -v.house, value: formatPower(v.house), title: 'Haus', label: 'below' });
    }
    batteries.forEach((p, i) => {
        const w = p.power;
        const state = w === undefined || Math.abs(w) < MIN ? undefined : `${w > 0 ? 'lädt' : 'entlädt'} ${formatPower(w)}`;
        nodes.push({
            key: p.id,
            kind: 'battery',
            x: row(batteries.length, i),
            y: bottomY,
            ...look('battery', p.icon),
            flow: w === undefined ? undefined : -w,
            value: p.soc !== undefined ? `${Math.round(p.soc)} %` : formatPower(w),
            sub: [named(p, batteries.length > 1), state].filter(Boolean).join(' · ') || undefined,
            soc: p.soc,
            title: p.name,
            label: 'right',
        });
    });
    consumers.forEach((p, i) =>
        nodes.push({ key: p.id, kind: 'consumer', x: consumerX, y: col(consumers.length, i), ...look('consumer', p.icon), flow: p.power, value: formatPower(p.power), sub: short(p.name), title: p.name, label: 'right' }),
    );
    // labels: roughly 6.8 px per character of the value, 6.2 of the smaller line below
    const textW = (nd: FlowNode) => Math.max(nd.value.length * 6.8, (nd.sub?.length ?? 0) * 6.2);
    const right = Math.max(...nodes.map(nd => (nd.label === 'right' ? nd.x + R + 6 + textW(nd) : nd.x + Math.max(R, textW(nd) / 2)) + 4), rightX + 36);
    const height = Math.max(...nodes.map(nd => nd.y + (nd.label === 'below' ? R + 26 : R + 4)), hubY + R + 10);
    return { nodes, hub: { x: hubX, y: hubY }, house: { x: rightX, y: hubY }, width: Math.ceil(right), height: Math.ceil(height) };
}

/**
 * PV on top, grid left, house right, batteries at the bottom, consumers beside
 * the house; dashes flow along the lines with the energy. Any number of each.
 */
export function EnergyFlow({ v, fit }: { v: EnergyValues; /** fills its box (widget) instead of the card's fixed size */ fit?: boolean }) {
    const { nodes, hub, house, width, height } = flowLayout(v);
    const MIN = v.flowMin ?? FLOW_MIN;
    const line = (nd: FlowNode, from: { x: number; y: number }) => {
        const f = nd.flow;
        const active = f !== undefined && Math.abs(f) >= MIN;
        // dashes run from the source to the sink; a consumer draws from the house
        const into = nd.kind === 'consumer' ? false : (f ?? 0) > 0;
        const [x1, y1, x2, y2] = !active || into ? [nd.x, nd.y, from.x, from.y] : [from.x, from.y, nd.x, nd.y];
        return (
            <line
                key={`l${nd.key}`}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                className={active ? 'flow active' : 'flow'}
                style={active ? { stroke: nd.color, animationDuration: `${Math.max(0.35, 2.2 - Math.log10(Math.abs(f!)) * 0.45)}s` } : undefined}
            />
        );
    };
    const C = 2 * Math.PI * R;
    return (
        <svg className="energy-flow" viewBox={`0 0 ${width} ${height}`} width={fit ? undefined : width} height={fit ? undefined : height}>
            {nodes.map(nd => line(nd, nd.kind === 'consumer' ? house : hub))}
            <circle cx={hub.x} cy={hub.y} r={3} className="hub" />
            {nodes.map(nd => {
                const right = nd.label === 'right';
                const tx = right ? nd.x + R + 6 : nd.x;
                const anchor = right ? 'start' : 'middle';
                const soc = nd.soc === undefined ? null : Math.min(100, Math.max(0, nd.soc));
                return (
                    <g key={nd.key}>
                        <title>{`${nd.title}: ${nd.value}${nd.sub && !nd.title.includes(nd.sub) ? ` (${nd.sub})` : ''}`}</title>
                        <circle cx={nd.x} cy={nd.y} r={R} className="node" stroke={nd.color} />
                        {soc !== null && (
                            <circle cx={nd.x} cy={nd.y} r={R} className="soc" stroke={nd.color} strokeDasharray={`${(C * soc) / 100} ${C}`} transform={`rotate(-90 ${nd.x} ${nd.y})`} />
                        )}
                        <text x={nd.x} y={nd.y + 5} textAnchor="middle" className="icon">
                            {nd.icon}
                        </text>
                        <text x={tx} y={right ? (nd.sub ? nd.y - 1 : nd.y + 4) : nd.y + R + 13} textAnchor={anchor} className="value">
                            {nd.value}
                        </text>
                        {nd.sub && (
                            <text x={tx} y={right ? nd.y + 12 : nd.y + R + 24} textAnchor={anchor} className="sub">
                                {nd.sub}
                            </text>
                        )}
                    </g>
                );
            })}
        </svg>
    );
}
