import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { MenuDef, MenuItem, MenuItemKind, VisibleWhen } from '../model/types';
import { useEditor } from '../model/store';
import { freeMenuCell, itemVisible } from '../model/behaviors';
import { APPLIANCE_TYPES, applianceView, formatEnd, formatRemaining, PHASE_TEXT, type ApplianceType, type RemainingUnit } from '../model/appliance';
import { uid } from '../model/ops';
import { StateIdField } from './Datapoints';
import { WeatherItemProps } from './WeatherSettings';
import { PvItemProps } from './EnergyTiles';
import { EmojiInput } from './EmojiPicker';
import { FloorsItemProps } from './HomeScreen';
import { GroupItemProps } from './MenuGroups';
import { dropCell, dropContainer, fitGroup, moveIntoGroup, settleItems } from '../model/menuGroups';
import { MENU_CELL, MenuGrid, MenuItemView, menuRows } from './ObjectMenu';
import { blockedAsMixedContent, DEFAULT_CAMERA_INSTANCE } from './CameraView';
import { useConnection, useStateValue } from '../iobroker/connect';
import { robotObjects } from '../view3d/RobotControl';
import { usePlayers } from './PlayerTile';
import { useShallow } from 'zustand/react/shallow';
import { DEFAULT_MODE_VALUES } from '../model/behaviors';
import type { CameraSource } from '../model/types';
import { UnraidItemProps } from './UnraidTile';
import { BlindItemProps, DoorItemProps } from './DoorBlindTiles';

export const MENU_KINDS: Record<MenuItemKind, { label: string; icon: string; w: number; h: number }> = {
    button: { label: 'Schalter', icon: '⏻', w: 1, h: 1 },
    push: { label: 'Taster', icon: '◉', w: 1, h: 1 },
    value: { label: 'Messwert', icon: '🌡', w: 1, h: 1 },
    slider: { label: 'Regler', icon: '☰', w: 2, h: 1 },
    text: { label: 'Text', icon: 'T', w: 2, h: 1 },
    camera: { label: 'Kamera', icon: '📷', w: 3, h: 2 },
    thermostat: { label: 'Thermostat', icon: '🌡', w: 2, h: 2 },
    robot: { label: 'Saugroboter', icon: '🤖', w: 3, h: 2 },
    player: { label: 'Musik', icon: '🎵', w: 3, h: 2 },
    health: { label: 'Systemstatus', icon: '🩺', w: 3, h: 2 },
    appliance: { label: 'Haushaltsgerät', icon: '🫧', w: 2, h: 1 },
    weather: { label: 'Wetterstation', icon: '🌦️', w: 3, h: 2 },
    floors: { label: 'Stockwerke', icon: '🏢', w: 2, h: 2 },
    energy: { label: 'Energiefluss', icon: '⚡', w: 3, h: 3 },
    pv: { label: 'PV-Anlage', icon: '☀️', w: 3, h: 2 },
    unraid: { label: 'Unraid', icon: '🖥️', w: 3, h: 2 },
    door: { label: 'Haustür', icon: '🚪', w: 2, h: 2 },
    blind: { label: 'Jalousie / Rollladen', icon: '🪟', w: 2, h: 2 },
    group: { label: 'Gruppe', icon: '🗂️', w: 3, h: 2 },
    folder: { label: 'Ordner', icon: '📁', w: 1, h: 1 },
    heading: { label: 'Überschrift', icon: '🔤', w: 99, h: 1 },
};

type Drag = { id: string; mode: 'move' | 'size'; px: number; py: number; start: MenuItem; cur: MenuItem };

/** Phones: a touch must rest this long on a widget before it moves – a swipe scrolls. */
const PRESS_MS = 320;
/** Moving further than this (px) before that: a swipe. */
const PRESS_SLOP = 8;

/** Narrow screens (phones): the editor is laid out in one column. */
export function useNarrow(query = '(max-width: 700px)') {
    const [narrow, setNarrow] = useState(() => typeof matchMedia === 'function' && matchMedia(query).matches);
    useEffect(() => {
        if (typeof matchMedia !== 'function') return;
        const m = matchMedia(query);
        const on = () => setNarrow(m.matches);
        m.addEventListener('change', on);
        return () => m.removeEventListener('change', on);
    }, [query]);
    return narrow;
}

const overlaps = (a: MenuItem, items: MenuItem[]) => items.some(b => b.id !== a.id && a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y);

/**
 * Editor for an object menu: elements are placed freely on a grid (drag to
 * move, drag the corner to resize); the panel on the right edits the selected one.
 */
/** Copies a menu item into the favourites (at the first free place). */
/** Symbols offered first for widgets. */
const ITEM_PICKS = ['💡', '⏻', '🔌', '🌡️', '🔥', '❄️', '💧', '🪟', '🚪', '🔒', '🎵', '📺', '📷', '🤖', '☀️', '⚡', '🔔', '⭐'];
const ICON_PICKS = ['☰', '💡', '🌡', '🔌', '🎵', '📷', '🪟', '🔥', '❄️', '💧', '🔒', '🚪', '⚙️', '⭐', '🤖', '📺'];

/** The symbol of a menu's label in the view: free text (an emoji) or one of the quick picks. */
export function MenuIconField({ value, onChange }: { value: string | undefined; onChange: (icon: string | undefined) => void }) {
    return (
        <label className="field compact menu-icon-field">
            <span>Symbol</span>
            <EmojiInput value={value} placeholder="☰" suggest={ICON_PICKS} onChange={onChange} />
        </label>
    );
}

export function addToFavorites(item: MenuItem) {
    const s = useEditor.getState();
    const fav = s.project.style?.favorites ?? { title: 'Favoriten', cols: 3, items: [] };
    const w = Math.min(item.w, fav.cols);
    const cell = freeMenuCell(fav.items, fav.cols, w, item.h);
    s.updateStyle({ favorites: { ...fav, items: [...fav.items, { ...item, id: uid('mi'), w, ...cell }] } });
}

export function MenuDesigner({
    menu,
    onChange,
    onClose,
    heading = 'Menü gestalten',
    favorites = false,
    intro,
    maxCols = 6,
    tools,
    onSendOut,
    sendOutLabel = 'Zurück ins Menü',
}: {
    menu: MenuDef;
    onChange: (m: Partial<MenuDef>) => void;
    onClose: () => void;
    heading?: string;
    /** Designing the favourites themselves (no "add to favourites"). */
    favorites?: boolean;
    /** A hint shown above the elements (e.g. what the door menu adds by itself). */
    intro?: string;
    /** Most columns (menus 6, the start page more). */
    maxCols?: number;
    /** Extra controls below the heading (e.g. the start page's). */
    tools?: ReactNode;
    /** Designing a group's / folder's widgets: sends one back into the menu around it. */
    onSendOut?: (item: MenuItem) => void;
    sendOutLabel?: string;
}) {
    const [sel, setSel] = useState<string | null>(menu.items[0]?.id ?? null);
    const [drag, setDrag] = useState<Drag | null>(null);
    const [preview, setPreview] = useState(false);
    const dragRef = useRef<Drag | null>(null);
    dragRef.current = drag;
    const narrow = useNarrow();
    // touch: a widget is picked up after resting the finger on it (until then a swipe scrolls)
    const press = useRef<{ id: string; x: number; y: number; timer: ReturnType<typeof setTimeout> } | null>(null);
    const [pressing, setPressing] = useState<string | null>(null);
    const endPress = () => {
        if (press.current) clearTimeout(press.current.timer);
        press.current = null;
        setPressing(null);
    };
    useEffect(() => endPress, []);
    // while a widget is dragged by touch, the page must not scroll along. The listener must already be
    // there when the finger lands (browsers decide then whether a touch may scroll), so it stays on the grid.
    const canvasRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const el = canvasRef.current;
        if (!el) return;
        const stop = (e: TouchEvent) => dragRef.current && e.cancelable && e.preventDefault();
        el.addEventListener('touchmove', stop, { passive: false });
        return () => el.removeEventListener('touchmove', stop);
    }, [preview]);
    // the grid shrinks to the width there is (phones)
    const wrapRef = useRef<HTMLDivElement>(null);
    const [avail, setAvail] = useState(0);
    useEffect(() => {
        const el = wrapRef.current;
        if (!el) return;
        const measure = () => {
            const cs = getComputedStyle(el);
            setAvail(el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight));
        };
        measure();
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        return () => ro.disconnect();
    }, [preview]);
    useEffect(() => {
        const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
        window.addEventListener('keydown', key);
        return () => window.removeEventListener('keydown', key);
    }, [onClose]);

    const items = menu.items;
    // groups follow their widgets in height; what a grown group covers moves aside
    const setItems = (next: MenuItem[]) => onChange({ items: settleItems(next, menu.cols) });
    const updateItem = (id: string, patch: Partial<MenuItem>) => setItems(items.map(i => (i.id === id ? { ...i, ...patch } : i)));
    const add = (kind: MenuItemKind) => {
        const k = MENU_KINDS[kind];
        const w = Math.min(k.w, menu.cols);
        const cell = freeMenuCell(items, menu.cols, w, k.h);
        const item: MenuItem = {
            id: uid('mi'),
            kind,
            label: k.label,
            ...cell,
            w,
            h: k.h,
            ...(kind === 'button' ? { mode: 'toggle' as const } : {}),
            ...(kind === 'value' ? { decimals: 1, unit: '' } : {}),
            ...(kind === 'slider' ? { min: 0, max: 100, step: 1, unit: '%', decimals: 0 } : {}),
            ...(kind === 'thermostat' ? { label: 'Heizung', min: 5, max: 30, step: 0.5, unit: '°C', decimals: 1 } : {}),
            ...(kind === 'player' ? { label: 'Musik', icon: '🎵', presets: 0 } : {}),
            ...(kind === 'appliance' ? { label: 'Waschmaschine', appliance: 'washer' as const } : {}),
            ...(kind === 'weather' ? { label: 'Wetter' } : {}),
            ...(kind === 'floors' ? { label: 'Stockwerke', icon: '🏢' } : {}),
            ...(kind === 'energy' ? { label: 'Energie', icon: '⚡' } : {}),
            ...(kind === 'pv' ? { label: 'PV-Anlage', icon: '☀️' } : {}),
            ...(kind === 'unraid' ? { label: 'Unraid', icon: '🖥️' } : {}),
            ...(kind === 'door' ? { label: 'Haustür' } : {}),
            ...(kind === 'blind' ? { label: 'Rollladen' } : {}),
            ...(kind === 'group' ? { label: 'Gruppe', children: [] } : {}),
            ...(kind === 'folder' ? { label: 'Ordner', icon: '📁', children: [], childCols: 3 } : {}),
            ...(kind === 'robot' ? { robotId: robotObjects(useEditor.getState().project)[0]?.id } : {}),
            ...(kind === 'camera' ? { camSource: 'cameras' as const, camInstance: DEFAULT_CAMERA_INSTANCE, camInterval: 2 } : {}),
        };
        setItems([...items, item]);
        setSel(item.id);
        showItem(item.id);
    };
    // a new or copied widget may land below what is shown
    const showItem = (id: string) => requestAnimationFrame(() => document.querySelector(`.md-item[data-id="${id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));

    const stepX = MENU_CELL.w + MENU_CELL.gap;
    const stepY = MENU_CELL.h + MENU_CELL.gap;
    const shown = items.map(i => (drag && drag.id === i.id ? drag.cur : i));
    const rows = menuRows(shown) + 1;
    const gridW = menu.cols * stepX - MENU_CELL.gap;
    const gridH = rows * stepY - MENU_CELL.gap;
    const scale = avail > 0 ? Math.min(1, avail / gridW) : 1;

    const onPointerMove = (e: React.PointerEvent) => {
        const p = press.current;
        if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > PRESS_SLOP) endPress();
        const d = dragRef.current;
        if (!d) return;
        const dx = Math.round((e.clientX - d.px) / (stepX * scale));
        const dy = Math.round((e.clientY - d.py) / (stepY * scale));
        const s = d.start;
        const cur =
            d.mode === 'move'
                ? { ...s, x: Math.min(Math.max(0, s.x + dx), menu.cols - s.w), y: Math.max(0, s.y + dy) }
                : { ...s, w: Math.min(Math.max(1, s.w + dx), menu.cols - s.x), h: Math.min(Math.max(1, s.h + dy), 4) };
        if (cur.x !== d.cur.x || cur.y !== d.cur.y || cur.w !== d.cur.w || cur.h !== d.cur.h) setDrag({ ...d, cur });
    };
    const onPointerUp = () => {
        // a short tap on a widget: select it
        if (press.current) {
            setSel(press.current.id);
            endPress();
        }
        const d = dragRef.current;
        if (!d) return;
        setDrag(null);
        // dropped onto a group or folder: into it
        const into = d.mode === 'move' ? dropContainer(items, d.cur) : null;
        if (into) {
            setItems(moveIntoGroup(items, into.id, [d.id], menu.cols, dropCell(into, d.cur)));
            setSel(into.id);
            return;
        }
        // dropped onto another element: back to where it was
        if (d.mode === 'size' && d.cur.kind === 'group' && d.cur.h !== d.start.h) {
            // lower than its widgets plus the heading row: compact, otherwise back to normal
            const normal = fitGroup({ ...d.cur, groupTight: undefined });
            const cur = d.cur.h < normal.h ? fitGroup({ ...d.cur, groupTight: true }) : normal;
            if (!overlaps(cur, items)) updateItem(d.id, cur);
            return;
        }
        if (!overlaps(d.cur, items) && (d.cur.x !== d.start.x || d.cur.y !== d.start.y || d.cur.w !== d.start.w || d.cur.h !== d.start.h)) updateItem(d.id, d.cur);
    };
    const begin = (e: React.PointerEvent, i: MenuItem, mode: Drag['mode']) => {
        e.stopPropagation();
        if (e.pointerType === 'touch' && mode === 'move') {
            // wait whether the finger rests (pick up) or swipes (the browser scrolls, then cancels the pointer)
            endPress();
            const el = e.currentTarget as HTMLElement;
            const { clientX, clientY, pointerId } = e;
            const timer = setTimeout(() => {
                press.current = null;
                setPressing(null);
                try {
                    el.setPointerCapture(pointerId);
                } catch {
                    /* the pointer is gone */
                }
                navigator.vibrate?.(12);
                setSel(i.id);
                setDrag({ id: i.id, mode, px: clientX, py: clientY, start: i, cur: i });
            }, PRESS_MS);
            press.current = { id: i.id, x: clientX, y: clientY, timer };
            setPressing(i.id);
            return;
        }
        e.preventDefault();
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        setSel(i.id);
        setDrag({ id: i.id, mode, px: e.clientX, py: e.clientY, start: i, cur: i });
    };

    const current = items.find(i => i.id === sel) ?? null;
    const dropTarget = drag?.mode === 'move' ? dropContainer(items, drag.cur) : null;
    const kinds = Object.keys(MENU_KINDS) as MenuItemKind[];
    const settings = (
        <>
            <label className="field compact">
                        <span>Titel</span>
                        <input value={menu.title} onChange={e => onChange({ title: e.target.value })} />
                    </label>
                    <label className="field compact">
                        <span>Spalten</span>
                        <input
                            type="number"
                            min={1}
                            max={maxCols}
                            value={menu.cols}
                            onChange={e => {
                                const cols = Math.min(maxCols, Math.max(1, Math.round(Number(e.target.value) || 1)));
                                // keep everything inside the narrower grid
                                onChange({ cols, items: items.map(i => ({ ...i, w: Math.min(i.w, cols), x: Math.min(i.x, cols - Math.min(i.w, cols)) })) });
                            }}
                        />
                    </label>
        </>
    );
    return (
        <div className="modal-backdrop" onPointerDown={e => e.target === e.currentTarget && onClose()}>
            <div className={`menu-designer${narrow ? ' narrow' : ''}`}>
                <div className="md-head">
                    <strong>{heading}</strong>
                    {!narrow && settings}
                    <div className="spacer" />
                    <button className={preview ? 'active' : ''} onClick={() => setPreview(!preview)} title="Menü bedienen wie in der Ansicht (schaltet echt)">
                        ▶ Ausprobieren
                    </button>
                    <button className="primary" onClick={onClose}>
                        Fertig
                    </button>
                </div>
                {narrow ? (
                    <details className="md-more">
                        <summary>⚙ Optionen</summary>
                        <div className="md-more-body">
                            {settings}
                            {intro && <div className="hint-small">{intro}</div>}
                            {tools && <div className="md-tools">{tools}</div>}
                        </div>
                    </details>
                ) : (
                    <>
                        {intro && <div className="hint-small md-intro">{intro}</div>}
                        {tools && <div className="md-tools">{tools}</div>}
                    </>
                )}
                <div className="md-add">
                    {narrow ? (
                        <select
                            className="md-add-select"
                            value=""
                            onChange={e => e.target.value && add(e.target.value as MenuItemKind)}
                            aria-label="Widget hinzufügen"
                        >
                            <option value="">＋ Widget hinzufügen …</option>
                            {kinds.map(k => (
                                <option key={k} value={k}>
                                    {MENU_KINDS[k].icon} {MENU_KINDS[k].label}
                                </option>
                            ))}
                        </select>
                    ) : (
                        kinds.map(k => (
                            <button key={k} onClick={() => add(k)}>
                                + {MENU_KINDS[k].icon} {MENU_KINDS[k].label}
                            </button>
                        ))
                    )}
                </div>
                <div className="md-body">
                    <div className="md-canvas-wrap" ref={wrapRef}>
                        {preview ? (
                            <div className="object-menu static">
                                <div className="object-menu-head">
                                    <strong>{menu.title || 'Menü'}</strong>
                                </div>
                                <MenuGrid menu={menu} live />
                            </div>
                        ) : (
                            <div className="md-canvas-fit" style={{ width: gridW * scale, height: gridH * scale }}>
                            <div
                                ref={canvasRef}
                                className="md-canvas"
                                style={{ width: gridW, height: gridH, ...(scale < 1 ? { transform: `scale(${scale})` } : {}) }}
                                onPointerMove={onPointerMove}
                                onPointerUp={onPointerUp}
                                onPointerCancel={() => {
                                    // the browser took the touch for scrolling
                                    endPress();
                                    onPointerUp();
                                }}
                                onClick={e => (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('md-cell')) && setSel(null)}
                                onContextMenu={e => e.preventDefault()}
                            >
                                {Array.from({ length: rows * menu.cols }, (_, n) => (
                                    <div
                                        key={`c${n}`}
                                        className="md-cell"
                                        style={{ left: (n % menu.cols) * stepX, top: Math.floor(n / menu.cols) * stepY, width: MENU_CELL.w, height: MENU_CELL.h }}
                                    />
                                ))}
                                {shown.map(i => (
                                    <div
                                        key={i.id}
                                        data-id={i.id}
                                        className={`md-item ${sel === i.id ? 'selected' : ''} ${pressing === i.id ? 'pressing' : ''} ${drag?.id === i.id ? 'dragging' : ''} ${drag?.id === i.id && overlaps(i, items) && !dropTarget ? 'blocked' : ''} ${dropTarget?.id === i.id ? 'drop-target' : ''} ${drag?.id === i.id && dropTarget ? 'dropping' : ''}`}
                                        style={{ left: i.x * stepX, top: i.y * stepY, width: i.w * stepX - MENU_CELL.gap, height: i.h * stepY - MENU_CELL.gap }}
                                        onPointerDown={e => begin(e, i, 'move')}
                                    >
                                        <MenuItemView item={i} live={false} />
                                        <VisibilityMark item={i} />
                                        <span className="md-resize" onPointerDown={e => begin(e, i, 'size')} title="Größe ändern" />
                                    </div>
                                ))}
                            </div>
                            </div>
                        )}
                        <div className="hint-small">
                            {preview
                                ? 'Vorschau: Schalter, Taster und Regler schalten die Datenpunkte wirklich.'
                                : narrow
                                  ? 'Antippen wählt ein Widget (Einstellungen darunter). Kurz gedrückt halten und ziehen verschiebt es, am Punkt unten rechts ziehen ändert die Größe; Wischen scrollt.'
                                  : 'Elemente ziehen zum Verschieben, an der Ecke ziehen für die Größe. Antippen in der Ansicht öffnet dieses Menü.'}
                        </div>
                    </div>
                    <div className="md-props">
                        {current ? (
                            <ItemProps
                                item={current}
                                onChange={patch => updateItem(current.id, patch)}
                                siblings={items}
                                cols={menu.cols}
                                onItems={setItems}
                                onDelete={() => {
                                    setItems(items.filter(i => i.id !== current.id));
                                    setSel(null);
                                }}
                                onFavorite={favorites ? undefined : () => addToFavorites(current)}
                                onSendOut={
                                    onSendOut
                                        ? () => {
                                              onSendOut(current);
                                              setSel(null);
                                          }
                                        : undefined
                                }
                                sendOutLabel={sendOutLabel}
                                onDuplicate={() => {
                                    const cell = freeMenuCell(items, menu.cols, current.w, current.h);
                                    const copy = { ...current, id: uid('mi'), ...cell };
                                    setItems([...items, copy]);
                                    setSel(copy.id);
                                    showItem(copy.id);
                                }}
                            />
                        ) : (
                            <div className="hint-small">{items.length ? 'Element anklicken, um es zu bearbeiten.' : 'Füge oben Schalter, Taster, Regler oder Messwerte hinzu.'}</div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}

/** Washing machine / dryer / dishwasher: kind, status, remaining time, progress, program. */
function ApplianceItemProps({ item: i, onChange }: { item: MenuItem; onChange: (p: Partial<MenuItem>) => void }) {
    const type = i.appliance ?? 'washer';
    return (
        <>
            <label className="field compact">
                <span>Gerät</span>
                <select
                    value={type}
                    onChange={e => {
                        const appliance = e.target.value as ApplianceType;
                        // follow the type with the default label as long as it was not renamed
                        const renamed = i.label && !Object.values(APPLIANCE_TYPES).some(t => t.label === i.label);
                        onChange({ appliance, ...(renamed ? {} : { label: APPLIANCE_TYPES[appliance].label }) });
                    }}
                >
                    {(Object.keys(APPLIANCE_TYPES) as ApplianceType[]).map(k => (
                        <option key={k} value={k}>
                            {APPLIANCE_TYPES[k].icon} {APPLIANCE_TYPES[k].label}
                        </option>
                    ))}
                </select>
            </label>
            <StateIdField label="Status / Betrieb" value={i.stateId} onChange={stateId => onChange({ stateId: stateId || undefined })} />
            <Num label="Läuft ab (W / Zahl)" value={i.runThreshold} fallback={5} step={1} onChange={runThreshold => onChange({ runThreshold: runThreshold === 5 ? undefined : runThreshold })} />
            <StateIdField label="Restlaufzeit" value={i.remainingId} onChange={remainingId => onChange({ remainingId: remainingId || undefined })} />
            {i.remainingId && (
                <label className="field compact">
                    <span>Restlaufzeit in</span>
                    <select value={i.remainingUnit ?? 'auto'} onChange={e => onChange({ remainingUnit: e.target.value === 'auto' ? undefined : (e.target.value as RemainingUnit) })}>
                        <option value="auto">automatisch</option>
                        <option value="min">Minuten</option>
                        <option value="s">Sekunden</option>
                        <option value="h">Stunden</option>
                        <option value="end">Endzeitpunkt (Zeitstempel)</option>
                    </select>
                </label>
            )}
            <StateIdField label="Fortschritt % (optional)" value={i.progressId} onChange={progressId => onChange({ progressId: progressId || undefined })} />
            <StateIdField label="Programm / Phase (optional)" value={i.programId} onChange={programId => onChange({ programId: programId || undefined })} />
            <AppliancePreview item={i} />
            <div className="hint-small">
                Status: ein Text wie bei Home Connect, Miele oder LG (Run, Finished, Pause, Hauptwäsche, Fertig …), ein An/Aus-Datenpunkt oder die
                Leistung einer Mess-Steckdose – Zahlen über dem Schwellwert gelten als „läuft“. Ohne Status entscheidet die Restlaufzeit. Die
                Restlaufzeit darf eine Zahl (Einheit wählen; „automatisch“ = Minuten, bei Home Connect Sekunden), „1:25“, [1, 25] oder ein
                Endzeitpunkt sein. Ab 2 Spalten Breite mit Endzeit und Programm, ab 2 Zeilen Höhe mit Fortschrittsring.
            </div>
        </>
    );
}

function AppliancePreview({ item: i }: { item: MenuItem }) {
    const status = useStateValue(i.stateId || undefined);
    const remaining = useStateValue(i.remainingId || undefined);
    const progress = useStateValue(i.progressId || undefined);
    const program = useStateValue(i.programId || undefined);
    if (!i.stateId && !i.remainingId) return null;
    const v = applianceView(i, { status, remaining, progress, program });
    const parts = [
        PHASE_TEXT[v.phase],
        v.remaining !== null ? `noch ${formatRemaining(v.remaining)}` : '',
        v.endsAt ? `fertig ${formatEnd(v.endsAt)}` : '',
        v.progress !== null ? `${Math.round(v.progress * 100)} %` : '',
        v.program,
    ].filter(Boolean);
    return <div className="hint-small">Erkannt: {parts.join(' · ')}</div>;
}

/** Designer canvas: an eye on elements with a visibility datapoint, crossed out and dimmed while hidden. */
function VisibilityMark({ item: i }: { item: MenuItem }) {
    const v = useStateValue(i.visibleId);
    if (!i.visibleId) return null;
    const shown = itemVisible(i, v);
    return (
        <span className={`md-vis-mark${shown ? '' : ' off'}`} title={shown ? 'Sichtbarkeit per Datenpunkt – zurzeit sichtbar' : 'Zurzeit ausgeblendet (Sichtbarkeits-Datenpunkt)'}>
            {shown ? '👁' : '🚫'}
        </span>
    );
}

/** Show the element only while a datapoint meets a condition. */
function VisibilityProps({ item: i, onChange }: { item: MenuItem; onChange: (p: Partial<MenuItem>) => void }) {
    const when = i.visibleWhen ?? 'on';
    return (
        <div className="md-visibility">
            <StateIdField
                label="Sichtbar abhängig von"
                value={i.visibleId}
                onChange={visibleId => onChange({ visibleId: visibleId || undefined })}
            />
            {i.visibleId && (
                <>
                    <label className="field compact">
                        <span>Sichtbar wenn</span>
                        <select value={when} onChange={e => onChange({ visibleWhen: e.target.value === 'on' ? undefined : (e.target.value as VisibleWhen) })}>
                            <option value="on">an / wahr / ≠ 0</option>
                            <option value="off">aus / falsch / 0</option>
                            <option value="eq">gleich Wert</option>
                            <option value="ne">ungleich Wert</option>
                        </select>
                    </label>
                    {(when === 'eq' || when === 'ne') && (
                        <Text label="Wert" value={i.visibleValue} placeholder="z. B. 2, playing, true" onChange={v => onChange({ visibleValue: v || undefined })} />
                    )}
                    <VisibilityNow item={i} />
                </>
            )}
        </div>
    );
}

function VisibilityNow({ item: i }: { item: MenuItem }) {
    const v = useStateValue(i.visibleId);
    const shown = itemVisible(i, v);
    return (
        <div className="hint-small">
            Aktuell: {v === undefined || v === null ? 'kein Wert (wird angezeigt)' : `${String(v)} → ${shown ? 'sichtbar' : 'ausgeblendet'}`}. Ausgeblendete Elemente
            lassen ihren Platz frei; hier im Editor bleiben sie halbtransparent sichtbar.
        </div>
    );
}

function Text(props: { label: string; value: string | undefined; placeholder?: string; onChange: (v: string) => void }) {
    return (
        <label className="field compact">
            <span>{props.label}</span>
            <input value={props.value ?? ''} placeholder={props.placeholder} onChange={e => props.onChange(e.target.value)} />
        </label>
    );
}

function Num(props: { label: string; value: number | undefined; fallback: number; step?: number; onChange: (v: number) => void }) {
    return (
        <label className="field compact">
            <span>{props.label}</span>
            <input
                type="number"
                step={props.step ?? 1}
                value={props.value ?? props.fallback}
                onChange={e => {
                    const v = parseFloat(e.target.value);
                    if (Number.isFinite(v)) props.onChange(v);
                }}
            />
        </label>
    );
}

export function ItemProps({
    item: i,
    onChange,
    onDelete,
    onDuplicate,
    onFavorite,
    siblings,
    cols,
    onItems,
    onSendOut,
    sendOutLabel,
}: {
    item: MenuItem;
    onSendOut?: () => void;
    sendOutLabel?: string;
    onChange: (p: Partial<MenuItem>) => void;
    /** The menu's items (groups take widgets out of it). */
    siblings?: MenuItem[];
    cols?: number;
    onItems?: (items: MenuItem[]) => void;
    onDelete: () => void;
    onDuplicate: () => void;
    onFavorite?: () => void;
}) {
    const [faved, setFaved] = useState(false);
    useEffect(() => setFaved(false), [i.id]);
    return (
        <>
            <label className="field compact">
                <span>Art</span>
                <select value={i.kind} onChange={e => onChange({ kind: e.target.value as MenuItemKind })}>
                    {(Object.keys(MENU_KINDS) as MenuItemKind[]).map(k => (
                        <option key={k} value={k}>
                            {MENU_KINDS[k].label}
                        </option>
                    ))}
                </select>
            </label>
            <Text label="Beschriftung" value={i.label} onChange={label => onChange({ label })} />
            <label className="field compact">
                <span>Symbol</span>
                <EmojiInput value={i.icon} placeholder={MENU_KINDS[i.kind].icon} suggest={ITEM_PICKS} onChange={icon => onChange({ icon })} />
            </label>
            {i.kind === 'camera' && <CameraProps item={i} onChange={onChange} />}
            {i.kind === 'thermostat' && (
                <>
                    <StateIdField label="Solltemperatur" value={i.stateId} roleHint="level.temperature" onChange={stateId => onChange({ stateId: stateId || undefined })} />
                    <StateIdField label="Ist-Temperatur (optional)" value={i.actualId} roleHint="value.temperature" onChange={actualId => onChange({ actualId: actualId || undefined })} />
                    <StateIdField label="Aktiv: heizt/kühlt, Ventil (optional)" value={i.heatingId} roleHint="value.valve" onChange={heatingId => onChange({ heatingId: heatingId || undefined })} />
                    <StateIdField label="Modus (optional)" value={i.modeId} roleHint="level.mode" onChange={modeId => onChange({ modeId: modeId || undefined })} />
                    {i.modeId && (
                        <>
                            <Text label="Wert Heizen" value={i.modeHeat} placeholder={DEFAULT_MODE_VALUES.heat} onChange={modeHeat => onChange({ modeHeat: modeHeat || undefined })} />
                            <Text label="Wert Kühlen" value={i.modeCool} placeholder={DEFAULT_MODE_VALUES.cool} onChange={modeCool => onChange({ modeCool: modeCool || undefined })} />
                            <Text label="Wert Auto" value={i.modeAuto} placeholder="leer = nicht anbieten" onChange={modeAuto => onChange({ modeAuto: modeAuto || undefined })} />
                            <Text label="Wert Aus" value={i.modeOff} placeholder="leer = nicht anbieten" onChange={modeOff => onChange({ modeOff: modeOff || undefined })} />
                            <ModeValueHint id={i.modeId} />
                        </>
                    )}
                    <Num label="Minimum" value={i.min} fallback={5} step={0.5} onChange={min => onChange({ min })} />
                    <Num label="Maximum" value={i.max} fallback={30} step={0.5} onChange={max => onChange({ max })} />
                    <Num label="Schritt" value={i.step} fallback={0.5} step={0.1} onChange={step => onChange({ step: step > 0 ? step : 0.5 })} />
                    <div className="hint-small">
                        Mehrmaliges Tippen auf − / + wird gesammelt und einmal geschrieben. Der Modus-Knopf wechselt reihum zwischen
                        Heizen, Kühlen (und Auto/Aus, wenn Werte eingetragen sind); die Werte sind die, die das Gerät im Modus-Datenpunkt
                        erwartet (Text oder Zahl). Im Kühlbetrieb wird das Element blau. Ist der Aktiv-Datenpunkt verknüpft, zeigt es 🔥 bzw. ❄️,
                        solange geheizt bzw. gekühlt wird. Bei 1 Zeile Höhe ohne Ring.
                    </div>
                </>
            )}
            {i.kind === 'robot' && <RobotItemProps item={i} onChange={onChange} />}
            {i.kind === 'player' && <PlayerItemProps item={i} onChange={onChange} />}
            {i.kind === 'appliance' && <ApplianceItemProps item={i} onChange={onChange} />}
            {i.kind === 'weather' && <WeatherItemProps item={i} onChange={onChange} />}
            {i.kind === 'floors' && <FloorsItemProps item={i} onChange={onChange} />}
            {i.kind === 'pv' && <PvItemProps item={i} onChange={onChange} />}
            {i.kind === 'unraid' && <UnraidItemProps item={i} onChange={onChange} />}
            {i.kind === 'door' && <DoorItemProps item={i} onChange={onChange} />}
            {i.kind === 'blind' && <BlindItemProps item={i} onChange={onChange} />}
            {i.kind === 'energy' && (
                <div className="hint-small">
                    Der Energiefluss wie in der 3D-Ansicht (PV, Netz, Haus, Akku). Ab 4 Zeilen Höhe oder 5 Spalten Breite zusätzlich die Zähler von heute; ein
                    Tipp öffnet die Auswertung. Die Datenpunkte kommen aus Gestaltung → Energiefluss.
                </div>
            )}
            {(i.kind === 'group' || i.kind === 'folder') && siblings && onItems && <GroupItemProps item={i} onChange={onChange} siblings={siblings} cols={cols ?? 3} onItems={onItems} />}
            {i.kind === 'heading' && <div className="hint-small">Eine Überschrift über die Widgets darunter – am besten über die ganze Breite.</div>}
            {i.kind === 'health' && (
                <div className="hint-small">
                    Zeigt, ob es technische Probleme gibt (Adapter gestoppt, Geräte offline, Batterien schwach, Gerätefehler). Tippen öffnet die
                    Liste. Einstellungen unter Stil → Systemstatus.
                </div>
            )}
            {i.kind !== 'text' && i.kind !== 'camera' && i.kind !== 'thermostat' && i.kind !== 'robot' && i.kind !== 'player' && i.kind !== 'health' && i.kind !== 'appliance' && i.kind !== 'weather' && i.kind !== 'floors' && i.kind !== 'energy' && i.kind !== 'pv' && i.kind !== 'unraid' && i.kind !== 'door' && i.kind !== 'blind' && i.kind !== 'group' && i.kind !== 'folder' && i.kind !== 'heading' && (
                <StateIdField
                    label="Datenpunkt"
                    value={i.stateId}
                    roleHint={i.kind === 'value' ? 'value' : i.kind === 'slider' ? 'level' : i.kind === 'push' ? 'button' : 'switch'}
                    onChange={stateId => onChange({ stateId: stateId || undefined })}
                />
            )}
            {i.kind === 'button' && (
                <>
                    <label className="field compact">
                        <span>Aktion</span>
                        <select value={i.mode ?? 'toggle'} onChange={e => onChange({ mode: e.target.value as 'toggle' | 'set' })}>
                            <option value="toggle">Umschalten</option>
                            <option value="set">Wert setzen</option>
                        </select>
                    </label>
                    {i.mode === 'set' && <Text label="Wert" value={i.value} placeholder="true, 42, Szene …" onChange={value => onChange({ value })} />}
                </>
            )}
            {i.kind === 'push' && (
                <>
                    <Text label="Wert beim Drücken" value={i.value} placeholder="true" onChange={value => onChange({ value: value || undefined })} />
                    <Text label="Wert beim Loslassen" value={i.release} placeholder="false" onChange={release => onChange({ release: release || undefined })} />
                </>
            )}
            {(i.kind === 'value' || i.kind === 'slider') && (
                <>
                    <Text label="Einheit" value={i.unit} placeholder="°C, kWh, %, l/min …" onChange={unit => onChange({ unit })} />
                    <Num label="Nachkommastellen" value={i.decimals} fallback={i.kind === 'slider' ? 0 : 1} onChange={d => onChange({ decimals: Math.max(0, Math.min(4, Math.round(d))) })} />
                </>
            )}
            {i.kind === 'value' && (
                <>
                    <Text label="Text bei wahr" value={i.textTrue} placeholder="an" onChange={textTrue => onChange({ textTrue: textTrue || undefined })} />
                    <Text label="Text bei falsch" value={i.textFalse} placeholder="aus" onChange={textFalse => onChange({ textFalse: textFalse || undefined })} />
                </>
            )}
            {i.kind === 'slider' && (
                <>
                    <Num label="Minimum" value={i.min} fallback={0} onChange={min => onChange({ min })} />
                    <Num label="Maximum" value={i.max} fallback={100} onChange={max => onChange({ max })} />
                    <Num label="Schritt" value={i.step} fallback={1} step={0.1} onChange={step => onChange({ step: step > 0 ? step : 1 })} />
                </>
            )}
            {i.kind !== 'group' && i.kind !== 'heading' && (
                <label className="field compact">
                    <span>Farbe</span>
                    <input type="color" value={i.color ?? '#3d7be0'} onChange={e => onChange({ color: e.target.value })} />
                </label>
            )}
            <VisibilityProps item={i} onChange={onChange} />
            <div className="row">
                {onFavorite && (
                    <button
                        onClick={() => {
                            onFavorite();
                            setFaved(true);
                        }}
                        title="Eine Kopie dieses Elements ins Favoriten-Menü legen"
                    >
                        {faved ? '✓ In Favoriten' : '⭐ Zu Favoriten'}
                    </button>
                )}
                <button onClick={onDuplicate}>Duplizieren</button>
                {onSendOut && (
                    <button onClick={onSendOut} title="Das Widget aus der Gruppe bzw. dem Ordner nehmen und ins Menü drumherum legen">
                        ↩ {sendOutLabel}
                    </button>
                )}
                <button className="danger" onClick={onDelete}>
                    Löschen
                </button>
            </div>
        </>
    );
}

/** Shows the mode datapoint's current value and its value list (common.states), to fill in the values. */
function ModeValueHint({ id }: { id: string }) {
    const v = useStateValue(id);
    const backend = useConnection(s => s.backend);
    const [states, setStates] = useState<string | null>(null);
    useEffect(() => {
        let alive = true;
        setStates(null);
        void backend
            ?.stateValues?.(id)
            .then(st => {
                if (!alive || !st) return;
                setStates(Object.entries(st).map(([k, name]) => (name && name !== k ? `${k} = ${name}` : k)).join(' · '));
            })
            .catch(() => undefined);
        return () => {
            alive = false;
        };
    }, [backend, id]);
    return (
        <div className="hint-small">
            Aktueller Wert: <b>{v === undefined ? '–' : String(v)}</b>
            {states && (
                <>
                    <br />
                    Mögliche Werte: {states}
                </>
            )}
        </div>
    );
}

const CAMERA_SOURCES: Record<CameraSource | 'rtsp', string> = {
    cameras: 'Kamera-Adapter (cameras)',
    mjpeg: 'MJPEG-Stream (URL)',
    snapshot: 'Bild-URL (wird neu geladen)',
    rtsp: 'RTSP-Stream …',
};

/** Settings of a camera tile. */
function CameraProps({ item: i, onChange }: { item: MenuItem; onChange: (p: Partial<MenuItem>) => void }) {
    const backend = useConnection(s => s.backend);
    const [rtsp, setRtsp] = useState(false);
    const [cams, setCams] = useState<string[] | null>(null);
    const source = i.camSource ?? 'cameras';
    const instance = i.camInstance?.trim() || DEFAULT_CAMERA_INSTANCE;
    useEffect(() => {
        let alive = true;
        setCams(null);
        if (source !== 'cameras' || !backend?.listCameras) return;
        void backend
            .listCameras(instance)
            .then(list => alive && setCams(list))
            .catch(() => alive && setCams([]));
        return () => {
            alive = false;
        };
    }, [backend, instance, source]);
    return (
        <>
            <label className="field compact">
                <span>Quelle</span>
                <select
                    value={rtsp ? 'rtsp' : source}
                    onChange={e => {
                        const v = e.target.value as CameraSource | 'rtsp';
                        setRtsp(v === 'rtsp');
                        if (v !== 'rtsp') onChange({ camSource: v });
                    }}
                >
                    {Object.entries(CAMERA_SOURCES).map(([k, label]) => (
                        <option key={k} value={k}>
                            {label}
                        </option>
                    ))}
                </select>
            </label>
            {rtsp && (
                <div className="hint-small camera-hint">
                    Browser können RTSP nicht direkt abspielen. So geht es trotzdem:
                    <br />1. Die Kamera im <b>Kamera-Adapter</b> (cameras) als RTSP-Kamera anlegen – er holt die Bilder per ffmpeg –
                    und hier Quelle „Kamera-Adapter“ wählen.
                    <br />2. Oder einen Umsetzer nutzen, der MJPEG liefert (z. B. go2rtc, auch im Kamera-Adapter zuschaltbar), und
                    dessen MJPEG-Adresse als „MJPEG-Stream“ eintragen.
                    <div className="row">
                        <button onClick={() => (setRtsp(false), onChange({ camSource: 'cameras' }))}>Kamera-Adapter</button>
                        <button onClick={() => (setRtsp(false), onChange({ camSource: 'mjpeg' }))}>MJPEG-Stream</button>
                    </div>
                </div>
            )}
            {!rtsp && source === 'cameras' && (
                <>
                    <Text label="Instanz" value={i.camInstance} placeholder={DEFAULT_CAMERA_INSTANCE} onChange={v => onChange({ camInstance: v.trim() || undefined })} />
                    {cams && cams.length > 0 ? (
                        <label className="field compact">
                            <span>Kamera</span>
                            <select value={i.camName ?? ''} onChange={e => onChange({ camName: e.target.value || undefined, label: i.label === 'Kamera' || !i.label ? e.target.value : i.label })}>
                                <option value="">– wählen –</option>
                                {cams.map(c => (
                                    <option key={c} value={c}>
                                        {c}
                                    </option>
                                ))}
                                {i.camName && !cams.includes(i.camName) && <option value={i.camName}>{i.camName}</option>}
                            </select>
                        </label>
                    ) : (
                        <Text label="Kamera" value={i.camName} placeholder="Name im Adapter, z. B. cam1" onChange={v => onChange({ camName: v.trim() || undefined })} />
                    )}
                    {cams && cams.length === 0 && <div className="hint-small">Keine Kameras in {instance} gefunden – Name von Hand eintragen.</div>}
                </>
            )}
            {!rtsp && (source === 'mjpeg' || source === 'snapshot') && (
                <>
                    <Text
                        label={source === 'mjpeg' ? 'Stream-URL' : 'Bild-URL'}
                        value={i.camUrl}
                        placeholder={source === 'mjpeg' ? 'http://kamera/video.mjpg' : 'http://kamera/snapshot.jpg'}
                        onChange={v => onChange({ camUrl: v.trim() || undefined })}
                    />
                    {blockedAsMixedContent(i.camUrl) && (
                        <div className="hint-small camera-hint">Diese Seite läuft über https: http-Adressen blockiert der Browser. Eine https-Adresse verwenden.</div>
                    )}
                    <div className="hint-small">Kameras mit Anmeldung: Browser schicken Benutzer/Passwort aus der Adresse nicht mit – dann die Kamera im Kamera-Adapter anlegen.</div>
                </>
            )}
            {!rtsp && source !== 'mjpeg' && (
                <Num label="Neues Bild alle (s)" value={i.camInterval} fallback={2} step={0.5} onChange={v => onChange({ camInterval: Math.max(0.5, v) })} />
            )}
        </>
    );
}

/** Menu element "Saugroboter": which robot (an object with the robot vacuum behaviour). */
function RobotItemProps({ item: i, onChange }: { item: MenuItem; onChange: (p: Partial<MenuItem>) => void }) {
    const robots = useEditor(useShallow(s => robotObjects(s.project).map(r => `${r.id}\u0000${r.name} (${r.floor})`)));
    return (
        <>
            <label className="field compact">
                <span>Roboter</span>
                <select value={i.robotId ?? ''} onChange={e => onChange({ robotId: e.target.value || undefined })}>
                    {!i.robotId && <option value="">{robots.length ? 'erster im Plan' : '– keiner im Plan –'}</option>}
                    {robots.map(r => {
                        const [id, name] = r.split('\u0000');
                        return (
                            <option key={id} value={id}>
                                {name}
                            </option>
                        );
                    })}
                </select>
            </label>
            <div className="hint-small">
                Zeigt Status und Akku und bietet die Befehle, die am Roboter-Objekt unter „Steuerung &amp; Status“ eingetragen sind. Ab 2 Zeilen Höhe
                auch „Hinfahren“ und „Räume“ (danach im Plan tippen). Ein Roboter-Objekt bekommt man, indem man den Saugroboter aus der
                Bibliothek platziert und ihm das Verhalten „Saugroboter (Position)“ gibt.
            </div>
        </>
    );
}

/** Menu element "Musik": which player of the squeezeboxrpc adapter. */
function PlayerItemProps({ item: i, onChange }: { item: MenuItem; onChange: (p: Partial<MenuItem>) => void }) {
    const players = usePlayers();
    const known = players?.some(p => p.base === i.playerId);
    return (
        <>
            <label className="field compact">
                <span>{i.playerPick ? 'Start-Player' : 'Player'}</span>
                <select
                    value={known || !i.playerId ? (i.playerId ?? '') : '__manual'}
                    onChange={e => {
                        const base = e.target.value;
                        if (base === '__manual') return;
                        const p = players?.find(x => x.base === base);
                        onChange({ playerId: base || undefined, ...(p && (!i.label || i.label === 'Musik' || players?.some(x => x.name === i.label)) ? { label: p.name } : {}) });
                    }}
                >
                    <option value="">{players === null ? 'suche …' : players.length ? '– wählen –' : '– keiner gefunden –'}</option>
                    {players?.map(p => (
                        <option key={p.base} value={p.base}>
                            {p.name} ({p.base.split('.').slice(0, 2).join('.')})
                        </option>
                    ))}
                    {!known && i.playerId && <option value="__manual">{i.playerId}</option>}
                </select>
            </label>
            <label className="field compact">
                <span>Pfad</span>
                <input value={i.playerId ?? ''} placeholder="squeezeboxrpc.0.Players.Kueche" onChange={e => onChange({ playerId: e.target.value.trim() || undefined })} />
            </label>
            <label className="field check">
                <input type="checkbox" checked={!!i.playerPick} onChange={e => onChange({ playerPick: e.target.checked || undefined })} />
                Player im Widget wählbar (allgemeines Widget)
            </label>
            {i.playerPick && <div className="hint-small">Der Player oben ist dann nur der Start-Player. In der Ansicht wählt man über den Namen im Widget; die Wahl merkt sich jedes Gerät. Gut für den Startbildschirm.</div>}
            <Num label="Preset-Tasten (0–6)" value={i.presets} fallback={0} step={1} onChange={v => onChange({ presets: Math.max(0, Math.min(6, Math.round(v))) || undefined })} />
            <div className="hint-small">
                Für Player des Adapters squeezeboxrpc (Lyrion / Logitech Media Server, Squeezebox, piCorePlayer …). Zeigt Cover, Titel, Fortschritt
                und bietet Play/Pause, Vor/Zurück, Zufall, Wiederholen, Ein/Aus und Lautstärke. Bei 1 Zeile Höhe nur Titel, Play/Pause und Weiter;
                die Preset-Tasten (btnPreset_1…) erscheinen ab 3 Zeilen Höhe.
            </div>
        </>
    );
}
