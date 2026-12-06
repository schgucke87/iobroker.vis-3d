import { describe, expect, it } from 'vitest';
import { detectRooms } from '../geometry/rooms';
import { floorElevations } from '../model/store';
import { demoProject } from '../model/demo';
import { walkPlace } from './walkRoom';

describe('walkPlace', () => {
    const p = demoProject();
    const el = floorElevations(p);
    const floors = p.floors.map((floor, i) => ({ floor, elevation: el[i] }));
    const rooms = floors.map(f => detectRooms(f.floor));
    const eg = floors.findIndex(f => f.floor.name === 'Erdgeschoss');
    const og = floors.findIndex(f => f.floor.name === 'Obergeschoss');
    const name = (r: ReturnType<typeof walkPlace>) => {
        const i = floors.findIndex(f => f.floor.id === r.floorId);
        return i < 0 || r.room === null ? null : rooms[i][r.room].meta?.name;
    };
    it('finds the storey under the feet and the room there', () => {
        const a = walkPlace(floors, i => rooms[i], 3, el[eg] + 0.02, 2.5);
        expect(a.floorId).toBe(floors[eg].floor.id);
        expect(name(a)).toBe('Wohnzimmer');
        const b = walkPlace(floors, i => rooms[i], 3, el[og] + 0.02, 2.5);
        expect(b.floorId).toBe(floors[og].floor.id);
    });
    it('knows no room outside the house', () => {
        expect(walkPlace(floors, i => rooms[i], -20, 0, -20).room).toBeNull();
    });
});
