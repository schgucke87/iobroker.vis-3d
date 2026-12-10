import type { Behavior, MenuDef, Project } from './types';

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
    | { kind: 'home' };

/** The widget start page before anything is placed on it. */
export const defaultHomeMenu = (): MenuDef => ({ title: 'Zuhause', cols: 4, items: [] });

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
        case 'home':
            return p.style?.home?.menu ?? defaultHomeMenu();
        case 'favorites': {
            const fav = p.style?.favorites;
            return fav ? { title: fav.title, icon: fav.icon, cols: fav.cols, items: fav.items } : { title: 'Favoriten', cols: 3, items: [] };
        }
    }
}

/** The project with the target's menu replaced (unchanged when the target is gone). */
export function applyMenuEdit(p: Project, t: MenuTarget, menu: MenuDef): Project {
    if (t.kind === 'home') return { ...p, style: { ...p.style, home: { ...p.style?.home, menu } } } as Project;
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
