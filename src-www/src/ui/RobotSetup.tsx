/**
 * Settings of the "Saugroboter" behaviour: where the position comes from and
 * how the robot's map lies on the floor plan (calibration).
 */
import { useMemo, useState } from 'react';
import type { Behavior, Vec2 } from '../model/types';
import { activeFloor, useEditor } from '../model/store';
import { useConnection, useStateValue } from '../iobroker/connect';
import { detectRooms } from '../geometry/rooms';
import { dreameAreaPrefix, dreameDevice, dreameRooms, fitRobotTransform, matchRooms, parseRobotPosition, type RobotRoom, type RobotUnit } from '../model/robot';
import { StateIdField } from './Datapoints';

type RobotB = Extract<Behavior, { type: 'robot' }>;

const ROOM_PREFIX = 'Raum: ';
const fmt = (n: number, d = 0) => n.toLocaleString('de-DE', { maximumFractionDigits: d });

/** Middle of a room's bounding box (both maps use boxes, so the points correspond best). */
function boxCenter(poly: Vec2[]): Vec2 {
    const xs = poly.map(p => p[0]);
    const ys = poly.map(p => p[1]);
    return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

export function RobotFields({ b, update }: { b: RobotB; update: (p: Partial<RobotB>) => void }) {
    const unit = b.unit ?? 'mm';
    const v = useStateValue(b.stateId || undefined);
    const vy = useStateValue(b.yId || undefined);
    const raw = parseRobotPosition(v, b.yId ? vy : undefined);
    const refs = b.refs ?? [];
    const fit = useMemo(() => fitRobotTransform(refs, unit, b.mirror, b.adjust), [refs, unit, b.mirror, b.adjust]);
    const plan = raw && fit ? fit.apply(raw) : null;
    const objectPlace = useEditor(s => {
        if (s.selection?.kind !== 'object') return null;
        const o = activeFloor(s).objects[s.selection.id];
        return o ? `${o.x},${o.y}` : null;
    });
    const device = dreameDevice(b.stateId);
    const adjust = b.adjust ?? { dx: 0, dy: 0, rot: 0 };

    return (
        <>
            <StateIdField label="Position (x, y)" value={b.stateId} onChange={stateId => update({ stateId })} />
            <StateIdField label="Y (nur bei getrennten Datenpunkten)" value={b.yId} onChange={yId => update({ yId: yId || undefined })} />
            <label className="field compact">
                <span>Einheit</span>
                <select value={unit} onChange={e => update({ unit: e.target.value as RobotUnit })}>
                    <option value="mm">Millimeter (Dreame, Roborock …)</option>
                    <option value="cm">Zentimeter</option>
                    <option value="m">Meter</option>
                </select>
            </label>
            <div className="hint-small">
                {raw ? (
                    <>
                        Roboter meldet x {fmt(raw[0])} · y {fmt(raw[1])} {unit}
                        {plan ? (
                            <>
                                {' '}
                                → im Plan {fmt(plan[0], 2)} / {fmt(plan[1], 2)} m
                            </>
                        ) : (
                            ' – noch nicht kalibriert'
                        )}
                    </>
                ) : b.stateId ? (
                    'Noch keine lesbare Position (erwartet z. B. [123, -456] oder {"x":…,"y":…}).'
                ) : (
                    'Bei Dreame: Datenpunkt …map.robot wählen.'
                )}
            </div>

            <div className="robot-calib">
                <strong>Kalibrierung</strong>
                <div className="hint-small">
                    Die Karte des Roboters hat ihren eigenen Nullpunkt und ist oft gedreht oder gespiegelt. Sie wird über mindestens zwei
                    Punktpaare auf den Grundriss gelegt: Räume, die beide kennen, oder Stellen, an denen der Roboter stand.
                </div>
                {device && <DreameRooms device={device} b={b} update={update} />}
                <button
                    disabled={!raw || !objectPlace}
                    title="Der Roboter steht gerade genau dort, wo das Objekt im Plan steht. Schiebe das Objekt im Plan genau dorthin, wo der Roboter gerade wirklich steht (z. B. an der Station), dann hier klicken. An einer zweiten, weit entfernten Stelle wiederholen."
                    onClick={() => {
                        if (!raw || !objectPlace) return;
                        const [x, y] = objectPlace.split(',').map(Number);
                        const n = refs.filter(r => !r.label.startsWith(ROOM_PREFIX)).length + 1;
                        update({ refs: [...refs, { robot: raw, plan: [x, y], label: `Standort ${n}` }] });
                    }}
                >
                    📍 Roboter steht hier
                </button>
                {refs.length > 0 && (
                    <ul className="robot-refs">
                        {refs.map((r, i) => (
                            <li key={i}>
                                <span>{r.label}</span>
                                <span className="muted">
                                    {fmt(r.plan[0], 1)} / {fmt(r.plan[1], 1)} m
                                </span>
                                <button className="small" title="Punktpaar entfernen" onClick={() => update({ refs: refs.filter((_, j) => j !== i) })}>
                                    ×
                                </button>
                            </li>
                        ))}
                    </ul>
                )}
                {fit ? (
                    <div className={`hint-small ${Math.abs(fit.scale - 1) > 0.15 || fit.residual > 0.6 ? 'warn' : 'ok'}`}>
                        ✓ Kalibriert{fit.mirrored ? ' (gespiegelt)' : ''} · Maßstab {fmt(fit.scale * 100)} %
                        {refs.length > 2 && ` · Abweichung Ø ${fmt(fit.residual * 100)} cm`}
                        {Math.abs(fit.scale - 1) > 0.15 && ' – Maßstab passt nicht: Zuordnung oder Einheit prüfen'}
                    </div>
                ) : (
                    <div className="hint-small warn">Noch {Math.max(0, 2 - refs.length)} Punktpaar(e) nötig.</div>
                )}
                <label className="field compact">
                    <span>Spiegeln</span>
                    <select value={b.mirror === undefined ? '' : b.mirror ? 'yes' : 'no'} onChange={e => update({ mirror: e.target.value === '' ? undefined : e.target.value === 'yes' })}>
                        <option value="">Automatisch</option>
                        <option value="yes">gespiegelt</option>
                        <option value="no">nicht gespiegelt</option>
                    </select>
                </label>
                <div className="robot-adjust">
                    <span>Feinjustieren</span>
                    <label>
                        ↔
                        <input type="number" step={5} value={Math.round(adjust.dx * 100)} onChange={e => update({ adjust: { ...adjust, dx: (Number(e.target.value) || 0) / 100 } })} />
                        cm
                    </label>
                    <label>
                        ↕
                        <input type="number" step={5} value={Math.round(adjust.dy * 100)} onChange={e => update({ adjust: { ...adjust, dy: (Number(e.target.value) || 0) / 100 } })} />
                        cm
                    </label>
                    <label>
                        ⟳
                        <input type="number" step={1} value={adjust.rot} onChange={e => update({ adjust: { ...adjust, rot: Number(e.target.value) || 0 } })} />°
                    </label>
                </div>
                <div className="hint-small">Im Editor zeigt ein blauer Ring, wo der Roboter laut Kalibrierung gerade ist; in der Ansicht fährt das Objekt selbst dorthin.</div>
            </div>
            <label className="field check">
                <input type="checkbox" checked={!!b.trail} onChange={e => update({ trail: e.target.checked || undefined })} />
                <span>Gefahrene Spur anzeigen</span>
            </label>
        </>
    );
}

/** Dreame: read the robot's rooms and pair them with the rooms of the plan (by name, changeable). */
function DreameRooms({ device, b, update }: { device: string; b: RobotB; update: (p: Partial<RobotB>) => void }) {
    const backend = useConnection(s => s.backend);
    const floor = useEditor(activeFloor);
    const planRooms = useMemo(() => detectRooms(floor).filter(r => r.meta), [floor]);
    const [rooms, setRooms] = useState<RobotRoom[] | null>(null);
    const [pairs, setPairs] = useState<Record<string, number>>({});
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const load = async () => {
        if (!backend?.getStates) return setError('Keine ioBroker-Verbindung');
        setBusy(true);
        setError(null);
        try {
            const prefix = dreameAreaPrefix(device);
            const ids = (await backend.listDatapoints()).map(d => d.id).filter(id => id.startsWith(prefix));
            if (!ids.length) throw new Error(`Keine Räume unter ${prefix}… gefunden`);
            const list = dreameRooms(device, await backend.getStates(ids));
            setRooms(list);
            setPairs(matchRooms(list, planRooms.map(r => r.meta!.name)));
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        } finally {
            setBusy(false);
        }
    };

    const chosen = rooms?.filter(r => pairs[r.id] !== undefined) ?? [];
    return (
        <div className="robot-rooms">
            <button onClick={() => void load()} disabled={busy}>
                {busy ? 'Lade …' : rooms ? '↻ Räume neu laden' : '🗺 Räume vom Roboter laden (Dreame)'}
            </button>
            {error && <div className="hint-small warn">{error}</div>}
            {rooms && (
                <>
                    <table>
                        <tbody>
                            {rooms.map(r => (
                                <tr key={r.id}>
                                    <td title={r.byType ? 'Name aus dem Raumtyp der Dreame-App' : undefined}>
                                        {r.name}
                                        {r.byType && <span className="muted"> (Typ)</span>}
                                    </td>
                                    <td>→</td>
                                    <td>
                                        <select
                                            value={pairs[r.id] ?? ''}
                                            onChange={e => {
                                                const next = { ...pairs };
                                                if (e.target.value === '') delete next[r.id];
                                                else next[r.id] = Number(e.target.value);
                                                setPairs(next);
                                            }}
                                        >
                                            <option value="">–</option>
                                            {planRooms.map((p, i) => (
                                                <option key={i} value={i}>
                                                    {p.meta!.name}
                                                </option>
                                            ))}
                                        </select>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    <button
                        className="primary"
                        disabled={chosen.length < 2}
                        onClick={() => {
                            const roomRefs = chosen.map(r => ({ robot: r.center, plan: boxCenter(planRooms[pairs[r.id]].polygon), label: `${ROOM_PREFIX}${r.name === planRooms[pairs[r.id]].meta!.name ? r.name : `${r.name} → ${planRooms[pairs[r.id]].meta!.name}`}` }));
                            update({ refs: [...(b.refs ?? []).filter(x => !x.label.startsWith(ROOM_PREFIX)), ...roomRefs], unit: 'mm' });
                        }}
                    >
                        {chosen.length} Räume zuordnen
                    </button>
                    <div className="hint-small">Räume des Stockwerks „{floor.name}“. Mindestens zwei, besser drei oder mehr, weit auseinander.</div>
                </>
            )}
        </div>
    );
}
