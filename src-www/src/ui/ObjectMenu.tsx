import { HealthTile } from './Health';
import { MenuEditButton } from './MenuEdit';
import type { MenuTarget } from '../model/menuTarget';
import { ApplianceTile } from './ApplianceTile';
import { WeatherTile } from './WeatherStation';
import { FloorsTile } from './HomeScreen';
import { EnergyFlowTile, PvTile } from './EnergyTiles';
import { UnraidTile } from './UnraidTile';
import { BlindTile, DoorTile } from './DoorBlindTiles';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { CameraTile } from './CameraView';
import { create } from 'zustand';
import type { Behavior, MenuDef, MenuItem, Opening } from '../model/types';
import { formatMeasurement, itemVisible, MODE_INFO, menuButtonValue, nextThermostatMode, parseConfiguredValue, thermostatMode, thermostatStep } from '../model/behaviors';
import { numberOf } from '../model/roomSensors';
import { setStateValue, useStateValue } from '../iobroker/connect';
import { normalizeValue } from '../iobroker/backend';
import { FolderTile, GroupTile, HeadingTile } from './MenuGroups';
import { useEditor } from '../model/store';
import { PlayerTile } from './PlayerTile';
import { RobotMenuExtras, RobotTile, robotMenu, useRobotPick } from '../view3d/RobotControl';

export type MenuBehavior = Extract<Behavior, { type: 'menu' }>;

/** The object menu that is open in the viewer, and where it was opened (screen point). */
export const useObjectMenu = create<{ open: { objectId?: string; behaviorId?: string; menu?: MenuDef; target?: MenuTarget; x: number; y: number } | null }>(() => ({ open: null }));

export function openObjectMenu(objectId: string, behaviorId: string, x: number, y: number) {
    useObjectMenu.setState({ open: { objectId, behaviorId, x, y } });
}

/** Opens a menu that is not stored at an object (e.g. the shutter menu of a window); `target` makes it editable. */
export function openMenuAt(menu: MenuDef, x: number, y: number, target?: MenuTarget) {
    useObjectMenu.setState({ open: { menu, x, y, target } });
}

/** Shutter values: fully open / closed in the datapoint's terms. */
export function blindValues(o: Opening): { open: number; closed: number; max: number } {
    const max = o.blindMax || 100;
    return o.blindInvert ? { open: 0, closed: max, max } : { open: max, closed: 0, max };
}

/** Lock values: [locked, unlocked] in the datapoint's terms. */
export const lockValues = (o: Opening): [boolean, boolean] => (o.lockInvert ? [true, false] : [false, true]);

/** Is the door locked (undefined while unknown)? */
export function isLocked(o: Opening, v: unknown): boolean | undefined {
    if (v === undefined || v === null) return undefined;
    const truthy = typeof v === 'string' ? v === 'true' || v === '1' : !!v;
    return o.lockInvert ? truthy : !truthy;
}

/** The menu of a door: its state, the lock and the door opener. */
export function doorMenu(o: Opening): MenuDef {
    const items: MenuItem[] = [];
    let y = 0;
    const [locked, unlocked] = lockValues(o);
    const status: MenuItem[] = [];
    if (o.stateId) status.push({ id: 'state', kind: 'value', label: 'Tür', icon: '🚪', stateId: o.stateId, textTrue: o.invert ? 'zu' : 'offen', textFalse: o.invert ? 'offen' : 'zu', decimals: 0, x: 0, y, w: 1, h: 1 });
    if (o.lockId)
        status.push({ id: 'lockstate', kind: 'value', label: 'Schloss', icon: '🔑', stateId: o.lockId, textTrue: o.lockInvert ? 'abgeschlossen' : 'offen', textFalse: o.lockInvert ? 'offen' : 'abgeschlossen', decimals: 0, x: 0, y, w: 1, h: 1 });
    // each on its own full row: "abgeschlossen" and "Aufschließen" do not fit half the width
    for (const it of status) items.push({ ...it, x: 0, y: y++, w: 2 });
    if (o.lockId) {
        items.push({ id: 'lock', kind: 'button', label: 'Abschließen', icon: '🔒', stateId: o.lockId, mode: 'set', value: String(locked), x: 0, y: y++, w: 2, h: 1, color: '#c0392b' });
        items.push({ id: 'unlock', kind: 'button', label: 'Aufschließen', icon: '🔓', stateId: o.lockId, mode: 'set', value: String(unlocked), x: 0, y: y++, w: 2, h: 1, color: '#2e8b57' });
    }
    if (o.openerId) {
        items.push({ id: 'open', kind: 'push', label: 'Türöffner (halten)', icon: '🚪', stateId: o.openerId, x: 0, y, w: 2, h: 1 });
        y++;
    }
    // own elements below
    const extra = o.menu?.items ?? [];
    for (const it of extra) items.push({ ...it, id: `x-${it.id}`, y: it.y + y });
    const cols = Math.max(2, extra.length ? (o.menu?.cols ?? 2) : 2);
    return { title: o.menu?.title || 'Tür', icon: o.menu?.icon, cols, items };
}

/** The menu of a window's roller shutter: up, (stop,) down, half and the position. */
export function blindMenu(o: Opening): MenuDef {
    const v = blindValues(o);
    const id = o.blindId!;
    const items: MenuItem[] = [
        { id: 'up', kind: 'button', label: 'Auf', icon: '▲', stateId: id, mode: 'set', value: String(v.open), x: 0, y: 0, w: 1, h: 1 },
        ...(o.blindStopId
            ? [{ id: 'stop', kind: 'button' as const, label: 'Stopp', icon: '■', stateId: o.blindStopId, mode: 'set' as const, value: 'true', x: 1, y: 0, w: 1, h: 1 }]
            : [{ id: 'half', kind: 'button' as const, label: 'Halb', icon: '◧', stateId: id, mode: 'set' as const, value: String(v.max / 2), x: 1, y: 0, w: 1, h: 1 }]),
        { id: 'down', kind: 'button', label: 'Zu', icon: '▼', stateId: id, mode: 'set', value: String(v.closed), x: 2, y: 0, w: 1, h: 1 },
        {
            id: 'pos',
            kind: 'slider',
            label: o.blindInvert ? 'Geschlossen' : 'Offen',
            icon: '🪟',
            stateId: id,
            min: 0,
            max: v.max,
            step: v.max / 20,
            unit: v.max === 100 ? '%' : '',
            decimals: 0,
            x: 0,
            y: 1,
            w: 3,
            h: 1,
        },
    ];
    return { title: 'Rollladen', cols: 3, items };
}

export const MENU_CELL = { w: 96, h: 72, gap: 8 };

/** Grid placement of an item. */
export const itemStyle = (i: MenuItem): CSSProperties => ({ gridColumn: `${i.x + 1} / span ${i.w}`, gridRow: `${i.y + 1} / span ${i.h}` });

export const menuRows = (items: MenuItem[]) => Math.max(1, ...items.map(i => i.y + i.h));

/** The menu popup in the viewer: flies open from the tapped object. */
export function ObjectMenuPopup() {
    const open = useObjectMenu(s => s.open);
    const found = useEditor(s => {
        if (!open) return null;
        if (open.menu) return open.menu;
        if (!open.objectId) return null;
        for (const f of s.project.floors) {
            const o = f.objects[open.objectId];
            const b = o?.behaviors?.find((x: Behavior) => x.id === open.behaviorId);
            if (b?.type === 'menu' || b?.type === 'robot') return b;
        }
        return null;
    });
    const robotName = useEditor(s => (open?.objectId ? s.project.floors.find(f => f.objects[open.objectId!])?.objects[open.objectId!]?.name : undefined));
    const robot = found && 'type' in found && found.type === 'robot' ? found : null;
    // menus with own elements can be edited right here (not the automatic robot / shutter menus)
    const editTarget: MenuTarget | undefined =
        open?.target ?? (open?.objectId && open.behaviorId && found && !robot && !open.menu ? { kind: 'object', objectId: open.objectId, behaviorId: open.behaviorId } : undefined);
    const menu = useMemo(() => (robot ? robotMenu(robot, robotName || 'Saugroboter') : (found as MenuDef | null)), [found, robot, robotName]);
    const closeMenu = () => useObjectMenu.setState({ open: null });

    // picking for a robot (from its menu element) needs the view free
    const picking = useRobotPick(s => !!s.pick);
    useEffect(() => {
        if (picking) useObjectMenu.setState({ open: null });
    }, [picking]);
    const ref = useRef<HTMLDivElement>(null);
    const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
    useEffect(() => {
        if (!open) return;
        const close = (e: KeyboardEvent) => e.key === 'Escape' && useObjectMenu.setState({ open: null });
        window.addEventListener('keydown', close);
        return () => window.removeEventListener('keydown', close);
    }, [open]);
    // keep the card on screen, centred on the tap where possible
    useEffect(() => {
        if (!open || !ref.current) return;
        // offset sizes: the card is still scaled down by its fly-in animation
        const r = { width: ref.current.offsetWidth, height: ref.current.offsetHeight };
        const m = 10;
        setPos({
            left: Math.min(Math.max(m, open.x - r.width / 2), window.innerWidth - r.width - m),
            top: Math.min(Math.max(m, open.y - r.height - 16), window.innerHeight - r.height - m),
        });
    }, [open, menu]);
    if (!open || !menu) return null;
    const origin = pos ? `${open.x - pos.left}px ${open.y - pos.top}px` : 'center';
    return (
        <div className="object-menu-backdrop" onPointerDown={e => e.target === e.currentTarget && useObjectMenu.setState({ open: null })}>
            <div
                ref={ref}
                key={`${open.objectId}${open.behaviorId}${open.x}${open.y}`}
                className={`object-menu ${pos ? 'shown' : ''}`}
                style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, transformOrigin: origin }}
            >
                <div className="object-menu-head">
                    <strong>{menu.title || 'Menü'}</strong>
                    {editTarget && <MenuEditButton target={editTarget} onOpen={closeMenu} />}
                    <button className="ai-close" onClick={() => useObjectMenu.setState({ open: null })} title="Schließen">
                        ×
                    </button>
                </div>
                {menu.items.length > 0 && <MenuGrid menu={menu} live />}
                {robot && open.objectId && <RobotMenuExtras b={robot} objectId={open.objectId} close={closeMenu} />}
            </div>
        </div>
    );
}

/** The items on their grid; `live` makes them operable. */
export function MenuGrid({ menu, live, children }: { menu: MenuDef; live: boolean; children?: React.ReactNode }) {
    return (
        <div
            className="menu-grid"
            style={{
                // narrower cells on phones (see --menu-cell-w in the styles)
                gridTemplateColumns: `repeat(${menu.cols}, var(--menu-cell-w, ${MENU_CELL.w}px))`,
                gridAutoRows: `${MENU_CELL.h}px`,
                gap: MENU_CELL.gap,
            }}
        >
            {menu.items.map(i => (
                <MenuCell key={i.id} item={i} live={live} />
            ))}
            {children}
        </div>
    );
}

/** Whether an element is shown now (its visibility datapoint, if it has one). */
export function useItemVisible(i: MenuItem | undefined): boolean {
    const v = useStateValue(i?.visibleId || undefined);
    return !i || itemVisible(i, v);
}

/** One grid cell; an element hidden by its datapoint leaves its place empty, so the others do not move. */
export function MenuCell({ item: i, live }: { item: MenuItem; live: boolean }) {
    if (!useItemVisible(i)) return null;
    return (
        <div style={itemStyle(i)} className="menu-cell">
            <MenuItemView item={i} live={live} />
        </div>
    );
}

export function MenuItemView({ item: i, live }: { item: MenuItem; live: boolean }) {
    const v = useStateValue(i.stateId || undefined);
    const accent = i.color ? ({ '--accent-item': i.color } as CSSProperties) : undefined;
    const icon = i.icon ? <span className="mi-icon">{i.icon}</span> : null;
    switch (i.kind) {
        case 'button': {
            const on = i.mode !== 'set' && normalizeValue(v) > 0;
            return (
                <button
                    className={`menu-item mi-button ${on ? 'on' : ''}`}
                    style={accent}
                    onClick={() => live && i.stateId && setStateValue(i.stateId, menuButtonValue(i, v))}
                >
                    {icon}
                    <span className="mi-label">{i.label}</span>
                    {i.mode !== 'set' && i.stateId && <span className="mi-state">{v === undefined ? '–' : on ? 'an' : 'aus'}</span>}
                </button>
            );
        }
        case 'push':
            return <PushButton item={i} live={live} />;
        case 'value':
            return (
                <div className="menu-item mi-value" style={accent}>
                    <span className="mi-label">
                        {icon}
                        {i.label}
                    </span>
                    <span className="mi-number">{formatMeasurement(v, i)}</span>
                </div>
            );
        case 'slider':
            return <Slider item={i} live={live} value={v} />;
        case 'camera':
            return <CameraTile item={i} live={live} />;
        case 'thermostat':
            return <Thermostat item={i} live={live} value={v} />;
        case 'robot':
            return <RobotTile item={i} live={live} />;
        case 'player':
            return <PlayerTile item={i} live={live} />;
        case 'appliance':
            return <ApplianceTile item={i} />;
        case 'weather':
            return <WeatherTile item={i} live={live} />;
        case 'floors':
            return <FloorsTile item={i} live={live} />;
        case 'energy':
            return <EnergyFlowTile item={i} live={live} />;
        case 'pv':
            return <PvTile item={i} live={live} />;
        case 'unraid':
            return <UnraidTile item={i} live={live} />;
        case 'door':
            return <DoorTile item={i} live={live} />;
        case 'blind':
            return <BlindTile item={i} live={live} />;
        case 'group':
            return <GroupTile item={i} live={live} />;
        case 'folder':
            return <FolderTile item={i} live={live} />;
        case 'heading':
            return <HeadingTile item={i} />;
        case 'health':
            return <HealthTile label={i.label} live={live} rows={i.h} cols={i.w} />;
        case 'text':
            return (
                <div className="menu-item mi-text" style={accent}>
                    {icon}
                    {i.label}
                </div>
            );
    }
}

const ARC = 0.75; // the ring is open at the bottom (270°)
const R = 40;
const CIRC = 2 * Math.PI * R;

/**
 * Thermostat: the set temperature on a ring, − and + to change it (several
 * taps are collected and written once), the measured temperature below and a
 * flame while it heats.
 */
function Thermostat({ item: i, live, value }: { item: MenuItem; live: boolean; value: unknown }) {
    const actual = numberOf(useStateValue(i.actualId || undefined));
    const heatVal = useStateValue(i.heatingId || undefined);
    const modeVal = useStateValue(i.modeId || undefined);
    const mode = i.modeId ? thermostatMode(i, modeVal) : undefined;
    const cooling = mode === 'cool';
    const off = mode === 'off';
    // the device is working (valve open, compressor running)
    const active = !!i.heatingId && normalizeValue(heatVal) > 0 && !off;
    const activeIcon = cooling ? '❄️' : '🔥';
    const min = i.min ?? 5;
    const max = i.max ?? 30;
    const step = i.step ?? 0.5;
    const set = numberOf(value as never);
    const [pending, setPending] = useState<number | null>(null);
    const write = useRef<ReturnType<typeof setTimeout>>(undefined);
    const forget = useRef<ReturnType<typeof setTimeout>>(undefined);
    useEffect(() => {
        // the new value arrived: show what the device reports again
        if (pending !== null && set !== undefined && Math.abs(set - pending) < 1e-6) setPending(null);
    }, [set, pending]);
    useEffect(
        () => () => {
            clearTimeout(write.current);
            clearTimeout(forget.current);
        },
        [],
    );
    const shown = pending ?? set;
    const press = (dir: number) => {
        if (!live || !i.stateId) return;
        const next = thermostatStep(shown ?? actual ?? 20, dir, step, min, max);
        setPending(next);
        clearTimeout(write.current);
        clearTimeout(forget.current);
        write.current = setTimeout(() => {
            setStateValue(i.stateId!, next);
            forget.current = setTimeout(() => setPending(null), 5000);
        }, 700);
    };
    const decimals = i.decimals ?? (step % 1 ? 1 : 0);
    const unit = i.unit || '°C';
    const frac = shown === undefined ? 0 : Math.min(1, Math.max(0, (shown - min) / (max - min || 1)));
    const tint = off ? '#8a8f98' : active ? (cooling ? '#2f8fdd' : '#e8743b') : cooling ? '#2f8fdd' : i.color;
    const style = (tint ? { '--accent-item': tint } : {}) as CSSProperties;
    const modeButton = i.modeId ? (
        <button
            className="mi-thermo-mode"
            disabled={!live}
            title={`Modus: ${mode ? MODE_INFO[mode].label : 'unbekannt'} – antippen zum Wechseln`}
            onClick={() => {
                if (!live || !i.modeId) return;
                setStateValue(i.modeId, nextThermostatMode(i, mode).value);
            }}
        >
            {mode ? MODE_INFO[mode].icon : '?'}
            <span>{mode ? MODE_INFO[mode].label : 'Modus'}</span>
        </button>
    ) : null;
    const minus = (
        <button className="mi-thermo-btn" disabled={!live} onClick={() => press(-1)} title="kälter">
            −
        </button>
    );
    const plus = (
        <button className="mi-thermo-btn" disabled={!live} onClick={() => press(1)} title="wärmer">
            +
        </button>
    );
    const setText = shown === undefined ? '–' : formatMeasurement(shown, { decimals, unit: '' }).trim();
    const actualText = actual !== undefined ? `Ist ${formatMeasurement(actual, { decimals: 1, unit })}` : '';
    if (i.h < 2) {
        // one row: − set temperature +
        return (
            <div className={`menu-item mi-thermostat row ${pending !== null ? 'pending' : ''}`} style={style}>
                {modeButton ? (
                    <span className="mi-label">{modeButton}</span>
                ) : (
                    <span className="mi-label">
                        {i.icon && <span className="mi-icon">{i.icon}</span>}
                        {i.label}
                        {active && ` ${activeIcon}`}
                    </span>
                )}
                <div className="mi-thermo-line">
                    {minus}
                    <span className="mi-thermo-set">
                        {setText}
                        <small>{unit}</small>
                    </span>
                    {plus}
                </div>
                {actualText && <span className="mi-thermo-actual">{actualText}</span>}
            </div>
        );
    }
    return (
        <div className={`menu-item mi-thermostat ${pending !== null ? 'pending' : ''}`} style={style}>
            <span className="mi-label">
                {i.icon && <span className="mi-icon">{i.icon}</span>}
                {i.label}
                {active && <span title={cooling ? 'kühlt' : 'heizt'}> {activeIcon}</span>}
            </span>
            <div className="mi-thermo-dial">
                <svg viewBox="0 0 100 100">
                    <circle className="track" cx="50" cy="50" r={R} strokeDasharray={`${ARC * CIRC} ${CIRC}`} transform="rotate(135 50 50)" />
                    <circle className="fill" cx="50" cy="50" r={R} strokeDasharray={`${ARC * CIRC * frac} ${CIRC}`} transform="rotate(135 50 50)" />
                </svg>
                <div className="mi-thermo-center">
                    <span className="mi-thermo-set">
                        {setText}
                        <small>{unit}</small>
                    </span>
                    {actualText && <span className="mi-thermo-actual">{actualText}</span>}
                </div>
                <div className="mi-thermo-buttons">
                    {minus}
                    {modeButton}
                    {plus}
                </div>
            </div>
        </div>
    );
}

/** Taster: writes the press value while held, the release value when let go. */
function PushButton({ item: i, live }: { item: MenuItem; live: boolean }) {
    const [down, setDown] = useState(false);
    const press = (on: boolean) => {
        if (!live || !i.stateId || down === on) return;
        setDown(on);
        setStateValue(i.stateId, parseConfiguredValue(on ? (i.value ?? 'true') : (i.release ?? 'false')));
    };
    return (
        <button
            className={`menu-item mi-push ${down ? 'on' : ''}`}
            style={i.color ? ({ '--accent-item': i.color } as CSSProperties) : undefined}
            onPointerDown={e => {
                (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
                press(true);
            }}
            onPointerUp={() => press(false)}
            onPointerCancel={() => press(false)}
            onLostPointerCapture={() => press(false)}
            onContextMenu={e => e.preventDefault()}
        >
            {i.icon && <span className="mi-icon">{i.icon}</span>}
            <span className="mi-label">{i.label}</span>
        </button>
    );
}

function Slider({ item: i, live, value }: { item: MenuItem; live: boolean; value: unknown }) {
    const min = i.min ?? 0;
    const max = i.max ?? 100;
    const cur = typeof value === 'number' ? value : Number(value) || min;
    const [drag, setDrag] = useState<number | null>(null);
    const shown = drag ?? cur;
    const commit = () => {
        if (drag !== null && live && i.stateId) setStateValue(i.stateId, drag);
        setDrag(null);
    };
    return (
        <div className="menu-item mi-slider" style={i.color ? ({ '--accent-item': i.color } as CSSProperties) : undefined}>
            <span className="mi-label">
                {i.icon && <span className="mi-icon">{i.icon}</span>}
                {i.label} <b>{formatMeasurement(shown, { decimals: i.decimals ?? 0, unit: i.unit })}</b>
            </span>
            <input
                type="range"
                min={min}
                max={max}
                step={i.step ?? 1}
                value={shown}
                disabled={!live}
                onChange={e => setDrag(Number(e.target.value))}
                onPointerUp={commit}
                onKeyUp={commit}
                onBlur={commit}
            />
        </div>
    );
}
