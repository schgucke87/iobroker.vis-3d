import { useEffect, useState } from 'react';
import { activeFloor, findAsset, redo, selectedObjectIds, undo, useEditor, type Tool, type ViewMode, emptyProject } from './model/store';
import { PlanEditor } from './editor2d/PlanEditor';
import { Scene3D } from './view3d/Scene3D';
import { FloorPanel, PropertiesPanel } from './ui/Panels';
import { LibraryPanel } from './ui/Library';
import { SuggestionsDialog } from './ui/Suggestions';
import { StylePanel } from './ui/Style';
import { exportProject, flushPendingSave, importProjectFile } from './storage/local';
import { flushPlan, goSameWindow } from './ui/planStore';
import { demoProject } from './model/demo';
import { useConnection } from './iobroker/connect';
import { useSaveStatus } from './storage/saveStatus';
import { storageLabel } from './storage/local';
import { useWeather } from './view3d/Weather3D';
import { Resizer, SplitHandle, useSidebarWidths, useSplit } from './ui/Resizer';
import { InstallButton } from './ui/InstallHelp';
import { ViewerQuick } from './ui/ViewerQuick';
import { nextTheme, setThemePref, THEME_LABELS, useTheme } from './ui/theme';
import { projectStyle } from './model/style';
import { EnergyCard } from './ui/Energy';
import { NotificationBell, NotificationMonitor } from './ui/Notifications';
import { LogoutButton } from './ui/LogoutButton';
import { ObjectMenuPopup } from './ui/ObjectMenu';
import { ViewerMenuDesigner } from './ui/MenuEdit';
import { RobotPickBar } from './view3d/RobotControl';
import { FavoritesPanel, LabelFilterButton } from './ui/Favorites';
import { weatherSummary } from './model/weather';
import { WalkHud } from './ui/WalkHud';
import { HealthChip, HealthMonitor } from './ui/Health';
import { goHomeScreen, HomeDashboard, homeMode, useHomeOnResume, useHomeScreen } from './ui/HomeScreen';

const TOOLS: { id: Tool; label: string; key: string; icon: string }[] = [
    { id: 'select', label: 'Auswählen', key: 'V', icon: '↖' },
    { id: 'wall', label: 'Wand', key: 'W', icon: '▭' },
    { id: 'area', label: 'Bereich', key: 'B', icon: '⬚' },
    { id: 'sketch', label: 'Skizze', key: 'S', icon: '✎' },
    { id: 'house', label: 'Nachbarhaus', key: 'N', icon: '🏘' },
    { id: 'door', label: 'Tür', key: 'D', icon: '🚪' },
    { id: 'window', label: 'Fenster', key: 'F', icon: '🪟' },
];

const VIEWS: { id: ViewMode; label: string }[] = [
    { id: '2d', label: '2D' },
    { id: 'split', label: '2D | 3D' },
    { id: '3d', label: '3D' },
];

export function App({ edit }: { edit: boolean }) {
    return (
        <>
            {edit ? <EditorApp /> : <ViewerApp />}
            <HealthMonitor />
        </>
    );
}

function EditorApp() {
    const sidebars = useSidebarWidths();
    const split = useSplit();
    /** Narrow screens: which side bar is open as a sheet. */
    const [sheet, setSheet] = useState<'left' | 'right' | null>(null);
    const hasSelection = useEditor(st => !!st.selection);
    const placingTool = useEditor(st => st.tool === 'place');
    // picking an object to place closes the sheet, so the plan is free for placing it
    useEffect(() => {
        if (placingTool) setSheet(null);
    }, [placingTool]);
    const [suggest, setSuggest] = useState(false);
    const tool = useEditor(s => s.tool);
    const view = useEditor(s => s.view);
    const explode = useEditor(s => s.explode);
    const s = useEditor.getState;

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if ((e.target as HTMLElement)?.closest?.('input, textarea, select')) return;
            // dialogs (furniture editor, pickers) have their own keys
            if (document.querySelector('.modal-backdrop')) return;
            const mod = e.ctrlKey || e.metaKey;
            // walking through the house: the letters move the walker, not the editor tools
            if (s().walk && !mod) return;
            if (mod && e.key.toLowerCase() === 'z') {
                e.preventDefault();
                if (e.shiftKey) redo();
                else undo();
            } else if (mod && e.key.toLowerCase() === 'y') {
                e.preventDefault();
                redo();
            } else if (!mod && (e.key === 'Delete' || e.key === 'Backspace')) {
                s().deleteSelection();
            } else if (mod && e.key.toLowerCase() === 'd') {
                e.preventDefault();
                const sel = s().selection;
                if (sel?.kind === 'object') s().duplicateObject(sel.id);
            } else if (!mod && (e.key === '+' || e.key === '-')) {
                // proportional resize of the selected object in 10 % steps
                const f = e.key === '+' ? 1.1 : 1 / 1.1;
                const ids = selectedObjectIds(s()).filter(id => !activeFloor(s()).objects[id].assetId.startsWith('stair:'));
                if (ids.length) s().editFloor(fl => ids.forEach(id => (fl.objects[id].scale = fl.objects[id].scale.map(v => v * f) as [number, number, number])));
            } else if (!mod && e.key.toLowerCase() === 'm') {
                // mirror the selected objects left/right
                const ids = selectedObjectIds(s()).filter(id => !activeFloor(s()).objects[id].assetId.startsWith('stair:'));
                if (ids.length) s().editFloor(f => ids.forEach(id => (f.objects[id].mirror = !f.objects[id].mirror || undefined)));
            } else if (!mod && e.key.toLowerCase() === 'h') {
                const ids = selectedObjectIds(s());
                if (ids.length) s().setObjectsHidden(ids, true);
            } else if (!mod && e.key.toLowerCase() === 'g') {
                s().setGizmo('free');
            } else if (e.key === 'Escape' && s().tool === 'select' && s().selection) {
                s().select(null);
            } else if (!mod && e.key.toLowerCase() === 'r') {
                s().rotateSelection(e.shiftKey ? -90 : 90);
            } else if (e.key === 'Escape' && s().tool === 'place') {
                s().setTool('select');
            } else if (!mod && !e.altKey) {
                const t = TOOLS.find(t => t.key.toLowerCase() === e.key.toLowerCase());
                if (t) s().setTool(t.id);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [s]);

    return (
        <div className={`app ${sheet ? `sheet-${sheet}` : ''} ${sidebars.className}`} style={sidebars.style}>
            <header className="toolbar">
                <div className="brand">vis-3d</div>
                <div className="group">
                    {TOOLS.map(t => (
                        <button key={t.id} className={tool === t.id ? 'active' : ''} onClick={() => s().setTool(t.id)} title={`${t.label} (${t.key})`}>
                            <span className="icon">{t.icon}</span> {t.label}
                        </button>
                    ))}
                </div>
                <div className="group">
                    <button onClick={undo} title="Rückgängig (Strg+Z)">↶</button>
                    <button onClick={redo} title="Wiederholen (Strg+Y)">↷</button>
                </div>
                <div className="group">
                    {VIEWS.map(v => (
                        <button key={v.id} className={view === v.id ? 'active' : ''} onClick={() => s().setView(v.id)}>
                            {v.label}
                        </button>
                    ))}
                    <button className={explode ? 'active' : ''} onClick={() => s().setExplode(!explode)} title="Stockwerke auseinanderziehen (in der Gebäudeansicht)">
                        Explosion
                    </button>
                </div>
                <div className="group">
                    <button onClick={() => setSuggest(true)} title="Geräte aus den ioBroker-Räumen erkennen und verknüpfen">
                        ✨ Vorschläge
                    </button>
                </div>
                <div className="spacer" />
                <HiddenBadge />
                <ThemeButton />
                <StatusBadge />
                <div className="group">
                    <button onClick={() => confirm('Aktuelles Projekt durch das Beispielhaus ersetzen?') && s().setProject(demoProject({ bindings: useConnection.getState().backend?.kind === 'demo' }))}>Beispiel</button>
                    <button onClick={() => confirm('Neues, leeres Projekt beginnen?') && s().setProject(emptyProject())}>Neu</button>
                    <button onClick={() => importProjectFile().then(p => s().setProject(p)).catch(e => e && alert(String(e.message ?? e)))}>Öffnen</button>
                    <button onClick={() => void exportProject(s().project)}>Exportieren</button>
                    <a className="button" href={viewerHref()} onClick={toViewer} title="Zur Ansicht (im selben Fenster; Änderungen werden vorher gespeichert)">
                        👁 Ansicht
                    </a>
                </div>
            </header>
            <aside className="left">
                <button className="collapse-btn" onClick={() => sidebars.toggle('left')} title="Seitenleiste einklappen">
                    «
                </button>
                <button className="sheet-close" onClick={() => setSheet(null)} aria-label="Schließen">
                    ×
                </button>
                <LeftTabs />
            </aside>
            <Resizer side="left" width={sidebars.widths.left} onResize={px => sidebars.set('left', px)} onReset={() => sidebars.reset('left')} />
            <main className={`main view-${view}`} style={view === 'split' ? split.style : undefined}>
                {sidebars.collapsed.left && (
                    <button className="expand-tab left" onClick={() => sidebars.toggle('left')} title="Seitenleiste ausklappen">
                        » Stockwerke · Bibliothek
                    </button>
                )}
                {sidebars.collapsed.right && (
                    <button className="expand-tab right" onClick={() => sidebars.toggle('right')} title="Seitenleiste ausklappen">
                        » Eigenschaften
                    </button>
                )}
                {view !== '3d' && (
                    <section className="pane">
                        <PlanEditor />
                    </section>
                )}
                {view === 'split' && <SplitHandle onChange={split.set} onReset={split.reset} />}
                {view !== '2d' && (
                    <section className="pane">
                        <Scene3D editable />
                        <FloorNav editable />
                        <FavoritesPanel />
                        {view === '3d' && <PlaceBar />}
                    </section>
                )}
            </main>
            <aside className="right">
                <button className="collapse-btn" onClick={() => sidebars.toggle('right')} title="Seitenleiste einklappen">
                    »
                </button>
                <button className="sheet-close" onClick={() => setSheet(null)} aria-label="Schließen">
                    ×
                </button>
                <PropertiesPanel />
            </aside>
            {/* narrow screens (phone, tablet upright): the side bars open as sheets from this tab bar */}
            <nav className="mobile-tabs">
                <button className={sheet === 'left' ? 'active' : ''} onClick={() => setSheet(sheet === 'left' ? null : 'left')}>
                    ☰ Stockwerke · Bibliothek
                </button>
                <button className={sheet === 'right' ? 'active' : ''} onClick={() => setSheet(sheet === 'right' ? null : 'right')}>
                    ⚙ Eigenschaften{hasSelection ? ' •' : ''}
                </button>
            </nav>
            <Resizer side="right" width={sidebars.widths.right} onResize={px => sidebars.set('right', px)} onReset={() => sidebars.reset('right')} />
            {suggest && <SuggestionsDialog onClose={() => setSuggest(false)} />}
        </div>
    );
}

/** From the editor to the view in the same window: a change still waiting is written first. */
async function toViewer(e: { preventDefault(): void; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; button?: number }) {
    // a middle click or Ctrl/Cmd click still opens a tab on purpose
    if (e.ctrlKey || e.metaKey || e.shiftKey || (e.button ?? 0) !== 0) return;
    e.preventDefault();
    try {
        await Promise.all([flushPendingSave(), flushPlan()]);
    } catch (err) {
        if (!confirm(`Die letzte Änderung konnte nicht gespeichert werden (${String((err as Error)?.message ?? err)}).\n\nTrotzdem zur Ansicht wechseln?`)) return;
    }
    location.href = viewerHref();
}

/** Editor URL keeping connection parameters such as ?host= or ?demo. */
export const editorHref = () => `?edit=1${location.search.replace(/^\?/, '&')}`;

/** Viewer URL keeping connection parameters such as ?host= or ?demo. */
function viewerHref() {
    // only "edit" goes; the rest stays as it was (?demo&debug, not ?demo=&debug=)
    const q = location.search
        .replace(/^\?/, '')
        .split('&')
        .filter(part => part && part.split('=')[0] !== 'edit')
        .join('&');
    return q ? `?${q}` : '?';
}

/** While placing in the 3D view (touch has no R or Esc): rotate and finish. */
function PlaceBar() {
    const placing = useEditor(st => st.tool === 'place' && !!st.placeAssetId);
    const name = useEditor(st => (st.placeAssetId ? findAsset(st.project, st.placeAssetId)?.name : undefined));
    if (!placing) return null;
    const s = useEditor.getState;
    return (
        <div className="place-bar">
            <span>{name}: tippen oder klicken (Finger: ziehen, loslassen platziert)</span>
            <button onClick={() => s().rotateSelection(90)}>⟳ Drehen</button>
            <button className="primary" onClick={() => s().setTool('select')}>
                ✓ Fertig
            </button>
        </div>
    );
}

/** Shown while objects are hidden: how many, and a button to show them all again. */
function HiddenBadge() {
    const count = useEditor(st => st.project.floors.reduce((n, f) => n + Object.values(f.objects).filter(o => o.hidden).length, 0));
    if (!count) return null;
    return (
        <button onClick={() => useEditor.getState().showAllObjects()} title="Ausgeblendete Objekte sind im Grundriss, in 3D und in der Ansicht unsichtbar">
            👁 {count} ausgeblendet · Alle einblenden
        </button>
    );
}

/** Switches the UI between system, light and dark colours. */
function ThemeButton() {
    const pref = useTheme(s => s.pref);
    return (
        <button onClick={() => setThemePref(nextTheme(pref))} title="Farbschema: Automatisch (wie das System) → Hell → Dunkel">
            {THEME_LABELS[pref]}
        </button>
    );
}

function StatusBadge() {
    const backend = useConnection(s => s.backend);
    const reason = useConnection(s => s.fallbackReason);
    const save = useSaveStatus();
    const live = backend?.kind === 'iobroker';
    const saveText = save.status === 'saving' ? 'speichert …' : save.status === 'error' ? 'Speichern fehlgeschlagen' : 'gespeichert';
    return (
        <div
            className={`status-badge ${live ? 'live' : 'demo'} ${save.status === 'error' ? 'error' : ''}`}
            title={[`vis-3d ${__APP_VERSION__}`, backend?.label, reason && `Grund: ${reason}`, `Speicherort: ${storageLabel()}`, save.error].filter(Boolean).join('\n')}
        >
            <span className="dot" />
            {live ? 'ioBroker' : 'Demo-Daten'} · {saveText}
        </div>
    );
}

function LeftTabs() {
    const [tab, setTab] = useState<'floors' | 'library' | 'style'>('floors');
    const tool = useEditor(s => s.tool);
    useEffect(() => {
        if (tool === 'place') setTab('library');
    }, [tool]);
    return (
        <>
            <div className="tabs">
                <button className={tab === 'floors' ? 'active' : ''} onClick={() => setTab('floors')}>
                    Stockwerke
                </button>
                <button className={tab === 'library' ? 'active' : ''} onClick={() => setTab('library')}>
                    Bibliothek
                </button>
                <button className={tab === 'style' ? 'active' : ''} onClick={() => setTab('style')}>
                    Gestaltung
                </button>
            </div>
            {tab === 'floors' ? <FloorPanel /> : tab === 'library' ? <LibraryPanel /> : <StylePanel />}
        </>
    );
}

const NAV_FOLDED_KEY = 'vis3d.floorNavFolded';

/** Floor switcher overlay in the 3D view. */
function FloorNav({ editable = false }: { editable?: boolean }) {
    const floors = useEditor(s => s.project.floors);
    const focus = useEditor(s => s.focusFloorId);
    const explode = useEditor(s => s.explode);
    const heatmap = useEditor(s => s.heatmap);
    const walk = useEditor(s => s.walk);
    // the storey buttons can be hidden (labels at the storeys instead); then a home button shows the building
    const tags = useEditor(s => !!(s.project.style?.view?.hideFloorButtons ?? s.project.style?.view?.floorNav === 'labels'));
    // with the widget start page the home button leads back to it
    const widgetHome = useEditor(s => !editable && homeMode(s.project) === 'widgets');
    const dash = useHomeScreen(st => st.visible);
    // the buttons fold away (remembered on this device); the head then shows where the view is
    const [folded, setFolded] = useState(() => {
        try {
            return localStorage.getItem(NAV_FOLDED_KEY) === '1';
        } catch {
            return false;
        }
    });
    const fold = (v: boolean) => {
        setFolded(v);
        try {
            localStorage.setItem(NAV_FOLDED_KEY, v ? '1' : '0');
        } catch {
            /* not stored: folds for this visit only */
        }
    };
    const s = useEditor.getState;
    if (walk)
        return (
            <>
                <nav className="floor-nav">
                    <button className="active" onClick={() => s().setWalk(false)} title="Zurück zur Hausansicht (Esc)">
                        ✕ Rundgang beenden
                    </button>
                    <LabelFilterButton />
                    <HealthChip />
                    <WeatherChip />
                    <EnergyCard />
                </nav>
                <WalkHud interactive={!editable} />
            </>
        );
    return (
        <>
        {(tags || widgetHome) && !dash && (
            <button
                className={`home-button${focus === null && !widgetHome ? ' active' : ''}`}
                onClick={() => (widgetHome ? goHomeScreen() : s().goHome())}
                title={widgetHome ? 'Startseite' : 'Gesamtes Gebäude'}
                aria-label={widgetHome ? 'Startseite' : 'Gesamtes Gebäude'}
            >
                <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
                    <path d="M3 11.2 12 4l9 7.2M5.5 9.5V20h5v-5.5h3V20h5V9.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
            </button>
        )}
        <nav className="floor-nav">
            <button className="floor-nav-head" onClick={() => fold(!folded)} aria-expanded={!folded} title={folded ? 'Menü aufklappen' : 'Menü einklappen'}>
                <span className="floor-nav-arrow">{folded ? '▸' : '▾'}</span> {focus === null ? (explode ? 'Explosion' : 'Gebäude') : (floors.find(f => f.id === focus)?.name ?? '')}
            </button>
            {!folded && (
            <>
            {!tags && (
                <button className={focus === null ? 'active' : ''} onClick={() => s().setFocusFloor(null)}>
                    Gebäude
                </button>
            )}
            {!tags && floors
                .slice()
                .reverse()
                .map(f => (
                    <button
                        key={f.id}
                        className={focus === f.id ? 'active' : ''}
                        onClick={() => (editable ? s().setActiveFloor(f.id) : s().setFocusFloor(f.id))}
                    >
                        {f.name}
                    </button>
                ))}
            {focus === null && (
                <button className={explode ? 'active' : ''} onClick={() => s().setExplode(!explode)}>
                    ⇕ Explosion
                </button>
            )}
            <button onClick={() => s().setWalk(true)} title="Wie ein Fußgänger durchs Haus laufen">
                🚶 Rundgang
            </button>
            <button className={heatmap ? 'active' : ''} onClick={() => s().setHeatmap(!heatmap)} title="Räume nach Temperatur einfärben">
                🌡 Heatmap
            </button>
            <LabelFilterButton />
            </>
            )}
            <HealthChip />
            <WeatherChip />
            <EnergyCard />
        </nav>
        </>
    );
}

/** Current weather shown by the scene (live or preset). */
function WeatherChip() {
    const project = useEditor(s => s.project);
    const weather = useWeather(projectStyle(project));
    if (!weather) return null;
    return <div className="weather-chip">{weatherSummary(weather)}</div>;
}

/** How long the whole building is shown when the app opens, before it unfolds into the explosion view (ms). */
const OPENING_EXPLODE_DELAY = 1600;

function ViewerApp() {
    useHomeOnResume();
    // the widget start page open: the 3D view's panels step aside (only the building shows through it)
    const homeOpen = useHomeScreen(st => st.visible);
    // on opening, as the project wants it (default: the whole building first, as after "Gebäude",
    // then the storeys move apart – unless the user picked something in the meantime)
    useEffect(() => {
        const s = useEditor.getState();
        const view = s.project.style?.view;
        const start = view?.start ?? 'auto';
        s.setFocusFloor(null);
        s.setExplode(false);
        // widget start page: the building waits behind it
        if (homeMode(s.project) === 'widgets') {
            useHomeScreen.setState({ visible: true });
            return;
        }
        if (start === 'floor' && view?.startFloorId && s.project.floors.some(f => f.id === view.startFloorId)) {
            s.setFocusFloor(view.startFloorId);
            return;
        }
        const storeys = s.project.floors.filter(f => f.kind !== 'outdoor').length;
        if (start === 'explode' && storeys >= 2) {
            s.setExplode(true);
            return;
        }
        if (start !== 'auto' || storeys < 2) return;
        const t = setTimeout(() => {
            const now = useEditor.getState();
            if (now.focusFloorId === null && !now.explode && !now.walk) now.setExplode(true);
        }, OPENING_EXPLODE_DELAY);
        return () => clearTimeout(t);
    }, []);
    return (
        <div className={`viewer${homeOpen ? ' home-open' : ''}`}>
            <Scene3D editable={false} />
            <FloorNav />
            {/* top left: the quick switches, the favourites below them */}
            <div className="viewer-left">
                <div className="viewer-top">
                    <a className="edit-link" href={editorHref()} onClick={e => void goSameWindow(e, editorHref())}>
                        ✎ Bearbeiten
                    </a>
                    <NotificationBell />
                    <ViewerQuick />
                    <InstallButton />
                    <LogoutButton />
                </div>
                <FavoritesPanel inline />
            </div>
            <HomeDashboard />
            <ObjectMenuPopup />
            <NotificationMonitor />
            <ViewerMenuDesigner />
            <RobotPickBar />
        </div>
    );
}
