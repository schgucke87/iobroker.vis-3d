/**
 * Moving widgets between menus (start page ⇄ favourites) and laying a menu
 * out again for fewer columns (start page on a narrow screen).
 */
import type { MenuDef, MenuItem } from './types';
import { freeMenuCell } from './behaviors';
import { uid } from './ops';
import { fitGroup } from './menuGroups';

/** The same widget (kind, label and datapoint), so it is not copied twice. */
export const sameWidget = (a: MenuItem, b: MenuItem) => a.kind === b.kind && a.label === b.label && (a.stateId ?? '') === (b.stateId ?? '') && (a.playerId ?? '') === (b.playerId ?? '');

/** `items` added to the menu at the first free places (new ids, at most as wide as the menu); widgets already there are skipped. */
export function mergeItems(menu: Pick<MenuDef, 'cols' | 'items'>, items: MenuItem[]): { items: MenuItem[]; added: number } {
    const out = [...menu.items];
    let added = 0;
    for (const it of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
        if (out.some(o => sameWidget(o, it))) continue;
        const w = Math.min(it.w, menu.cols);
        out.push({ ...it, id: uid('mi'), w, ...freeMenuCell(out, menu.cols, w, it.h) });
        added++;
    }
    return { items: out, added };
}

/**
 * The items packed into `cols` columns in reading order (row by row, left to right), keeping their sizes where they fit;
 * an item wider than half the grid takes the whole width (no single column left over beside it).
 */
export function reflowItems(items: MenuItem[], cols: number): MenuItem[] {
    const placed: MenuItem[] = [];
    for (const it of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
        const w = it.w * 2 > cols ? cols : it.w;
        // a group narrower than designed: its widgets re-packed inside, its height following them
        const sized = it.kind === 'group' && w !== it.w ? fitGroup(it, w) : { ...it, w };
        placed.push({ ...sized, ...freeMenuCell(placed, cols, w, sized.h) });
    }
    return placed;
}

/** Columns that fit a screen `width` px wide (cells at least `minCell` px), never more than designed. */
export function fitCols(width: number, designed: number, minCell = 76, gap = 8, pad = 32): number {
    return Math.max(1, Math.min(designed, Math.floor((width - pad + gap) / (minCell + gap))));
}

/** The menu as shown on a screen of `width` px: unchanged, or with fewer columns and re-packed when `autoCols` is on and it does not fit. */
export function menuForWidth(menu: MenuDef, width: number): MenuDef {
    if (!menu.autoCols) return menu;
    const cols = fitCols(width, menu.cols);
    return cols === menu.cols ? menu : { ...menu, cols, items: reflowItems(menu.items, cols) };
}
