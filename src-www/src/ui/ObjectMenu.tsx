import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { create } from 'zustand';
import type { Behavior, MenuDef, MenuItem, Opening } from '../model/types';
import { formatMeasurement, menuButtonValue, parseConfiguredValue } from '../model/behaviors';
import { setStateValue, useStateValue } from '../iobroker/connect';
import { normalizeValue } from '../iobroker/backend';
import { useEditor } from '../model/store';

export type MenuBehavior = Extract<Behavior, { type: 'menu' }>;

/** The object menu that is open in the viewer, and where it was opened (screen point). */
export const useObjectMenu = create<{ open: { objectId?: string; behaviorId?: string; menu?: MenuDef; x: number; y: number } | null }>(() => ({ open: null }));

export function openObjectMenu(objectId: string, behaviorId: string, x: number, y: number) {
    useObjectMenu.setState({ open: { objectId, behaviorId, x, y } });
}

/** Opens a menu that is not stored at an object (e.g. the shutter menu of a window). */
export function openMenuAt(menu: MenuDef, x: number, y: number) {
    useObjectMenu.setState({ open: { menu, x, y } });
}

/** Shutter values: fully open / closed in the datapoint's terms. */
export function blindValues(o: Opening): { open: number; closed: number; max: number } {
    const max = o.blindMax || 100;
    return o.blindInvert ? { open: 0, closed: max, max } : { open: max, closed: 0, max };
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
    const menu = useEditor(s => {
        if (!open) return null;
        if (open.menu) return open.menu;
        if (!open.objectId) return null;
        for (const f of s.project.floors) {
            const o = f.objects[open.objectId];
            const b = o?.behaviors?.find((x: Behavior) => x.id === open.behaviorId);
            if (b?.type === 'menu') return b;
        }
        return null;
    });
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
        const r = ref.current.getBoundingClientRect();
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
                    <button className="ai-close" onClick={() => useObjectMenu.setState({ open: null })} title="Schließen">
                        ×
                    </button>
                </div>
                <MenuGrid menu={menu} live />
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
                gridTemplateColumns: `repeat(${menu.cols}, ${MENU_CELL.w}px)`,
                gridAutoRows: `${MENU_CELL.h}px`,
                gap: MENU_CELL.gap,
            }}
        >
            {menu.items.map(i => (
                <div key={i.id} style={itemStyle(i)} className="menu-cell">
                    <MenuItemView item={i} live={live} />
                </div>
            ))}
            {children}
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
        case 'text':
            return (
                <div className="menu-item mi-text" style={accent}>
                    {icon}
                    {i.label}
                </div>
            );
    }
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
