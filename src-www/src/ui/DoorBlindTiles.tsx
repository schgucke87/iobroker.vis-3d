import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { MenuItem, Opening } from '../model/types';
import { blindMenu, doorMenu, openMenuAt } from './ObjectMenu';
import { setStateValue, useStateValue } from '../iobroker/connect';
import { blindClosedPct, blindText, blindValueFor, doorLockValues, doorState, tiltClosedPct, tiltValueFor } from '../model/doorBlind';
import { StateIdField } from './Datapoints';

type Size = 'small' | 'wide' | 'big';
const sizeOf = (i: MenuItem): Size => (i.h >= 2 ? 'big' : i.w >= 2 ? 'wide' : 'small');

/**
 * A second tap within 4 s confirms (unlocking, the opener). Kept outside the tile so a
 * re-render or remount between the two taps does not forget the first one.
 */
const armedAt = new Map<string, { what: string; at: number }>();
const CONFIRM_MS = 4000;
function useConfirm(key: string) {
    const [, rerender] = useState(0);
    const cur = armedAt.get(key);
    const armed = cur && Date.now() - cur.at < CONFIRM_MS ? cur.what : null;
    useEffect(() => {
        if (!armed) return;
        const t = setTimeout(() => rerender(n => n + 1), CONFIRM_MS - (Date.now() - cur!.at) + 20);
        return () => clearTimeout(t);
    }, [armed, cur]);
    const arm = (what: string | null) => {
        if (what) armedAt.set(key, { what, at: Date.now() });
        else armedAt.delete(key);
        rerender(n => n + 1);
    };
    return { armed, arm };
}

const LOCK_ICON = { locked: '🔒', unlocked: '🔓', open: '🚪', unknown: '🔐' } as const;

/**
 * Front door: lock, contact and opener. 1×1 the state (a tap locks/unlocks), 2×1 with
 * the buttons, from 2 rows the opener as a big button to hold. Unlocking and the opener
 * ask once more (unless switched off).
 */
export function DoorTile({ item: i, live }: { item: MenuItem; live: boolean }) {
    const lockVal = useStateValue(i.lockId || undefined);
    const contactVal = useStateValue(i.contactId || undefined);
    const st = doorState(i, lockVal, contactVal);
    const size = sizeOf(i);
    const { armed, arm } = useConfirm(`${i.id}|${i.lockId ?? ''}|${i.openerId ?? ''}`);
    const ask = !i.lockNoConfirm;
    const values = doorLockValues(i);
    const [pressing, setPressing] = useState(false);

    const lock = () => live && i.lockId && (arm(null), setStateValue(i.lockId, values.lock));
    const unlock = () => {
        if (!live || !i.lockId) return;
        if (ask && armed !== 'unlock') return arm('unlock');
        arm(null);
        setStateValue(i.lockId, values.unlock);
    };
    // the opener: held down while pressed (after the confirming tap)
    const openerDown = (e: ReactPointerEvent) => {
        if (!live || !i.openerId) return;
        if (ask && armed !== 'open') return arm('open');
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        setPressing(true);
        setStateValue(i.openerId, true);
    };
    const openerUp = () => {
        if (!pressing || !i.openerId) return;
        setPressing(false);
        arm(null);
        setStateValue(i.openerId, false);
    };
    const openerProps = {
        onPointerDown: openerDown,
        onPointerUp: openerUp,
        onPointerCancel: openerUp,
        onLostPointerCapture: openerUp,
        onContextMenu: (e: { preventDefault(): void }) => e.preventDefault(),
    };

    const lockButtons = i.lockId && (
        <>
            <button className={`mi-door-btn lock${st.locked === true ? ' on' : ''}`} disabled={!live} onClick={lock} title="Abschließen">
                🔒{size === 'big' && <span> Abschließen</span>}
            </button>
            <button className={`mi-door-btn unlock${armed === 'unlock' ? ' armed' : ''}${st.locked === false ? ' on' : ''}`} disabled={!live} onClick={unlock} title="Aufschließen">
                🔓{armed === 'unlock' ? <span> Wirklich?</span> : size === 'big' && <span> Aufschließen</span>}
            </button>
        </>
    );
    const opener = i.openerId && (
        <button className={`mi-door-btn opener${armed === 'open' ? ' armed' : ''}${pressing ? ' on' : ''}`} disabled={!live} {...openerProps} title="Türöffner (halten)">
            🚪
            {armed === 'open' && !pressing ? <span> Halten zum Öffnen</span> : pressing ? <span> öffnet …</span> : size === 'big' && <span> Türöffner</span>}
        </button>
    );

    if (size === 'small') {
        // like a tap on the door in the 3D view: its menu (state, lock, opener)
        const showMenu = (e: { clientX: number; clientY: number }) => {
            if (!live) return;
            const door = {
                id: i.id,
                type: 'door',
                stateId: i.contactId,
                invert: i.contactInvert,
                lockId: i.lockId,
                lockInvert: i.lockInvert,
                openerId: i.openerId,
                menu: { title: i.label || 'Tür', icon: i.icon, cols: 2, items: [] },
            } as unknown as Opening;
            openMenuAt(doorMenu(door), e.clientX, e.clientY);
        };
        return (
            <button className={`menu-item mi-door small tone-${st.tone}`} onClick={showMenu} title="Tippen für Schloss und Türöffner">
                <span className="mi-door-icon">{LOCK_ICON[st.tone]}</span>
                <span className="mi-label">{i.label}</span>
                <span className="mi-door-text">{st.text}</span>
            </button>
        );
    }
    return (
        <div className={`menu-item mi-door ${size} tone-${st.tone}`}>
            <div className="mi-door-head">
                <span className="mi-door-icon">{i.icon || LOCK_ICON[st.tone]}</span>
                <span className="mi-door-title">
                    <span className="mi-label">{i.label}</span>
                    <span className="mi-door-text">{st.text}</span>
                </span>
            </div>
            <div className="mi-door-buttons">
                {lockButtons}
                {size === 'wide' && opener}
            </div>
            {size === 'big' && opener}
        </div>
    );
}

/**
 * Window blind / roller shutter: a window that closes as far as the blind is down.
 * 1×1 a tap opens/closes, wider ▲ ■ ▼, from 2 rows the picture can be dragged and the
 * slats have their own slider.
 */
export function BlindTile({ item: i, live }: { item: MenuItem; live: boolean }) {
    const pos = useStateValue(i.stateId || undefined);
    const tiltVal = useStateValue(i.tiltId || undefined);
    const closed = blindClosedPct(i, pos);
    const tilt = i.tiltId ? tiltClosedPct(i, tiltVal) : undefined;
    const size = sizeOf(i);
    const [drag, setDrag] = useState<number | null>(null);
    const [tiltDrag, setTiltDrag] = useState<number | null>(null);
    const pic = useRef<HTMLDivElement>(null);
    const shown = drag ?? closed;

    const write = (closedPct: number) => live && i.stateId && setStateValue(i.stateId, blindValueFor(i, closedPct));
    const stop = () => live && i.blindStopId && setStateValue(i.blindStopId, true);
    const fromPointer = (e: ReactPointerEvent) => {
        const r = pic.current!.getBoundingClientRect();
        return Math.round(Math.min(100, Math.max(0, ((e.clientY - r.top) / r.height) * 100)) / 5) * 5;
    };

    const picture = (
        <div
            ref={pic}
            className={`mi-blind-pic${size === 'big' && live ? ' draggable' : ''}`}
            onPointerDown={e => {
                if (size !== 'big' || !live) return;
                e.stopPropagation();
                (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
                setDrag(fromPointer(e));
            }}
            onPointerMove={e => drag !== null && setDrag(fromPointer(e))}
            onPointerUp={() => {
                if (drag !== null) write(drag);
                setDrag(null);
            }}
            onPointerCancel={() => setDrag(null)}
        >
            <svg viewBox="0 0 60 70" aria-hidden>
                <rect className="frame" x="3" y="3" width="54" height="64" rx="3" />
                <rect className="glass" x="7" y="7" width="46" height="56" />
                <line className="bar" x1="30" y1="7" x2="30" y2="63" />
                <line className="bar" x1="7" y1="35" x2="53" y2="35" />
                {shown !== undefined && shown > 0 && (
                    <g>
                        <rect className="shutter" x="7" y="7" width="46" height={(56 * shown) / 100} />
                        {Array.from({ length: Math.floor((56 * shown) / 100 / 4) }, (_, k) => (
                            <line key={k} className="slat" x1="7" x2="53" y1={7 + (k + 1) * 4} y2={7 + (k + 1) * 4} />
                        ))}
                    </g>
                )}
            </svg>
            <span className="mi-blind-pct">{drag !== null ? `${drag} %` : blindText(closed)}</span>
        </div>
    );
    const buttons = (
        <div className="mi-blind-buttons">
            <button disabled={!live || !i.stateId} onClick={() => write(0)} title="Auf">
                ▲
            </button>
            {i.blindStopId && (
                <button disabled={!live} onClick={stop} title="Stopp">
                    ■
                </button>
            )}
            <button disabled={!live || !i.stateId} onClick={() => write(100)} title="Zu">
                ▼
            </button>
        </div>
    );
    if (size === 'small') {
        return (
            <button className="menu-item mi-blind small" onClick={e => live && i.stateId && openMenuAt(blindWidgetMenu(i), e.clientX, e.clientY)} title="Tippen für Auf, Stopp, Zu und Position">
                {picture}
                <span className="mi-label">{i.label}</span>
            </button>
        );
    }
    const shownTilt = tiltDrag ?? tilt;
    return (
        <div className={`menu-item mi-blind ${size}`}>
            {size === 'big' && (
                <span className="mi-blind-head">
                    {i.icon && <span>{i.icon} </span>}
                    {i.label}
                </span>
            )}
            <div className="mi-blind-body">
                {picture}
                <div className="mi-blind-side">
                    {size === 'wide' && <span className="mi-label">{i.label}</span>}
                    {buttons}
                    {i.tiltId && size === 'big' && (
                        <label className="mi-blind-tilt" title="Lamellen: links offen, rechts zu">
                            <span>Lamellen {shownTilt === undefined ? '–' : `${shownTilt} %`}</span>
                            <input
                                type="range"
                                min={0}
                                max={100}
                                step={5}
                                disabled={!live}
                                value={shownTilt ?? 0}
                                onChange={e => setTiltDrag(Number(e.target.value))}
                                onPointerUp={() => {
                                    if (tiltDrag !== null && live && i.tiltId) setStateValue(i.tiltId, tiltValueFor(i, tiltDrag));
                                    setTiltDrag(null);
                                }}
                                onKeyUp={() => {
                                    if (tiltDrag !== null && live && i.tiltId) setStateValue(i.tiltId, tiltValueFor(i, tiltDrag));
                                    setTiltDrag(null);
                                }}
                            />
                        </label>
                    )}
                </div>
            </div>
        </div>
    );
}

/** The menu of a 1×1 blind: the shutter menu of the 3D view, with the slats below when there are any. */
export function blindWidgetMenu(i: MenuItem) {
    const win = { id: i.id, type: 'window', blindId: i.stateId, blindInvert: i.blindInvert, blindMax: i.blindMax, blindStopId: i.blindStopId } as unknown as Opening;
    const m = blindMenu(win);
    const items = [...m.items];
    if (i.tiltId) {
        // the datapoint's own values (like the position slider above): 100 = open unless inverted
        items.push({ id: 'tilt', kind: 'slider', label: i.tiltInvert ? 'Lamellen geschlossen' : 'Lamellen offen', icon: '🎚️', stateId: i.tiltId, min: 0, max: 100, step: 5, unit: '%', decimals: 0, x: 0, y: 2, w: 3, h: 1 });
    }
    return { ...m, title: i.label || m.title, icon: i.icon, items };
}

/** Menu designer: the door's datapoints. */
export function DoorItemProps({ item: i, onChange }: { item: MenuItem; onChange: (p: Partial<MenuItem>) => void }) {
    return (
        <>
            <StateIdField label="Schloss (switch.lock)" value={i.lockId} roleHint="switch.lock" onChange={lockId => onChange({ lockId: lockId || undefined })} />
            <label className="field check">
                <input type="checkbox" checked={!!i.lockInvert} onChange={e => onChange({ lockInvert: e.target.checked || undefined })} />
                <span>Schloss meldet true = verriegelt</span>
            </label>
            <StateIdField label="Türkontakt (optional)" value={i.contactId} roleHint="sensor.door" onChange={contactId => onChange({ contactId: contactId || undefined })} />
            {i.contactId && (
                <label className="field check">
                    <input type="checkbox" checked={!!i.contactInvert} onChange={e => onChange({ contactInvert: e.target.checked || undefined })} />
                    <span>Kontakt meldet true = geschlossen</span>
                </label>
            )}
            <StateIdField label="Türöffner (optional)" value={i.openerId} roleHint="button" onChange={openerId => onChange({ openerId: openerId || undefined })} />
            <label className="field check">
                <input type="checkbox" checked={!!i.lockNoConfirm} onChange={e => onChange({ lockNoConfirm: e.target.checked || undefined })} />
                <span>Aufschließen und Öffnen ohne Rückfrage</span>
            </label>
            <div className="hint-small">
                Schloss nach ioBroker-Art: true = entriegelt (sonst Haken setzen). Der Türöffner wird gehalten, solange man drückt. Aufschließen und Öffnen
                fragen einmal nach („Wirklich?“). 1×1: Zustand, ein Tipp öffnet das Tür-Menü wie in der 3D-Ansicht; 2×1 mit Knöpfen; ab 2 Zeilen mit großem Türöffner.
            </div>
        </>
    );
}

/** Menu designer: the blind's datapoints. */
export function BlindItemProps({ item: i, onChange }: { item: MenuItem; onChange: (p: Partial<MenuItem>) => void }) {
    return (
        <>
            <StateIdField label="Position" value={i.stateId} roleHint="level.blind" onChange={stateId => onChange({ stateId: stateId || undefined })} />
            <label className="field check">
                <input type="checkbox" checked={!!i.blindInvert} onChange={e => onChange({ blindInvert: e.target.checked || undefined })} />
                <span>Datenpunkt meldet 100 = geschlossen</span>
            </label>
            <label className="field compact">
                <span>Wert für ganz offen</span>
                <input
                    type="number"
                    value={i.blindMax ?? 100}
                    onChange={e => {
                        const v = Number(e.target.value);
                        if (v > 0) onChange({ blindMax: v === 100 ? undefined : v });
                    }}
                />
            </label>
            <StateIdField label="Stopp (optional)" value={i.blindStopId} roleHint="button.stop" onChange={blindStopId => onChange({ blindStopId: blindStopId || undefined })} />
            <StateIdField label="Lamellen (optional, Jalousie)" value={i.tiltId} roleHint="level.tilt" onChange={tiltId => onChange({ tiltId: tiltId || undefined })} />
            {i.tiltId && (
                <label className="field check">
                    <input type="checkbox" checked={!!i.tiltInvert} onChange={e => onChange({ tiltInvert: e.target.checked || undefined })} />
                    <span>Lamellen melden 100 = geschlossen</span>
                </label>
            )}
            <div className="hint-small">
                Position nach ioBroker-Art: 0 = zu, 100 = offen (sonst Haken setzen). 1×1: ein Tipp öffnet das Rollladen-Menü wie in der 3D-Ansicht; breiter mit ▲ ■ ▼; ab 2 Zeilen das Fenster
                ziehen, um die Höhe zu setzen, und ein Regler für die Lamellen.
            </div>
        </>
    );
}
