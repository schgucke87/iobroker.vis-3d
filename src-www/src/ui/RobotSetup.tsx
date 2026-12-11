/**
 * Settings of the "Saugroboter" behaviour: where the position comes from and
 * how the robot's map lies on the floor plan (calibration).
 */
import { useMemo, useState } from 'react';
import type { Behavior, Vec2 } from '../model/types';
import { activeFloor, useEditor } from '../model/store';
import { useConnection, useStateValue } from '../iobroker/connect';
import { detectRooms } from '../geometry/rooms';
import { dreameAreaPrefix, dreameControl, dreameDevice, dreameRooms, dreameRoomSwitches, dreameRoomTypes, fitRobotTransform, matchRooms, parseRobotPosition, type RobotRoom, type RobotUnit } from '../model/robot';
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

/** The robot's box of a room is much larger than the plan room (its centre will not match). */
function tooBig(r: RobotRoom, poly: Vec2[]): boolean {
    if (!r.size) return false;
    const xs = poly.map(p => p[0]);
    const ys = poly.map(p => p[1]);
    const plan = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
    const robot = (r.size[0] / 1000) * (r.size[1] / 1000);
    return plan > 0 && robot > plan * 2;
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
                            <li key={i} className={fit?.ignored.includes(r.label) ? 'ignored' : undefined} title={fit?.ignored.includes(r.label) ? 'Passt nicht zu den anderen Punktpaaren und wird nicht verwendet' : undefined}>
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
                ) : null}
                {fit && fit.ignored.length > 0 ? (
                    <div className="hint-small warn">
                        Nicht verwendet, weil es nicht zu den anderen passt: {fit.ignored.map(l => l.replace(ROOM_PREFIX, '')).join(', ')}. Meist ist der Raum in der
                        Roboterkarte anders geschnitten (z. B. reicht er durch eine Glastür nach draußen) – das Paar kann entfernt werden.
                    </div>
                ) : null}
                {fit ? null : (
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
            <RobotControlFields b={b} update={update} device={device} />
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
                                        {pairs[r.id] !== undefined && tooBig(r, planRooms[pairs[r.id]].polygon) && (
                                            <span className="warn" title="In der Roboterkarte ist dieser Raum viel größer als im Plan (z. B. reicht er durch eine Glastür nach draußen). Seine Mitte passt dann nicht – besser nicht zuordnen.">
                                                {' '}
                                                ⚠ zu groß
                                            </span>
                                        )}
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

const COMMAND_FIELDS: { key: keyof NonNullable<RobotB['commands']>; label: string }[] = [
    { key: 'start', label: '▶ Saugen starten' },
    { key: 'pause', label: '⏸ Pause' },
    { key: 'stop', label: '⏹ Stopp' },
    { key: 'dock', label: '🏠 Zur Station' },
    { key: 'locate', label: '🔊 Finden' },
];

/** Status, buttons, "drive there" and room cleaning; for Dreame filled in with one click. */
function RobotControlFields({ b, update, device }: { b: RobotB; update: (p: Partial<RobotB>) => void; device: string | null }) {
    const backend = useConnection(s => s.backend);
    const floor = useEditor(activeFloor);
    const planNames = useMemo(() => detectRooms(floor).flatMap(r => (r.meta ? [r.meta.name] : [])), [floor]);
    const [busy, setBusy] = useState(false);
    const [note, setNote] = useState<string | null>(null);
    const commands = b.commands ?? {};
    const configured = !!(b.statusId || Object.values(commands).some(Boolean) || b.gotoXId || b.rooms?.length || b.modeId || b.zoneId);

    const setupDreame = async () => {
        if (!device || !backend?.getStates) return setNote('Keine ioBroker-Verbindung');
        setBusy(true);
        setNote(null);
        try {
            const ids = (await backend.listDatapoints()).map(d => d.id).filter(id => id.startsWith(`${device}.`));
            const c = dreameControl(device, ids);
            const areaIds = ids.filter(id => id.startsWith(dreameAreaPrefix(device)));
            const values = areaIds.length ? await backend.getStates(areaIds) : {};
            const robotRooms = dreameRooms(device, values);
            const switches = dreameRoomSwitches(device, ids, robotRooms, dreameRoomTypes(device, values));
            const named = switches.map(sw => ({ id: sw.id, name: sw.room?.name ?? sw.id.slice(sw.id.lastIndexOf('.') + 1) }));
            const pairs = matchRooms(named, planNames);
            const rooms = named.map(r => ({ id: r.id, label: r.name, ...(pairs[r.id] !== undefined ? { plan: planNames[pairs[r.id]] } : {}) }));
            update({
                statusId: c.statusId,
                batteryId: c.batteryId,
                errorId: c.errorId,
                taskId: c.taskId,
                commands: c.commands,
                gotoXId: c.gotoXId,
                gotoYId: c.gotoYId,
                gotoStartId: c.gotoStartId,
                roomStartId: c.roomStartId,
                rooms: rooms.length ? rooms : undefined,
                modeId: c.modeId,
                suctionId: c.suctionId,
                waterId: c.waterId,
                zoneId: c.zoneId,
            });
            const settings = [c.modeId && 'Modus', c.suctionId && 'Saugkraft', c.waterId && 'Wasser', c.zoneId && 'Zonenreinigung'].filter(Boolean);
            setNote(
                `${Object.keys(c.commands).length} Befehle, ${rooms.length} Räume (${rooms.filter(r => r.plan).length} im Plan zugeordnet)` +
                    (settings.length ? `, ${settings.join(', ')}` : '') +
                    ' übernommen.',
            );
        } catch (e) {
            setNote(e instanceof Error ? e.message : String(e));
        } finally {
            setBusy(false);
        }
    };

    return (
        <details className="robot-calib" open={!configured || undefined}>
            <summary>
                <strong>Steuerung &amp; Status</strong>
            </summary>
            <div className="hint-small">Antippen des Roboters in der Ansicht öffnet ein Menü mit Status, Befehlen, Saugen/Wischen, „Hinfahren“, „Räume reinigen“ und „Zone reinigen“.</div>
            {device && (
                <button onClick={() => void setupDreame()} disabled={busy}>
                    {busy ? 'Lade …' : '⚙ Dreame-Steuerung einrichten'}
                </button>
            )}
            {note && <div className="hint-small">{note}</div>}
            <StateIdField label="Status" value={b.statusId ?? ''} onChange={statusId => update({ statusId: statusId || undefined })} />
            <StateIdField label="Akku (%)" value={b.batteryId ?? ''} onChange={batteryId => update({ batteryId: batteryId || undefined })} />
            <StateIdField label="Fehler" value={b.errorId ?? ''} onChange={errorId => update({ errorId: errorId || undefined })} />
            <StateIdField label="Aufgabe" value={b.taskId ?? ''} onChange={taskId => update({ taskId: taskId || undefined })} />
            <div className="hint-small">
                Fehler: Code oder Text (0 / „kein Fehler“ = alles gut) – erscheint rot am Roboter, in der Kachel und im Systemstatus. Aufgabe: eine
                unterbrochene Reinigung zeigt „Reinigung unterbrochen“ statt „Standby“. Beim Dreame-Adapter werden status.error und status.task-status
                auch ohne Eintrag verwendet.
            </div>
            <div className="hint-small">Befehle (werden mit true ausgelöst):</div>
            {COMMAND_FIELDS.map(c => (
                <StateIdField key={c.key} label={c.label} value={commands[c.key] ?? ''} onChange={id => update({ commands: { ...commands, [c.key]: id || undefined } })} />
            ))}
            <div className="hint-small">Hinfahren (Ziel in Roboter-Koordinaten, dann Start):</div>
            <StateIdField label="Ziel x" value={b.gotoXId ?? ''} onChange={id => update({ gotoXId: id || undefined })} />
            <StateIdField label="Ziel y" value={b.gotoYId ?? ''} onChange={id => update({ gotoYId: id || undefined })} />
            <StateIdField label="Ziel anfahren" value={b.gotoStartId ?? ''} onChange={id => update({ gotoStartId: id || undefined })} />
            <div className="hint-small">Reinigungsart (die Werte kommen aus der Werteliste des Datenpunkts):</div>
            <StateIdField label="Modus (Saugen / Wischen …)" value={b.modeId ?? ''} onChange={id => update({ modeId: id || undefined })} />
            <StateIdField label="Saugkraft" value={b.suctionId ?? ''} onChange={id => update({ suctionId: id || undefined })} />
            <StateIdField label="Wassermenge" value={b.waterId ?? ''} onChange={id => update({ waterId: id || undefined })} />
            <div className="hint-small">Zone reinigen (Dreame: remote.start-custom-clean; braucht die Kalibrierung):</div>
            <StateIdField label="Zonenreinigung" value={b.zoneId ?? ''} onChange={id => update({ zoneId: id || undefined })} />
            <div className="hint-small">Räume reinigen (je Raum ein Schalter, dann Start):</div>
            <StateIdField label="Raumreinigung starten" value={b.roomStartId ?? ''} onChange={id => update({ roomStartId: id || undefined })} />
            {!!b.rooms?.length && (
                <div className="robot-rooms">
                    <table>
                        <tbody>
                            {b.rooms.map((r, i) => (
                                <tr key={r.id}>
                                    <td title={r.id}>{r.label}</td>
                                    <td>→</td>
                                    <td>
                                        <select
                                            value={r.plan ?? ''}
                                            onChange={e => update({ rooms: b.rooms!.map((x, j) => (j === i ? { ...x, plan: e.target.value || undefined } : x)) })}
                                        >
                                            <option value="">nicht im Plan</option>
                                            {planNames.map(n => (
                                                <option key={n} value={n}>
                                                    {n}
                                                </option>
                                            ))}
                                        </select>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                    <div className="hint-small">Räume, die im Plan zugeordnet sind, lassen sich in der Ansicht antippen.</div>
                </div>
            )}
        </details>
    );
}
