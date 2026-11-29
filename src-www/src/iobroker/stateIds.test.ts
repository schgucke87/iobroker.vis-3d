import { describe, expect, it } from 'vitest';
import { projectStateIds } from './connect';
import { demoProject } from '../model/demo';

describe('projectStateIds', () => {
    it('subscribes everything the view shows', () => {
        const ids = projectStateIds(demoProject({ bindings: true }));
        for (const id of ['demo.0.taster.klingel', 'demo.0.rollladen.wohnzimmer', 'demo.0.tuer.haustuer_schloss', 'demo.0.energie.pv_leistung']) expect(ids.has(id), id).toBe(true);
    });
    it('subscribes datapoints used only in the favourites', () => {
        const p = demoProject();
        p.style = { favorites: { title: 'Favoriten', cols: 3, items: [{ id: 'f', kind: 'button', label: 'Licht', stateId: 'hm-rpc.0.only_fav.STATE', x: 0, y: 0, w: 1, h: 1 }] } };
        expect(projectStateIds(p).has('hm-rpc.0.only_fav.STATE')).toBe(true);
    });
});
