import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { useEditor } from '../model/store';
import type { Project } from '../model/types';
import { MenuGrid } from './ObjectMenu';
import { MenuDesigner } from './MenuDesigner';
import { MenuEditButton } from './MenuEdit';

function load<T>(key: string, fallback: T): T {
    try {
        const v = localStorage.getItem(key);
        return v === null ? fallback : (JSON.parse(v) as T);
    } catch {
        return fallback;
    }
}
function save(key: string, v: unknown) {
    try {
        localStorage.setItem(key, JSON.stringify(v));
    } catch {
        /* private mode */
    }
}

// ---------- favourites ----------

/** Favourites menu in the 3D view: always there, folds down to its title bar. */
export function FavoritesPanel({ inline = false }: { inline?: boolean }) {
    const fav = useEditor(s => s.project.style?.favorites);
    const [open, setOpen] = useState(() => load('vis3d.favOpen', true));
    if (!fav || fav.hidden || !fav.items.length) return null;
    const toggle = () => {
        save('vis3d.favOpen', !open);
        setOpen(!open);
    };
    return (
        <div className={`favorites ${open ? 'open' : ''} ${inline ? 'inline' : ''}`}>
            <div className="fav-head-row">
                <button className="fav-head" onClick={toggle} title={open ? 'Einklappen' : 'Aufklappen'}>
                    <span className="chev">{open ? '▾' : '▸'}</span> ⭐ {fav.title || 'Favoriten'}
                </button>
                {open && <MenuEditButton target={{ kind: 'favorites' }} />}
            </div>
            {open && (
                <div className="fav-body">
                    <MenuGrid menu={fav} live />
                </div>
            )}
        </div>
    );
}

/** Gestaltung → Favoriten. */
export function FavoritesSettings() {
    const fav = useEditor(s => s.project.style?.favorites);
    const [design, setDesign] = useState(false);
    const editInView = useEditor(s => s.project.style?.menuEditInView !== false);
    const def = fav ?? { title: 'Favoriten', cols: 3, items: [] };
    const set = (patch: Partial<typeof def>) => useEditor.getState().updateStyle({ favorites: { ...def, ...patch } });
    return (
        <>
            <div className="hint-small">
                Ein Menü, das in der Ansicht immer oben links steht (im Editor unten links, einklappbar): Schalter, Taster, Regler und Messwerte. Elemente aus Objekt-Menüs lassen sich
                dort mit „⭐ Zu Favoriten“ übernehmen.
            </div>
            <div className="row">
                <button className="primary" onClick={() => setDesign(true)}>
                    ⭐ Favoriten gestalten …
                </button>
                <span className="hint-small">{def.items.length} Elemente</span>
            </div>
            {def.items.length > 0 && (
                <label className="field check">
                    <input type="checkbox" checked={!def.hidden} onChange={e => set({ hidden: !e.target.checked || undefined })} />
                    <span>In der 3D-Ansicht zeigen</span>
                </label>
            )}
            <label className="field check">
                <input
                    type="checkbox"
                    checked={editInView}
                    onChange={e => useEditor.getState().updateStyle({ menuEditInView: e.target.checked ? undefined : false })}
                />
                <span>Menüs und Favoriten in der Ansicht bearbeiten (✎)</span>
            </label>
            <div className="hint-small">Zeigt in Objekt-, Raum- und Tür-Menüs sowie bei den Favoriten einen ✎, der den Menü-Designer direkt in der Ansicht öffnet. Für Wandtablets abschalten.</div>
            {design && <MenuDesigner heading="Favoriten gestalten" favorites menu={def} onChange={patch => set(patch)} onClose={() => setDesign(false)} />}
        </>
    );
}

// ---------- label filter ----------

/** Built-in label groups next to the categories of the measurement labels. */
export const ROOM_LABELS = '__rooms';
export const PV_LABELS = '__pv';
export const LOCK_LABELS = '__locks';
export const NO_CATEGORY = '';

/** How the values on a room label are arranged: next to the name in one line, or one below the other. */
export type RoomLabelLayout = 'row' | 'column';

export const useLabelFilter = create<{ hidden: string[]; roomLayout: RoomLabelLayout }>(() => ({
    hidden: load<string[]>('vis3d.hiddenLabels', []),
    roomLayout: load<RoomLabelLayout>('vis3d.roomLabelLayout', 'column'),
}));

export function setRoomLabelLayout(roomLayout: RoomLabelLayout) {
    save('vis3d.roomLabelLayout', roomLayout);
    useLabelFilter.setState({ roomLayout });
}

export function setLabelHidden(cat: string, hide: boolean) {
    const cur = useLabelFilter.getState().hidden.filter(c => c !== cat);
    const hidden = hide ? [...cur, cat] : cur;
    save('vis3d.hiddenLabels', hidden);
    useLabelFilter.setState({ hidden });
}

/** Is a label of this category shown? */
export const useLabelShown = (cat: string | undefined) => useLabelFilter(s => !s.hidden.includes(cat ?? NO_CATEGORY));

/** The label categories used in a project (measurement labels; '' = without category). */
export function labelCategories(p: Project): string[] {
    const cats = new Set<string>();
    for (const f of p.floors)
        for (const o of Object.values(f.objects)) for (const b of o.behaviors ?? []) if (b.type === 'label') cats.add(b.category?.trim() ?? NO_CATEGORY);
    return [...cats].sort((a, b) => (a === NO_CATEGORY ? 1 : b === NO_CATEGORY ? -1 : a.localeCompare(b, 'de')));
}

/** "🏷 Labels" in the floor switcher: show/hide labels by category. */
export function LabelFilterButton() {
    const project = useEditor(s => s.project);
    const hidden = useLabelFilter(s => s.hidden);
    const roomLayout = useLabelFilter(s => s.roomLayout);
    const [open, setOpen] = useState(false);
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!open) return;
        const close = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
        window.addEventListener('pointerdown', close);
        return () => window.removeEventListener('pointerdown', close);
    }, [open]);
    const hasPv = project.floors.some(f => f.roof?.features?.some(x => x.type === 'pv'));
    const hasLocks = project.floors.some(f => Object.values(f.walls).some(w => w.openings.some(o => o.lockId)));
    const groups: [string, string][] = [
        [ROOM_LABELS, 'Räume (Name, Klima, Melder)'],
        ...labelCategories(project).map(c => [c, c || 'Ohne Kategorie'] as [string, string]),
        ...(hasPv ? [[PV_LABELS, 'PV-Leistung am Dach'] as [string, string]] : []),
        ...(hasLocks ? [[LOCK_LABELS, 'Türschlösser 🔒'] as [string, string]] : []),
    ];
    const off = groups.filter(([c]) => hidden.includes(c)).length;
    return (
        <div className="label-filter" ref={ref}>
            <button className={off ? 'active' : ''} onClick={() => setOpen(!open)} title="Labels nach Kategorie ein- und ausblenden">
                🏷 Labels{off ? ` (${off} aus)` : ''}
            </button>
            {open && (
                <div className="label-filter-menu">
                    {groups.map(([c, name]) => (
                        <label key={c || '-'} className="field check">
                            <input type="checkbox" checked={!hidden.includes(c)} onChange={e => setLabelHidden(c, !e.target.checked)} />
                            <span>{name}</span>
                        </label>
                    ))}
                    <div className="row">
                        <button className="small" onClick={() => groups.forEach(([c]) => setLabelHidden(c, false))}>
                            Alle zeigen
                        </button>
                        <button className="small" onClick={() => groups.forEach(([c]) => setLabelHidden(c, true))}>
                            Alle aus
                        </button>
                    </div>
                    <div className="label-layout">
                        <span>Raum-Werte</span>
                        <div className="segmented">
                            <button className={roomLayout === 'row' ? 'active' : ''} onClick={() => setRoomLabelLayout('row')} title="Name und Werte in einer Zeile">
                                nebeneinander
                            </button>
                            <button className={roomLayout === 'column' ? 'active' : ''} onClick={() => setRoomLabelLayout('column')} title="Jeder Wert in einer eigenen Zeile">
                                untereinander
                            </button>
                        </div>
                    </div>
                    <div className="hint-small">Kategorie am Objekt unter Verhalten → Wert anzeigen. Gilt nur auf diesem Gerät.</div>
                </div>
            )}
        </div>
    );
}
