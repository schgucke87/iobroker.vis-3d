import { useEffect, useState } from 'react';

/** Width limits and defaults of the editor's side bars (px). */
const LIMITS = { left: { min: 160, max: 560, def: 220 }, right: { min: 200, max: 640, def: 260 } } as const;
type Side = keyof typeof LIMITS;
const KEY = 'vis3d.sidebars';

function load(): Record<Side, number> {
    try {
        const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Record<Side, number>>;
        return { left: v.left ?? LIMITS.left.def, right: v.right ?? LIMITS.right.def };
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
    const style = { '--left-w': `${w.left}px`, '--right-w': `${w.right}px` } as React.CSSProperties;
    return { widths: w, set, reset, style };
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
