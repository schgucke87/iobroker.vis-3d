import { create } from 'zustand';
import { applyMenuEdit, homePages, menuOfTarget, removeHomePage, type MenuTarget } from '../model/menuTarget';
import { useEditor } from '../model/store';
import type { MenuDef, ProjectStyle } from '../model/types';
import { loadProject, saveProject } from '../storage/local';
import { MenuDesigner } from './MenuDesigner';
import { HOME_MAX_COLS, HomeTools } from './HomeScreen';

/**
 * Editing a menu right in the view: the menu designer on a copy; "Fertig"
 * writes it into the newest stored project (so changes made meanwhile in the
 * editor on another screen stay) and shows it here.
 */

interface MenuEditState {
    target: MenuTarget | null;
    draft: MenuDef | null;
    /** The favourites when the designer opened ("⭐ Zu Favoriten" changes them too). */
    favBefore: ProjectStyle['favorites'];
    saving: boolean;
    error: string | null;
}

export const useMenuEdit = create<MenuEditState>(() => ({ target: null, draft: null, favBefore: undefined, saving: false, error: null }));

const inEditor = () => new URLSearchParams(location.search).has('edit');

export function openMenuEditor(target: MenuTarget) {
    const project = useEditor.getState().project;
    const draft = menuOfTarget(project, target);
    if (!draft) return;
    useMenuEdit.setState({ target, draft, favBefore: project.style?.favorites, saving: false, error: null });
}

type ProjectT = ReturnType<typeof useEditor.getState>['project'];

/** A register of the start page deleted from its designer in the view. */
export function removeHomePageInView() {
    const { target } = useMenuEdit.getState();
    if (target?.kind !== 'home' || !target.page) return;
    const page = target.page;
    void store(p => removeHomePage(p, page));
}

async function finish() {
    const { target, draft, favBefore } = useMenuEdit.getState();
    if (!target || !draft) return;
    const favNow = useEditor.getState().project.style?.favorites;
    await store(p => {
        let next = applyMenuEdit(p, target, draft);
        // elements put into the favourites from this designer
        if (target.kind !== 'favorites' && favNow !== favBefore && favNow) next = applyMenuEdit(next, { kind: 'favorites' }, favNow);
        return next;
    });
}

/** Writes a change into the newest stored project (in the editor: into the open one) and closes the designer. */
async function store(apply: (p: ProjectT) => ProjectT) {
    if (inEditor()) {
        // the editor saves by itself
        useEditor.setState(s => ({ project: apply(s.project) }));
        useMenuEdit.setState({ target: null, draft: null });
        return;
    }
    useMenuEdit.setState({ saving: true, error: null });
    try {
        const latest = (await loadProject().catch(() => null)) ?? useEditor.getState().project;
        const next = apply(latest);
        await saveProject(next);
        useEditor.setState({ project: next });
        useMenuEdit.setState({ target: null, draft: null, saving: false });
    } catch (e) {
        useMenuEdit.setState({ saving: false, error: String((e as Error)?.message ?? e) });
    }
}

const HEADINGS: Record<MenuTarget['kind'], string> = {
    object: 'Menü bearbeiten',
    room: 'Raum-Menü bearbeiten',
    door: 'Tür-Menü: eigene Elemente',
    favorites: 'Favoriten bearbeiten',
    home: 'Startseite bearbeiten',
};

/** The designer opened from the view (mounted once in the viewer). */
export function ViewerMenuDesigner() {
    const target = useMenuEdit(s => s.target);
    const draft = useMenuEdit(s => s.draft);
    const saving = useMenuEdit(s => s.saving);
    const error = useMenuEdit(s => s.error);
    const pages = homePages(useEditor(s => s.project.style?.home));
    if (!target || !draft) return null;
    return (
        <>
            <MenuDesigner
                heading={`${target.kind === 'home' && pages.length > 1 ? 'Register bearbeiten' : HEADINGS[target.kind]}${draft.title && target.kind !== 'favorites' ? `: ${draft.title}` : ''}`}
                favorites={target.kind === 'favorites'}
                maxCols={target.kind === 'home' ? HOME_MAX_COLS : undefined}
                tools={
                    target.kind === 'home' ? (
                        <HomeTools
                            menu={draft}
                            onChange={patch => useMenuEdit.setState(s => ({ draft: s.draft ? { ...s.draft, ...patch } : s.draft }))}
                            onRemove={pages.length > 1 && pages.some(x => x.id === target.page) ? removeHomePageInView : undefined}
                        />
                    ) : undefined
                }
                intro={target.kind === 'door' ? 'Status, Abschließen/Aufschließen und Türöffner stehen automatisch oben im Menü; hier kommt alles darunter.' : undefined}
                menu={draft}
                onChange={patch => useMenuEdit.setState(s => ({ draft: s.draft ? { ...s.draft, ...patch } : s.draft }))}
                onClose={() => void finish()}
            />
            {(saving || error) && (
                <div className={`menu-edit-status${error ? ' error' : ''}`}>
                    {error ? `Speichern fehlgeschlagen: ${error} – „Fertig“ erneut versuchen` : 'Speichere …'}
                </div>
            )}
        </>
    );
}

/** The pencil in a menu's head. */
export function MenuEditButton({ target, onOpen }: { target: MenuTarget; onOpen?: () => void }) {
    const allowed = useEditor(s => s.project.style?.menuEditInView !== false);
    if (!allowed) return null;
    return (
        <button
            className="menu-edit-btn"
            title="Menü bearbeiten"
            aria-label="Menü bearbeiten"
            onClick={e => {
                e.stopPropagation();
                onOpen?.();
                openMenuEditor(target);
            }}
        >
            ✎
        </button>
    );
}
