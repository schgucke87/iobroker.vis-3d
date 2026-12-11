/**
 * The start screen of the view: either the 3D building (as before) or a
 * page of widgets. On the widget page a storey widget leads into the 3D view
 * (flying to that storey); the home button brings the widget page back.
 */
import { useEffect, useState, type CSSProperties } from 'react';
import { create } from 'zustand';
import { useEditor } from '../model/store';
import { homePages, homeTitle, newHomeMenu, withHomePages } from '../model/menuTarget';
import type { Floor, HomePage, MenuDef, MenuItem, Project } from '../model/types';
import { menuForWidth, mergeItems } from '../model/menuLayout';
import { MENU_CELL, MenuGrid, useObjectMenu } from './ObjectMenu';
import { MenuDesigner } from './MenuDesigner';
import { MenuEditButton, openMenuEditor, useMenuEdit } from './MenuEdit';
import { uid } from '../model/ops';

/** Most columns of the widget page. */
export const HOME_MAX_COLS = 8;

export const homeMode = (p: Project) => (p.style?.home?.mode === 'widgets' ? 'widgets' : '3d');

/** Whether the widget page is shown now (only in the view with mode 'widgets'). */
export const useHomeScreen = create<{ visible: boolean; /** The register shown (null: the first). */ page: string | null }>(() => ({ visible: false, page: null }));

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
            useHomeScreen.setState({ page: null }); // like a fresh start: the first register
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
const BUILDING_ICON = '🏘️';
/** Quick picks for the floor buttons' symbols. */
const FLOOR_PICKS = ['🏠', '🏘️', '🏡', '⬆️', '⬇️', '🔼', '🔽', '🛋️', '🛏️', '🍳', '🧺', '🚗', '🌳', '🪴', '🏚️', '1️⃣', '2️⃣', '3️⃣', '0️⃣'];

/** Stored for a floor button without a symbol. */
const NO_ICON = 'none';

/** The symbol of a floor button in the floors widget (null: none). */
export function floorButtonIcon(i: Pick<MenuItem, 'floorIcons' | 'floorNoIcons'>, key: string, fallback: string): string | null {
    if (i.floorNoIcons) return null;
    const own = i.floorIcons?.[key]?.trim();
    if (own === NO_ICON) return null;
    return own || fallback;
}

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

/** "＋" in the view: the designer for a new register; it is stored with "Fertig" (and then shown). */
function addRegisterInView() {
    const id = uid('page');
    useHomeScreen.setState({ page: id });
    openMenuEditor({ kind: 'home', page: id });
}

/** The page's background: opacity (the 3D view shows through) and blur, as CSS variables. */
export function homeBackground(home: { bgOpacity?: number; bgBlur?: boolean } | undefined): CSSProperties | undefined {
    const a = Math.max(0, Math.min(100, home?.bgOpacity ?? 100));
    if (a >= 100) return undefined;
    // blurred more the more of the 3D view shows (none when fully covered)
    const blur = home?.bgBlur === false ? 0 : Math.round(4 + (100 - a) / 10);
    return { '--home-bg-a': `${a}%`, '--home-blur': `${blur}px` } as CSSProperties;
}

/** The register shown: the chosen one while it exists, else the first. */
function useHomePage() {
    const home = useEditor(s => s.project.style?.home);
    const chosen = useHomeScreen(s => s.page);
    const pages = homePages(home);
    const page = pages.find(x => x.id === chosen) ?? pages[0];
    return { home, pages, page };
}

/** Swiping sideways over the page (touch) goes to the next / previous register. */
function swipeHandlers(go: (dir: 1 | -1) => void) {
    let start: { x: number; y: number; t: number } | null = null;
    return {
        onTouchStart: (e: React.TouchEvent) => {
            const el = e.target as HTMLElement;
            // not while working a slider, a select or the like
            start = e.touches.length === 1 && !el.closest('input, select, textarea, .mi-slider, .home-dash-tabs') ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() } : null;
        },
        onTouchEnd: (e: React.TouchEvent) => {
            if (!start) return;
            const dx = e.changedTouches[0].clientX - start.x;
            const dy = e.changedTouches[0].clientY - start.y;
            if (Math.abs(dx) > 70 && Math.abs(dy) < Math.abs(dx) / 2 && Date.now() - start.t < 700) go(dx < 0 ? 1 : -1);
            start = null;
        },
    };
}

/** The widget page over the 3D view; it fades out while the camera flies to the chosen storey. */
export function HomeDashboard() {
    const mode = useEditor(s => homeMode(s.project));
    const { home, pages, page } = useHomePage();
    const editInView = useEditor(s => s.project.style?.menuEditInView !== false);
    const visible = useHomeScreen(s => s.visible);
    const now = useClock();
    // optionally fewer columns on a narrow screen
    const menu = menuForWidth(page.menu, useWindowWidth());
    if (mode !== 'widgets') return null;
    const date = now.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
    const time = now.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    const index = pages.indexOf(page);
    const show = (id: string) => useHomeScreen.setState({ page: id });
    const go = (dir: 1 | -1) => {
        const next = pages[index + dir];
        if (next) show(next.id);
    };
    return (
        <div className={`home-dash${visible ? ' visible' : ''}`} style={homeBackground(home)} aria-hidden={!visible} inert={!visible}>
            <div className="home-dash-inner" {...swipeHandlers(go)}>
                <header className="home-dash-head">
                    <div className="home-dash-title">
                        <h1>{homeTitle(home)}</h1>
                        <span>
                            {date} · {time}
                        </span>
                    </div>
                    <div className="home-dash-actions">
                        <MenuEditButton target={{ kind: 'home', page: page.id }} />
                        <button className="home-dash-3d" onClick={() => enter3D(null)} title="Das Gebäude in 3D zeigen">
                            🧊 3D
                        </button>
                        <a className="edit-link" href={`?edit=1${location.search.replace(/^\?/, '&')}`}>
                            ✎ Bearbeiten
                        </a>
                    </div>
                </header>
                {(pages.length > 1 || editInView) && (
                    <nav className={`home-dash-tabs${pages.length > 1 ? '' : ' single'}`} role="tablist" aria-label="Register">
                        {pages.length > 1 &&
                            pages.map(x => (
                                <button
                                    key={x.id}
                                    role="tab"
                                    aria-selected={x === page}
                                    className={x === page ? 'active' : ''}
                                    onClick={() => show(x.id)}
                                >
                                    {x.menu.icon && <span aria-hidden>{x.menu.icon}</span>}
                                    {x.menu.title || 'Register'}
                                </button>
                            ))}
                        {editInView && (
                            <button className="home-dash-tab-add" title="Neues Register" aria-label="Neues Register" onClick={addRegisterInView}>
                                ＋{pages.length > 1 ? '' : ' Register'}
                            </button>
                        )}
                    </nav>
                )}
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
    // one column when narrow, two when wide with many buttons – or from 2 cells on when chosen
    const cols = (i.floorTwoCols && i.w >= 2 && count > 1) || (i.w >= 3 && count > 3) ? 2 : 1;
    // an odd number of buttons: "Gebäude" takes the whole first row
    const wideBuilding = cols === 2 && count % 2 === 1;
    const buildingIcon = floorButtonIcon(i, 'building', BUILDING_ICON);
    return (
        <div className="menu-item mi-floors">
            {i.h > 1 && (
                <span className="mi-label">
                    {i.icon && <span className="mi-icon">{i.icon}</span>}
                    {i.label}
                </span>
            )}
            <div className={`mi-floors-list${cols === 2 && i.w < 3 ? ' narrow' : ''}`} style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
                {building && (
                    <button className={!dash && focus === null ? 'active' : ''} style={wideBuilding ? { gridColumn: '1 / -1' } : undefined} onClick={() => live && enter3D(null)}>
                        {buildingIcon && <span aria-hidden>{buildingIcon}</span>} <span className="mi-floor-name">Gebäude</span>
                    </button>
                )}
                {list.map(f => (
                    <button key={f.id} className={!dash && focus === f.id ? 'active' : ''} onClick={() => live && enter3D(f.id)}>
                        {floorButtonIcon(i, f.id, FLOOR_ICON[f.kind ?? 'normal']) && <span aria-hidden>{floorButtonIcon(i, f.id, FLOOR_ICON[f.kind ?? 'normal'])}</span>}{' '}
                        <span className="mi-floor-name">{f.name}</span>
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
    const setIcon = (key: string, v: string | undefined) => {
        const next = { ...i.floorIcons };
        if (v) next[key] = v;
        else delete next[key];
        onChange({ floorIcons: Object.keys(next).length ? next : undefined });
    };
    return (
        <>
            <label className="field check">
                <input type="checkbox" checked={i.showBuilding !== false} onChange={e => onChange({ showBuilding: e.target.checked ? undefined : false })} />
                <span>Button „Gebäude“ (ganzes Haus in 3D)</span>
            </label>
            <label className="field check" title="Ab 2 Zellen Breite stehen die Buttons in zwei Spalten nebeneinander">
                <input type="checkbox" checked={!!i.floorTwoCols} onChange={e => onChange({ floorTwoCols: e.target.checked || undefined })} />
                <span>Zweispaltig (ab 2 Zellen Breite)</span>
            </label>
            <label className="field check">
                <input type="checkbox" checked={!i.floorNoIcons} onChange={e => onChange({ floorNoIcons: e.target.checked ? undefined : true })} />
                <span>Symbole auf den Buttons</span>
            </label>
            {!i.floorNoIcons && i.showBuilding !== false && (
                <div className="floor-icon-row">
                    <span className="floor-icon-name">Gebäude</span>
                    <FloorIconInput value={i.floorIcons?.building} fallback={BUILDING_ICON} onChange={v => setIcon('building', v)} />
                </div>
            )}
            {floors
                .slice()
                .reverse()
                .map(f => (
                    <div key={f.id} className="floor-icon-row">
                        <label className="field check">
                            <input type="checkbox" checked={chosen.includes(f.id)} onChange={e => toggle(f.id, e.target.checked)} />
                            <span>{f.name}</span>
                        </label>
                        {!i.floorNoIcons && <FloorIconInput value={i.floorIcons?.[f.id]} fallback={FLOOR_ICON[f.kind ?? 'normal']} onChange={v => setIcon(f.id, v)} />}
                    </div>
                ))}

            <div className="hint-small">
                Ein Tipp auf ein Stockwerk blendet die Widget-Startseite aus und fliegt in der 3D-Ansicht zu diesem Stockwerk. Der Home-Button unten bringt die
                Startseite zurück.
            </div>
        </>
    );
}

// ---------------------------------------------------------------- settings (Gestaltung)

/** Changes the registers of the start page (Gestaltung). */
const setPages = (f: (pages: HomePage[]) => HomePage[]) => {
    const home = useEditor.getState().project.style?.home;
    useEditor.getState().updateStyle({ home: withHomePages(home, f(homePages(home))) });
};
const patchPage = (id: string, patch: Partial<MenuDef>) => {
    const home = useEditor.getState().project.style?.home;
    const pages = homePages(home);
    // one page in the old form stays in it (older app versions read it)
    if (pages.length === 1 && !home?.pages?.length) useEditor.getState().updateStyle({ home: { ...home, menu: { ...pages[0].menu, ...patch } } });
    else setPages(list => list.map(x => (x.id === id ? { ...x, menu: { ...x.menu, ...patch } } : x)));
};

/** In the start page's designer: widgets from / to the favourites, columns after the screen. */
export function HomeTools({ menu, onChange, onRemove }: { menu: MenuDef; onChange: (patch: Partial<MenuDef>) => void; onRemove?: () => void }) {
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
            {onRemove && (
                <button className="danger" onClick={() => confirm(`Register „${menu.title}“ mit ${menu.items.length} Widgets löschen?`) && onRemove()}>
                    🗑 Register löschen
                </button>
            )}
            {msg && <span className="hint-small">{msg}</span>}
        </>
    );
}

export function HomeSettings() {
    const home = useEditor(s => s.project.style?.home);
    const [design, setDesign] = useState<string | null>(null);
    const mode = home?.mode === 'widgets' ? 'widgets' : '3d';
    const pages = homePages(home);
    const set = (patch: Partial<NonNullable<typeof home>>) => useEditor.getState().updateStyle({ home: { ...home, ...patch } });
    const hasFloors = pages.some(x => x.menu.items.some(i => i.kind === 'floors'));
    const designing = pages.find(x => x.id === design);
    const move = (k: number, dir: number) =>
        setPages(list => {
            const next = list.slice();
            [next[k], next[k + dir]] = [next[k + dir], next[k]];
            return next;
        });
    const add = () => {
        const id = uid('page');
        setPages(list => [...list, { id, menu: newHomeMenu(list) }]);
        setDesign(id);
    };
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
            <label className="field compact">
                <span>Überschrift</span>
                <input value={homeTitle(home)} onChange={e => useEditor.getState().updateStyle({ home: { ...withHomePages(home, pages), title: e.target.value } })} />
            </label>
            <label className="field compact home-bg-field" title="Wie stark der Hintergrund der Startseite deckt – darunter scheint die 3D-Ansicht durch">
                <span>Hintergrund</span>
                <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={home?.bgOpacity ?? 100}
                    onChange={e => set({ bgOpacity: Number(e.target.value) >= 100 ? undefined : Number(e.target.value) })}
                />
                <span className="home-bg-value">{home?.bgOpacity ?? 100} %</span>
            </label>
            {(home?.bgOpacity ?? 100) < 100 && (
                <label className="field check">
                    <input type="checkbox" checked={home?.bgBlur !== false} onChange={e => set({ bgBlur: e.target.checked ? undefined : false })} />
                    <span>3D dahinter weichzeichnen</span>
                </label>
            )}
            <div className="home-pages">
                <span className="hint-small">Register{pages.length > 1 ? ` (${pages.length})` : ' – mit einem zweiten erscheinen oben Reiter'}</span>
                {pages.map((x, k) => (
                    <div key={x.id} className="home-page-row">
                        <input className="home-page-icon" value={x.menu.icon ?? ''} placeholder="🏠" title="Symbol" onChange={e => patchPage(x.id, { icon: e.target.value.trim() || undefined })} />
                        <input className="home-page-title" value={x.menu.title} placeholder="Name" title="Name des Registers" onChange={e => patchPage(x.id, { title: e.target.value })} />
                        <span className="home-page-actions">
                        <button className={mode === 'widgets' ? 'primary' : ''} onClick={() => setDesign(x.id)} title={`Widgets dieses Registers gestalten (${x.menu.items.length} Widgets)`}>
                            ✎ Gestalten
                        </button>
                        <button disabled={k === 0} onClick={() => move(k, -1)} title="Nach vorn">
                            ↑
                        </button>
                        <button disabled={k === pages.length - 1} onClick={() => move(k, 1)} title="Nach hinten">
                            ↓
                        </button>
                        <button
                            disabled={pages.length < 2}
                            onClick={() => confirm(`Register „${x.menu.title}“ mit ${x.menu.items.length} Widgets löschen?`) && setPages(list => list.filter(y => y.id !== x.id))}
                            title="Register löschen"
                        >
                            🗑
                        </button>
                        </span>
                    </div>
                ))}
                <div className="row">
                    <button onClick={add}>＋ Register</button>
                </div>
            </div>
            {mode === 'widgets' && !hasFloors && (
                <div className="hint-small warn-text">Tipp: das Widget „Stockwerke“ hinzufügen – damit geht es von der Startseite in die 3D-Ansicht.</div>
            )}
            <div className="hint-small">
                Mit der 2D-Startseite öffnet die Ansicht mit einer Seite aus Widgets (wie die Favoriten, nur größer). Mehrere Register erscheinen oben als Reiter;
                auf dem Tablet/Handy wechselt auch Wischen. Das Widget „Stockwerke“ blendet die Startseite aus und zoomt auf das gewählte Stockwerk; der
                Home-Button unten bringt sie zurück.
            </div>
            {designing && (
                <MenuDesigner
                    heading={`Startseite gestalten: ${designing.menu.title}`}
                    maxCols={HOME_MAX_COLS}
                    menu={designing.menu}
                    tools={<HomeTools menu={designing.menu} onChange={patch => patchPage(designing.id, patch)} />}
                    onChange={patch => patchPage(designing.id, patch)}
                    onClose={() => setDesign(null)}
                />
            )}
        </>
    );
}

/** A floor button's symbol: free text (an emoji) or a quick pick, "∅" for none; empty: the default. */
function FloorIconInput({ value, fallback, onChange }: { value: string | undefined; fallback: string; onChange: (v: string | undefined) => void }) {
    const [open, setOpen] = useState(false);
    const none = value === NO_ICON;
    return (
        <span className="floor-icon-edit">
            <input
                className="floor-icon-input"
                value={none ? '∅' : (value ?? '')}
                placeholder={fallback}
                maxLength={8}
                title="Eigenes Symbol (Emoji); leer = Standard"
                onFocus={() => setOpen(true)}
                onBlur={() => setOpen(false)}
                onChange={e => {
                    const v = e.target.value.trim();
                    onChange(v === '∅' ? NO_ICON : v || undefined);
                }}
            />
            {open && (
                <span className="floor-icon-picks" onMouseDown={e => e.preventDefault()}>
                    {FLOOR_PICKS.map(p => (
                        <button key={p} type="button" className={(value || fallback) === p ? 'active' : ''} onClick={() => onChange(p === fallback ? undefined : p)}>
                            {p}
                        </button>
                    ))}
                    <button type="button" className={none ? 'active' : ''} title="Kein Symbol" onClick={() => onChange(NO_ICON)}>
                        ∅
                    </button>
                </span>
            )}
        </span>
    );
}
