import { describe, expect, it } from 'vitest';
import type { MenuItem } from './types';
import { dissolveGroup, fitGroup, groupStats, groupSummary, moveIntoGroup, settleItems } from './menuGroups';
import { reflowItems } from './menuLayout';
import { menuItemIds } from './behaviors';

const it_ = (id: string, x: number, y: number, w = 1, h = 1, extra: Partial<MenuItem> = {}): MenuItem => ({ id, kind: 'button', label: id, x, y, w, h, mode: 'toggle', stateId: `s.${id}`, ...extra });
const group = (children: MenuItem[], extra: Partial<MenuItem> = {}): MenuItem => ({ id: 'g', kind: 'group', label: 'Licht', x: 0, y: 0, w: 3, h: 2, children, ...extra });

describe('widget groups', () => {
    it('a group is as tall as its widgets plus the heading row', () => {
        expect(fitGroup(group([])).h).toBe(2);
        expect(fitGroup(group([it_('a', 0, 0), it_('b', 0, 1, 1, 2)])).h).toBe(4);
    });
    it('narrower: the widgets are re-packed inside', () => {
        const g = fitGroup(group([it_('a', 0, 0), it_('b', 1, 0), it_('c', 2, 0)]), 2);
        expect(g.children!.map(c => [c.x, c.y])).toEqual([[0, 0], [1, 0], [0, 1]]);
        expect(g.h).toBe(3);
    });
    it('a grown group pushes the widget it covers aside', () => {
        const items = settleItems([group([it_('a', 0, 0), it_('b', 0, 1)]), it_('x', 0, 2)], 3);
        const x = items.find(i => i.id === 'x')!;
        expect(items[0].h).toBe(3);
        expect(x.y).toBeGreaterThanOrEqual(3);
    });
    it('widgets moved in keep their arrangement; dissolving puts them back', () => {
        const menu = [group([], { y: 2 }), it_('a', 0, 0), it_('b', 1, 0), it_('c', 2, 1)];
        const moved = moveIntoGroup(menu, 'g', ['a', 'b'], 4);
        expect(moved.map(i => i.id)).toEqual(['g', 'c']);
        const g = moved[0];
        expect(g.children!.map(c => [c.id, c.x, c.y])).toEqual([['a', 0, 0], ['b', 1, 0]]);
        expect(g.h).toBe(2);
        const back = dissolveGroup(moved, 'g', 4);
        expect(back.map(i => i.id).sort()).toEqual(['a', 'b', 'c']);
    });
    it('summary from the switches and temperatures inside', () => {
        const g = group([it_('a', 0, 0), it_('b', 1, 0), { ...it_('t', 2, 0), kind: 'value', unit: '°C', stateId: 's.t' }]);
        const vals: Record<string, unknown> = { 's.a': true, 's.b': false, 's.t': 21.44 };
        const st = groupStats(g.children, id => vals[id] as never);
        expect(st).toMatchObject({ on: 1, switches: 2 });
        expect(groupSummary(st)).toBe('1 von 2 an · Ø 21,4 °C');
        expect(groupSummary(st, true)).toBe('1 an · 21,4 °C');
    });
    it('the datapoints inside are subscribed; a narrow screen keeps a group together', () => {
        const g = group([it_('a', 0, 0), it_('b', 2, 0)], { kind: 'folder' });
        expect(menuItemIds(g)).toEqual(['s.a', 's.b']);
        const flowed = reflowItems([fitGroup(group([it_('a', 0, 0), it_('b', 2, 0)], { w: 3 })), it_('x', 3, 0)], 2);
        expect(flowed[0]).toMatchObject({ w: 2, h: 2 });
        expect(flowed[0].children!.map(c => c.x)).toEqual([0, 1]);
    });
});
