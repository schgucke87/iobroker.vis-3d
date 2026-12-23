import { describe, expect, it } from 'vitest';
import { blindWidgetMenu } from './DoorBlindTiles';
import type { MenuItem } from '../model/types';

const blind = (p: Partial<MenuItem> = {}): MenuItem => ({ id: 'b', kind: 'blind', label: 'Jalousie Büro', stateId: 'x.pos', x: 0, y: 0, w: 1, h: 1, ...p });

describe('menu of the 1×1 blind', () => {
    it('is the shutter menu of the 3D view, titled like the widget', () => {
        const m = blindWidgetMenu(blind());
        expect(m.title).toBe('Jalousie Büro');
        expect(m.items.map(i => i.id)).toEqual(['up', 'half', 'down', 'pos']);
        expect(m.items.find(i => i.id === 'down')).toMatchObject({ stateId: 'x.pos', value: '0' });
    });
    it('stop instead of half, slats below, inverted values', () => {
        const m = blindWidgetMenu(blind({ blindStopId: 'x.stop', tiltId: 'x.tilt', blindInvert: true }));
        expect(m.items.map(i => i.id)).toEqual(['up', 'stop', 'down', 'pos', 'tilt']);
        expect(m.items.find(i => i.id === 'down')).toMatchObject({ value: '100' });
        expect(m.items.find(i => i.id === 'tilt')).toMatchObject({ kind: 'slider', stateId: 'x.tilt', y: 2, w: 3 });
    });
});
