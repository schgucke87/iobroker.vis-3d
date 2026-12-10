import { describe, expect, it } from 'vitest';
import { fitCols, menuForWidth, mergeItems, reflowItems } from './menuLayout';
import type { MenuItem } from './types';

const it_ = (id: string, x: number, y: number, w = 1, h = 1, label = id): MenuItem => ({ id, kind: 'button', label, x, y, w, h });

describe('menu layout', () => {
    it('merges widgets at free places and skips those already there', () => {
        const menu = { cols: 4, items: [it_('a', 0, 0, 2, 1)] };
        const r = mergeItems(menu, [it_('x', 0, 0, 1, 1, 'a'), it_('b', 0, 0, 6, 2), it_('c', 2, 0)]);
        expect(r.added).toBe(2);
        const b = r.items.find(i => i.label === 'b')!;
        expect(b.w).toBe(4);
        expect(b.id).not.toBe('b');
        expect(r.items.find(i => i.label === 'c')).toMatchObject({ x: 2, y: 0 });
        expect(b).toMatchObject({ x: 0, y: 1 });
    });

    it('packs items into fewer columns in reading order', () => {
        const items = [it_('a', 0, 0, 2, 2), it_('b', 2, 0, 3, 2), it_('c', 5, 0, 1, 1), it_('d', 0, 2, 8, 1)];
        const r = reflowItems(items, 4);
        expect(r.map(i => [i.id, i.x, i.y, i.w])).toEqual([
            ['a', 0, 0, 2],
            ['b', 0, 2, 4],
            ['c', 2, 0, 1],
            ['d', 0, 4, 4],
        ]);
    });

    it('fits the columns to the screen', () => {
        expect(fitCols(390, 8)).toBe(4);
        expect(fitCols(1300, 8)).toBe(8);
        expect(fitCols(1300, 6)).toBe(6);
        expect(fitCols(100, 6)).toBe(1);
        const menu = { title: '', cols: 8, items: [it_('a', 6, 0, 2, 1)] };
        expect(menuForWidth(menu, 390)).toBe(menu);
        expect(menuForWidth({ ...menu, autoCols: true }, 390)).toMatchObject({ cols: 4, items: [{ x: 0, y: 0, w: 2 }] });
        expect(menuForWidth({ ...menu, autoCols: true, items: [it_('a', 6, 0, 3, 1)] }, 390).items[0].w).toBe(4);
    });
});
