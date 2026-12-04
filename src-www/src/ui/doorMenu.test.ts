import { describe, expect, it } from 'vitest';
import { doorMenu } from './ObjectMenu';
import type { Opening } from '../model/types';

const door = (extra: Partial<Opening> = {}): Opening => ({ id: 'd', type: 'door', offset: 1, width: 1, height: 2, sill: 0, ...extra }) as Opening;

describe('door menu', () => {
    it('puts own elements below lock and opener', () => {
        const m = doorMenu(
            door({
                lockId: 'a.lock',
                openerId: 'a.open',
                menu: { title: 'Haustür', icon: '🔔', cols: 3, items: [{ id: 'cam', kind: 'camera', label: 'Kamera', x: 0, y: 0, w: 3, h: 2 }] },
            }),
        );
        expect(m.title).toBe('Haustür');
        expect(m.icon).toBe('🔔');
        expect(m.cols).toBe(3);
        const cam = m.items.find(i => i.kind === 'camera')!;
        const opener = m.items.find(i => i.id === 'open')!;
        expect(cam.y).toBe(opener.y + 1);
        expect(new Set(m.items.map(i => i.id)).size).toBe(m.items.length);
    });
    it('works with own elements only', () => {
        const m = doorMenu(door({ menu: { title: '', cols: 2, items: [{ id: 'l', kind: 'button', label: 'Licht', x: 0, y: 0, w: 1, h: 1 }] } }));
        expect(m.title).toBe('Tür');
        expect(m.items).toHaveLength(1);
        expect(m.items[0].y).toBe(0);
    });
});
