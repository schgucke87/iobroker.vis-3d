import type { Behavior, HomePage, HomeScreen, MenuDef, Project } from './types';

/**
 * Where a menu with widgets lives in the project, so it can be edited from
 * the view: an object's menu behaviour, a room's menu, the own elements of a
 * door menu or the favourites.
 */
export type MenuTarget =
    | { kind: 'object'; objectId: string; behaviorId: string }
    | { kind: 'room'; roomId: string }
    | { kind: 'door'; openingId: string }
    | { kind: 'favorites' }
    /** A register of the start page (the first without `page`); an unknown id is a new register, added on saving. */
    | { kind: 'home'; page?: string };

/** The widget start page before anything is placed on it. */
export const defaultHomeMenu = (): MenuDef => ({ title: 'Zuhause', cols: 4, items: [] });

/** The registers of the start page (the page from before registers counts as the first). */
export function homePages(home: HomeScreen | undefined): HomePage[] {
    return home?.pages?.length ? home.pages : [{ id: 'main', menu: home?.menu ?? defaultHomeMenu() }];
}

/** The heading of the start page; before registers it was the page's title. */
export const homeTitle = (home: HomeScreen | undefined): string => home?.title ?? (home?.pages?.length ? undefined : home?.menu?.title) ?? 'Zuhause';

/** The start page with these registers (in the register form, the old single page dropped). */
export function withHomePages(home: HomeScreen | undefined, pages: HomePage[]): HomeScreen {
    const { menu: _old, ...rest } = home ?? {};
    void _old;
    const title = homeTitle(home);
    // the first time there are several registers: the old page becomes "Übersicht" (its title was the heading)
    if (!home?.pages?.length && pages.length > 1 && pages[0].menu.title === title) pages = [{ ...pages[0], menu: { ...pages[0].menu, title: 'Übersicht', icon: pages[0].menu.icon ?? '🏠' } }, ...pages.slice(1)];
    return { ...rest, title, pages };
}

/** A new, empty register next to the others (same columns as the first). */
export function newHomeMenu(pages: HomePage[]): MenuDef {
    return { title: `Register ${pages.length + 1}`, cols: pages[0]?.menu.cols ?? 4, autoCols: pages[0]?.menu.autoCols, items: [] };
}

/** The project's start page with a register removed (the last one stays). */
export function removeHomePage(p: Project, id: string): Project {
    const pages = homePages(p.style?.home);
    if (pages.length < 2 || !pages.some(x => x.id === id)) return p;
    return { ...p, style: { ...p.style, home: withHomePages(p.style?.home, pages.filter(x => x.id !== id)) } };
}

type MenuBehavior = Extract<Behavior, { type: 'menu' }>;

/** The menu a target stands for now (an empty one where there is none yet), or null when it no longer exists. */
export function menuOfTarget(p: Project, t: MenuTarget): MenuDef | null {
    switch (t.kind) {
        case 'object':
            for (const f of p.floors) {
                const b = f.objects[t.objectId]?.behaviors?.find(x => x.id === t.behaviorId);
                if (b?.type === 'menu') return { title: b.title, icon: b.icon, cols: b.cols, items: b.items };
            }
            return null;
        case 'room':
            for (const f of p.floors) {
                const r = f.rooms[t.roomId];
                if (r) return r.menu ?? { title: r.name, cols: 3, items: [] };
            }
            return null;
        case 'door':
            for (const f of p.floors)
                for (const w of Object.values(f.walls)) {
                    const o = w.openings.find(x => x.id === t.openingId);
                    if (o) return o.menu ?? { title: '', cols: 2, items: [] };
                }
            return null;
        case 'home': {
            const pages = homePages(p.style?.home);
            return (t.page ? pages.find(x => x.id === t.page) : pages[0])?.menu ?? newHomeMenu(pages);
        }
        case 'favorites': {
            const fav = p.style?.favorites;
            return fav ? { title: fav.title, icon: fav.icon, cols: fav.cols, items: fav.items } : { title: 'Favoriten', cols: 3, items: [] };
        }
    }
}

/** The project with the target's menu replaced (unchanged when the target is gone). */
export function applyMenuEdit(p: Project, t: MenuTarget, menu: MenuDef): Project {
    if (t.kind === 'home') {
        const home = p.style?.home;
        const pages = homePages(home);
        const id = t.page ?? pages[0].id;
        const next = pages.some(x => x.id === id) ? pages.map(x => (x.id === id ? { ...x, menu } : x)) : [...pages, { id, menu }];
        // a single page stays in the old form, so older versions of the app still read it
        const nextHome = next.length === 1 && !home?.pages?.length ? { ...home, menu } : withHomePages(home, next);
        return { ...p, style: { ...p.style, home: nextHome } } as Project;
    }
    if (t.kind === 'favorites') return { ...p, style: { ...p.style, favorites: { ...p.style?.favorites, ...menu } } };
    const floors = p.floors.map(f => {
        switch (t.kind) {
            case 'object': {
                const o = f.objects[t.objectId];
                if (!o?.behaviors?.some(b => b.id === t.behaviorId)) return f;
                const behaviors = o.behaviors.map(b => (b.id === t.behaviorId && b.type === 'menu' ? ({ ...b, ...menu } as MenuBehavior) : b));
                return { ...f, objects: { ...f.objects, [o.id]: { ...o, behaviors } } };
            }
            case 'room': {
                const r = f.rooms[t.roomId];
                if (!r) return f;
                return { ...f, rooms: { ...f.rooms, [r.id]: { ...r, menu } } };
            }
            case 'door': {
                const wall = Object.values(f.walls).find(w => w.openings.some(o => o.id === t.openingId));
                if (!wall) return f;
                const openings = wall.openings.map(o => (o.id === t.openingId ? { ...o, menu } : o));
                return { ...f, walls: { ...f.walls, [wall.id]: { ...wall, openings } } };
            }
        }
    });
    return { ...p, floors };
}
