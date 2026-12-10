import { describe, expect, it } from 'vitest';
import { demoProject } from './demo';
import { applyMenuEdit, homePages, homeTitle, menuOfTarget, removeHomePage, type MenuTarget } from './menuTarget';

const project = () => demoProject({ bindings: true });

describe('menu targets', () => {
    it('object menu: read and replace, other floors untouched', () => {
        const p = project();
        const floor = p.floors.find(f => Object.values(f.objects).some(o => o.behaviors?.some(b => b.id === 'b_menu')))!;
        const obj = Object.values(floor.objects).find(o => o.behaviors?.some(b => b.id === 'b_menu'))!;
        const t: MenuTarget = { kind: 'object', objectId: obj.id, behaviorId: 'b_menu' };
        const m = menuOfTarget(p, t)!;
        expect(m.title).toBe('Wohnzimmer');
        const next = applyMenuEdit(p, t, { ...m, items: m.items.slice(0, 1), title: 'Neu' });
        expect(menuOfTarget(next, t)).toMatchObject({ title: 'Neu', items: [m.items[0]] });
        const b = Object.values(next.floors.find(f => f.id === floor.id)!.objects).find(o => o.id === obj.id)!.behaviors!.find(x => x.id === 'b_menu')!;
        expect(b.type).toBe('menu');
        expect(next.floors.filter(f => f.id !== floor.id)).toEqual(p.floors.filter(f => f.id !== floor.id));
        expect(menuOfTarget(p, t)!.title).toBe('Wohnzimmer'); // the original stays
    });
    it('room menu', () => {
        const p = project();
        const room = p.floors.flatMap(f => Object.values(f.rooms)).find(r => r.name === 'Wohnzimmer')!;
        const t: MenuTarget = { kind: 'room', roomId: room.id };
        const m = menuOfTarget(p, t)!;
        const next = applyMenuEdit(p, t, { ...m, cols: 4 });
        expect(menuOfTarget(next, t)!.cols).toBe(4);
    });
    it('room without menu gives an empty one; a missing target null and no change', () => {
        const p = project();
        const room = p.floors.flatMap(f => Object.values(f.rooms)).find(r => !r.menu)!;
        expect(menuOfTarget(p, { kind: 'room', roomId: room.id })).toMatchObject({ items: [] });
        expect(menuOfTarget(p, { kind: 'room', roomId: 'nope' })).toBeNull();
        expect(applyMenuEdit(p, { kind: 'object', objectId: 'nope', behaviorId: 'x' }, { title: '', cols: 1, items: [] }).floors).toEqual(p.floors);
    });
    it('door elements and favourites', () => {
        const p = project();
        const wall = p.floors.flatMap(f => Object.values(f.walls)).find(w => w.openings.some(o => o.type === 'door'))!;
        const door = wall.openings.find(o => o.type === 'door')!;
        const t: MenuTarget = { kind: 'door', openingId: door.id };
        const item = { id: 'k', kind: 'text' as const, label: 'Hallo', x: 0, y: 0, w: 1, h: 1 };
        const next = applyMenuEdit(p, t, { title: 'Tür', cols: 2, items: [item] });
        expect(menuOfTarget(next, t)!.items).toEqual([item]);
        const fav = applyMenuEdit(p, { kind: 'favorites' }, { title: 'F', cols: 2, items: [] });
        expect(fav.style?.favorites).toMatchObject({ title: 'F', cols: 2, items: [] });
    });
    it('the widget start page keeps its mode', () => {
        const p = project();
        expect(menuOfTarget(p, { kind: 'home' })).toMatchObject({ cols: 4, items: [] });
        const withMode = { ...p, style: { ...p.style!, home: { mode: 'widgets' as const } } };
        const item = { id: 'f', kind: 'floors' as const, label: 'Stockwerke', x: 0, y: 0, w: 2, h: 2 };
        const next = applyMenuEdit(withMode, { kind: 'home' }, { title: 'Start', cols: 6, items: [item] });
        expect(next.style?.home).toMatchObject({ mode: 'widgets', menu: { title: 'Start', cols: 6, items: [item] } });
        expect(menuOfTarget(next, { kind: 'home' })!.items).toEqual([item]);
    });
    it('start page registers: the old page is the first, a new id adds one, removing keeps the last', () => {
        const p = project();
        const old = { ...p, style: { ...p.style, home: { mode: 'widgets' as const, menu: { title: 'Zuhause', cols: 6, items: [] } } } };
        expect(homePages(old.style.home)).toHaveLength(1);
        expect(homeTitle(old.style.home)).toBe('Zuhause');
        // one page edited: stays in the old form
        const same = applyMenuEdit(old, { kind: 'home' }, { title: 'Zuhause', cols: 5, items: [] });
        expect(same.style!.home!.menu!.cols).toBe(5);
        expect(same.style!.home!.pages).toBeUndefined();
        // a second register: the old page becomes "Übersicht", the old title the heading
        const two = applyMenuEdit(same, { kind: 'home', page: 'p2' }, { title: 'Licht', cols: 5, items: [] });
        const pages = homePages(two.style!.home);
        expect(pages.map(x => x.menu.title)).toEqual(['Übersicht', 'Licht']);
        expect(homeTitle(two.style!.home)).toBe('Zuhause');
        expect(two.style!.home!.menu).toBeUndefined();
        expect(menuOfTarget(two, { kind: 'home', page: 'p2' })!.title).toBe('Licht');
        expect(menuOfTarget(two, { kind: 'home', page: 'neu' })!.title).toBe('Register 3');
        const one = removeHomePage(two, pages[0].id);
        expect(homePages(one.style!.home).map(x => x.id)).toEqual(['p2']);
        expect(removeHomePage(one, 'p2')).toBe(one);
    });
});
