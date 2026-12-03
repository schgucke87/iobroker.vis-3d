import { useEffect, useState } from 'react';

/** Width limits and defaults of the editor's side bars (px). */
const LIMITS = { left: { min: 160, max: 560, def: 220 }, right: { min: 200, max: 640, def: 260 } } as const;
type Side = keyof typeof LIMITS;
const KEY = 'vis3d.sidebars';

interface Stored {
    left: number;
    right: number;
    /** Side bars folded away. */
    leftCollapsed?: boolean;
    rightCollapsed?: boolean;
}

function load(): Stored {
    try {
        const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Stored>;
        return { left: v.left ?? LIMITS.left.def, right: v.right ?? LIMITS.right.def, leftCollapsed: v.leftCollapsed, rightCollapsed: v.rightCollapsed };
    } catch {
        return { left: LIMITS.left.def, right: LIMITS.right.def };
    }
}

/** Widths of the side bars, remembered in the browser; as CSS variables for the editor grid. */
export function useSidebarWidths() {
    const [w, setW] = useState(load);
    useEffect(() => {
        try {
            localStorage.setItem(KEY, JSON.stringify(w));
        } catch {
            /* storage blocked */
        }
        // canvases (three.js, the plan) measure their size on resize events
        window.dispatchEvent(new Event('resize'));
    }, [w]);
    const set = (side: Side, px: number) => setW(cur => ({ ...cur, [side]: Math.round(Math.min(LIMITS[side].max, Math.max(LIMITS[side].min, px))) }));
    const reset = (side: Side) => setW(cur => ({ ...cur, [side]: LIMITS[side].def }));
    const toggle = (side: Side) => setW(cur => ({ ...cur, [`${side}Collapsed`]: !cur[`${side}Collapsed`] || undefined }));
    // a folded side bar takes no space (inline, so it wins over the stored width)
    const style = { '--left-w': `${w.leftCollapsed ? 0 : w.left}px`, '--right-w': `${w.rightCollapsed ? 0 : w.right}px` } as React.CSSProperties;
    const className = `${w.leftCollapsed ? 'collapsed-left' : ''} ${w.rightCollapsed ? 'collapsed-right' : ''}`;
    return { widths: w, set, reset, toggle, collapsed: { left: !!w.leftCollapsed, right: !!w.rightCollapsed }, style, className };
}

/** Drag handle on the inner edge of a side bar; double-click restores the default width. */
export function Resizer({ side, width, onResize, onReset }: { side: Side; width: number; onResize: (px: number) => void; onReset: () => void }) {
    return (
        <div
            className={`resizer resizer-${side}`}
            title="Ziehen, um die Breite zu ändern · Doppelklick: Standardbreite"
            onDoubleClick={onReset}
            onPointerDown={e => {
                e.preventDefault();
                const startX = e.clientX;
                const start = width;
                const el = e.currentTarget;
                el.setPointerCapture(e.pointerId);
                el.classList.add('active');
                const move = (ev: PointerEvent) => onResize(side === 'left' ? start + ev.clientX - startX : start - (ev.clientX - startX));
                const up = () => {
                    el.classList.remove('active');
                    el.removeEventListener('pointermove', move);
                    el.removeEventListener('pointerup', up);
                };
                el.addEventListener('pointermove', move);
                el.addEventListener('pointerup', up);
            }}
        />
    );
}

const SPLIT_KEY = 'vis3d.split';
const SPLIT_LIMITS = { min: 0.15, max: 0.85, def: 0.5 };

/** Share of the 2D plan in the "2D | 3D" view (0…1), remembered in the browser; as CSS variables for the grid. */
export function useSplit() {
    const [f, setF] = useState(() => {
        try {
            const v = Number(localStorage.getItem(SPLIT_KEY));
            return v >= SPLIT_LIMITS.min && v <= SPLIT_LIMITS.max ? v : SPLIT_LIMITS.def;
        } catch {
            return SPLIT_LIMITS.def;
        }
    });
    useEffect(() => {
        try {
            localStorage.setItem(SPLIT_KEY, String(f));
        } catch {
            /* storage blocked */
        }
        window.dispatchEvent(new Event('resize'));
    }, [f]);
    const set = (v: number) => setF(Math.round(Math.min(SPLIT_LIMITS.max, Math.max(SPLIT_LIMITS.min, v)) * 1000) / 1000);
    const style = { '--split-a': `${f}fr`, '--split-b': `${1 - f}fr`, '--split-pct': `${f * 100}%` } as React.CSSProperties;
    return { value: f, set, reset: () => setF(SPLIT_LIMITS.def), style };
}

/**
 * Handle between the 2D plan and the 3D view: drag to share the space, double-click for half and half.
 * Side by side it moves left/right; on narrow screens (stacked) up/down.
 */
export function SplitHandle({ onChange, onReset }: { onChange: (fraction: number) => void; onReset: () => void }) {
    return (
        <div
            className="split-handle"
            role="separator"
            title="Ziehen, um 2D und 3D aufzuteilen · Doppelklick: halb und halb"
            onDoubleClick={onReset}
            onPointerDown={e => {
                e.preventDefault();
                const el = e.currentTarget;
                const box = el.parentElement!.getBoundingClientRect();
                const stacked = getComputedStyle(el).cursor === 'row-resize';
                el.setPointerCapture(e.pointerId);
                el.classList.add('active');
                const move = (ev: PointerEvent) => onChange(stacked ? (ev.clientY - box.top) / box.height : (ev.clientX - box.left) / box.width);
                const up = () => {
                    el.classList.remove('active');
                    el.removeEventListener('pointermove', move);
                    el.removeEventListener('pointerup', up);
                    el.removeEventListener('pointercancel', up);
                };
                el.addEventListener('pointermove', move);
                el.addEventListener('pointerup', up);
                el.addEventListener('pointercancel', up);
            }}
        />
    );
}
