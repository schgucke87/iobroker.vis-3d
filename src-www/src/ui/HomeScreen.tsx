/**
 * The start screen of the view: either the 3D building (as before) or a
 * page of widgets. On the widget page a storey widget leads into the 3D view
 * (flying to that storey); the home button brings the widget page back.
 */
import { useEffect, useState, type CSSProperties } from 'react';
import { create } from 'zustand';
import { useEditor } from '../model/store';
import { defaultHomeMenu } from '../model/menuTarget';
import type { Floor, MenuDef, MenuItem, Project } from '../model/types';
import { menuForWidth, mergeItems } from '../model/menuLayout';
import { MENU_CELL, MenuGrid, useObjectMenu } from './ObjectMenu';
import { MenuDesigner } from './MenuDesigner';
import { MenuEditButton, useMenuEdit } from './MenuEdit';

/** Most columns of the widget page. */
export const HOME_MAX_COLS = 8;

export const homeMode = (p: Project) => (p.style?.home?.mode === 'widgets' ? 'widgets' : '3d');

/** Whether the widget page is shown now (only in the view with mode 'widgets'). */
export const useHomeScreen = create<{ visible: boolean }>(() => ({ visible: false }));

/** Back to the start: the whole building, and the widget page when it is the start screen. */
export function goHomeScreen() {
    const s = useEditor.getState();
    s.goHome();
    s.setExplode(false);
    if (homeMode(s.project) === 'widgets') useHomeScreen.setState({ visible: true });
}

/** How long the app has to be in the background before it opens on the widget page again (ms). */
export const HOME_RESUME_AFTER = 60_000;

/**
 * An installed web app (and a browser tab) is mostly not started anew but
 * brought back – as it was left, e.g. in the 3D view. With the widget page as
 * start screen, coming back after a while opens it again, like a fresh start.
 */
export function useHomeOnResume() {
    useEffect(() => {
        let hiddenAt = document.visibilityState === 'hidden' ? Date.now() : 0;
        const back = () => {
            if (homeMode(useEditor.getState().project) !== 'widgets' || useHomeScreen.getState().visible) return;
            if (useMenuEdit.getState().target) return; // a page being designed stays
            useObjectMenu.setState({ open: null });
            goHomeScreen();
        };
        const onVisibility = () => {
            if (document.visibilityState === 'hidden') {
                hiddenAt = Date.now();
                return;
            }
            if (hiddenAt && Date.now() - hiddenAt >= HOME_RESUME_AFTER) back();
            hiddenAt = 0;
        };
        // restored from the back/forward cache: the page was left, so this counts as a start
        const onPageShow = (e: PageTransitionEvent) => e.persisted && back();
        document.addEventListener('visibilitychange', onVisibility);
        window.addEventListener('pageshow', onPageShow);
        return () => {
            document.removeEventListener('visibilitychange', onVisibility);
            window.removeEventListener('pageshow', onPageShow);
        };
    }, []);
}

/** Into the 3D view: a storey (flies there) or the whole building (null). */
export function enter3D(floorId: string | null) {
    const s = useEditor.getState();
    useHomeScreen.setState({ visible: false });
    useObjectMenu.setState({ open: null });
    s.setExplode(false);
    if (floorId) s.setFocusFloor(floorId);
    else s.goHome();
}

const FLOOR_ICON: Record<NonNullable<Floor['kind']>, string> = { normal: '🏠', basement: '⬇️', outdoor: '🌳' };

/** The storeys a widget offers, top storey first. */
export function widgetFloors(floors: Floor[], i: Pick<MenuItem, 'floorIds'>): Floor[] {
    const list = i.floorIds?.length ? floors.filter(f => i.floorIds!.includes(f.id)) : floors;
    return list.slice().reverse();
}

// ---------------------------------------------------------------- the widget page

function useWindowWidth() {
    const [w, setW] = useState(() => window.innerWidth);
    useEffect(() => {
        const on = () => setW(window.innerWidth);
        window.addEventListener('resize', on);
        return () => window.removeEventListener('resize', on);
    }, []);
    return w;
}

function useClock() {
    const [now, setNow] = useState(() => new Date());
    useEffect(() => {
        const t = setInterval(() => setNow(new Date()), 15000);
        return () => clearInterval(t);
    }, []);
    return now;
}

/** The widget page over the 3D view; it fades out while the camera flies to the chosen storey. */
export function HomeDashboard() {
    const mode = useEditor(s => homeMode(s.project));
    const stored = useEditor(s => s.project.style?.home?.menu) ?? defaultHomeMenu();
    const visible = useHomeScreen(s => s.visible);
    const now = useClock();
    // optionally fewer columns on a narrow screen
    const menu = menuForWidth(stored, useWindowWidth());
    if (mode !== 'widgets') return null;
    const date = now.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
    const time = now.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    return (
        <div className={`home-dash${visible ? ' visible' : ''}`} aria-hidden={!visible} inert={!visible}>
            <div className="home-dash-inner">
                <header className="home-dash-head">
                    <div className="home-dash-title">
                        <h1>{menu.title || 'Zuhause'}</h1>
                        <span>
                            {date} · {time}
                        </span>
                    </div>
                    <div className="home-dash-actions">
                        <MenuEditButton target={{ kind: 'home' }} />
                        <button className="home-dash-3d" onClick={() => enter3D(null)} title="Das Gebäude in 3D zeigen">
                            🧊 3D
                        </button>
                        <a className="edit-link" href={`?edit=1${location.search.replace(/^\?/, '&')}`}>
                            ✎ Bearbeiten
                        </a>
                    </div>
                </header>
                {menu.items.length ? (
                    <div
                        className="home-dash-grid"
                        // the cells fill the screen width (up to a bit larger than in menus), so phones and wall tablets use their space
                        style={{ '--menu-cell-w': `min(120px, calc((100vw - 32px - ${(menu.cols - 1) * MENU_CELL.gap}px) / ${menu.cols}))` } as CSSProperties}
                    >
                        <MenuGrid menu={menu} live={visible} />
                    </div>
                ) : (
                    <div className="home-dash-empty">
                        Noch keine Widgets auf der Startseite. Mit ✎ oben rechts (oder im Editor unter Gestaltung → Startbildschirm) Widgets platzieren –
                        das Widget „Stockwerke“ führt in die 3D-Ansicht.
                    </div>
                )}
            </div>
        </div>
    );
}

// ---------------------------------------------------------------- storey widget

/** Buttons for the storeys (and the whole building): tapped, the widget page gives way to the 3D view of it. */
export function FloorsTile({ item: i, live }: { item: MenuItem; live: boolean }) {
    const floors = useEditor(s => s.project.floors);
    const focus = useEditor(s => s.focusFloorId);
    const dash = useHomeScreen(s => s.visible);
    const list = widgetFloors(floors, i);
    const building = i.showBuilding !== false;
    const count = list.length + (building ? 1 : 0);
    // one column when narrow, otherwise as many as fit
    const cols = i.w >= 3 && count > 3 ? 2 : 1;
    return (
        <div className="menu-item mi-floors">
            {i.h > 1 && (
                <span className="mi-label">
                    {i.icon && <span className="mi-icon">{i.icon}</span>}
                    {i.label}
                </span>
            )}
            <div className="mi-floors-list" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
                {building && (
                    <button className={!dash && focus === null ? 'active' : ''} onClick={() => live && enter3D(null)}>
                        <span aria-hidden>🏘️</span> Gebäude
                    </button>
                )}
                {list.map(f => (
                    <button key={f.id} className={!dash && focus === f.id ? 'active' : ''} onClick={() => live && enter3D(f.id)}>
                        <span aria-hidden>{FLOOR_ICON[f.kind ?? 'normal']}</span> {f.name}
                    </button>
                ))}
            </div>
        </div>
    );
}

export function FloorsItemProps({ item: i, onChange }: { item: MenuItem; onChange: (p: Partial<MenuItem>) => void }) {
    const floors = useEditor(s => s.project.floors);
    const chosen = i.floorIds?.length ? i.floorIds : floors.map(f => f.id);
    const toggle = (id: string, on: boolean) => {
        const next = floors.map(f => f.id).filter(x => (x === id ? on : chosen.includes(x)));
        onChange({ floorIds: next.length === floors.length ? undefined : next });
    };
    return (
        <>
            <label className="field check">
                <input type="checkbox" checked={i.showBuilding !== false} onChange={e => onChange({ showBuilding: e.target.checked ? undefined : false })} />
                <span>Button „Gebäude“ (ganzes Haus in 3D)</span>
            </label>
            {floors
                .slice()
                .reverse()
                .map(f => (
                    <label key={f.id} className="field check">
                        <input type="checkbox" checked={chosen.includes(f.id)} onChange={e => toggle(f.id, e.target.checked)} />
                        <span>{f.name}</span>
                    </label>
                ))}
            <div className="hint-small">
                Ein Tipp auf ein Stockwerk blendet die Widget-Startseite aus und fliegt in der 3D-Ansicht zu diesem Stockwerk. Der Home-Button unten bringt die
                Startseite zurück.
            </div>
        </>
    );
}

// ---------------------------------------------------------------- settings (Gestaltung)

const patchHome = (patch: Partial<MenuDef>) => {
    const cur = useEditor.getState().project.style?.home;
    useEditor.getState().updateStyle({ home: { ...cur, menu: { ...(cur?.menu ?? defaultHomeMenu()), ...patch } } });
};

/** In the start page's designer: widgets from / to the favourites, columns after the screen. */
export function HomeTools({ menu, onChange }: { menu: MenuDef; onChange: (patch: Partial<MenuDef>) => void }) {
    const fav = useEditor(s => s.project.style?.favorites);
    const [msg, setMsg] = useState<string | null>(null);
    const favItems = fav?.items ?? [];
    const fromFav = () => {
        const r = mergeItems(menu, favItems);
        if (r.added) onChange({ items: r.items });
        setMsg(r.added ? `${r.added} Widget${r.added === 1 ? '' : 's'} aus den Favoriten übernommen` : 'Alle Favoriten sind schon auf der Startseite.');
    };
    const toFav = () => {
        const def = fav ?? { title: 'Favoriten', cols: 3, items: [] };
        const r = mergeItems(def, menu.items);
        if (r.added) useEditor.getState().updateStyle({ favorites: { ...def, items: r.items } });
        setMsg(r.added ? `${r.added} Widget${r.added === 1 ? '' : 's'} in die Favoriten übernommen` : 'Alle Widgets sind schon in den Favoriten.');
    };
    return (
        <>
            <button onClick={fromFav} disabled={!favItems.length} title="Die Widgets der Favoriten auf die Startseite kopieren (freie Plätze, doppelte werden übersprungen)">
                ⭐→🏠 Favoriten übernehmen
            </button>
            <button onClick={toFav} disabled={!menu.items.length} title="Die Widgets der Startseite in die Favoriten kopieren (doppelte werden übersprungen)">
                🏠→⭐ Widgets in die Favoriten
            </button>
            <label className="field check" title="Auf schmalen Bildschirmen (Handy) weniger Spalten – die Widgets rücken dann in Lesereihenfolge nach">
                <input type="checkbox" checked={!!menu.autoCols} onChange={e => onChange({ autoCols: e.target.checked || undefined })} />
                <span>Spalten an das Gerät anpassen</span>
            </label>
            {msg && <span className="hint-small">{msg}</span>}
        </>
    );
}

export function HomeSettings() {
    const home = useEditor(s => s.project.style?.home);
    const [design, setDesign] = useState(false);
    const mode = home?.mode === 'widgets' ? 'widgets' : '3d';
    const menu = home?.menu ?? defaultHomeMenu();
    const set = (patch: Partial<NonNullable<typeof home>>) => useEditor.getState().updateStyle({ home: { ...home, ...patch } });
    const hasFloors = menu.items.some(i => i.kind === 'floors');
    return (
        <>
            <label className="field check">
                <input type="radio" name="home-mode" checked={mode === '3d'} onChange={() => set({ mode: undefined })} />
                <span>3D-Ansicht des Gebäudes (wie bisher)</span>
            </label>
            <label className="field check">
                <input type="radio" name="home-mode" checked={mode === 'widgets'} onChange={() => set({ mode: 'widgets' })} />
                <span>2D-Startseite mit Widgets</span>
            </label>
            <div className="row">
                <button className={mode === 'widgets' ? 'primary' : ''} onClick={() => setDesign(true)}>
                    🏠 Startseite gestalten …
                </button>
                <span className="hint-small">
                    {menu.items.length} Widgets · {menu.cols} Spalten{menu.autoCols ? ', passt sich dem Gerät an' : ''}
                </span>
            </div>
            {mode === 'widgets' && !hasFloors && (
                <div className="hint-small warn-text">Tipp: das Widget „Stockwerke“ hinzufügen – damit geht es von der Startseite in die 3D-Ansicht.</div>
            )}
            <div className="hint-small">
                Mit der 2D-Startseite öffnet die Ansicht mit einer Seite aus Widgets (wie die Favoriten, nur größer). Das Widget „Stockwerke“ blendet sie aus und
                zoomt auf das gewählte Stockwerk; der Home-Button unten bringt die Startseite zurück.
            </div>
            {design && (
                <MenuDesigner
                    heading="Startseite gestalten"
                    maxCols={HOME_MAX_COLS}
                    menu={menu}
                    tools={<HomeTools menu={menu} onChange={patchHome} />}
                    onChange={patchHome}
                    onClose={() => setDesign(false)}
                />
            )}
        </>
    );
}
