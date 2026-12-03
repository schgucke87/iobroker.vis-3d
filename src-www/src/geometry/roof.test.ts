import { describe, expect, it } from 'vitest';
import type { Floor, Roof, Vec2 } from '../model/types';
import * as ops from '../model/ops';
import { roofFrame, roofHeightAt, roofPlanes, roofTop, roomRoofAt, roomRoofs, wallTopProfile } from './roof';

const P = (point: Vec2) => ({ kind: 'point' as const, point });
/** A 10 × 6 m house (outer wall faces from −0.2 to 10.2 / −0.2 to 6.2 with 40 cm walls). */
function house(roof: Partial<Roof>): Floor {
    const f: Floor = { id: 'f', name: 'DG', height: 1.0, slab: 0.2, nodes: {}, walls: {}, rooms: {}, objects: {} };
    const d = { thickness: 0.4, height: 1.0 };
    const pts: Vec2[] = [[0, 0], [10, 0], [10, 6], [0, 6]];
    for (let i = 0; i < 4; i++) ops.addWall(f, P(pts[i]), P(pts[(i + 1) % 4]), d);
    f.roof = { type: 'gable', pitch: 45, overhang: 0.5, ridge: 'auto', color: '#000', ...roof };
    return f;
}

describe('roofs', () => {
    it('gable: rests on the wall tops at the eaves and rises to the ridge in the middle', () => {
        const f = roofFrame(house({}))!;
        expect(f.alongX).toBe(true); // ridge along the longer side
        expect(roofHeightAt(f, [5, -0.2])).toBeCloseTo(1.0); // outer face of the eaves wall
        expect(roofHeightAt(f, [5, 3])).toBeCloseTo(1.0 + 3.2); // 45°: half the width (6.4 / 2)
        expect(roofTop(f)).toBeGreaterThan(4.2);
    });

    it('closes the gables: the end wall follows the roof up to the ridge', () => {
        const f = roofFrame(house({}))!;
        const prof = wallTopProfile(f, [0, 0], [0, 6]);
        // three points: both eaves and the ridge in the middle
        expect(prof.length).toBe(3);
        expect(prof[1][0]).toBeCloseTo(3);
        expect(prof[1][1]).toBeCloseTo(4.2);
        expect(prof[0][1]).toBeCloseTo(1.2); // centre line of the wall, 20 cm inside the outer face
    });

    it('caps interior walls at their own height under the slope', () => {
        const f = roofFrame(house({}))!;
        // an interior wall across the attic, 2.5 m high
        const prof = wallTopProfile(f, [5, 0], [5, 6], 2.5);
        expect(Math.max(...prof.map(p => p[1]))).toBeCloseTo(2.5);
        expect(prof.some(p => Math.abs(p[1] - 2.5) < 1e-9 && p[0] > 0.5 && p[0] < 3)).toBe(true);
        expect(prof[0][1]).toBeCloseTo(1.2);
    });

    it('hip: all four sides slope, the ridge is shorter than the house', () => {
        const f = roofFrame(house({ type: 'hip' }))!;
        expect(roofHeightAt(f, [0, 3])).toBeCloseTo(1.2); // end wall stays low
        expect(roofHeightAt(f, [5, 3])).toBeCloseTo(4.2);
        expect(roofPlanes(f).length).toBe(4);
    });

    it('shed and pyramid roofs', () => {
        const shed = roofFrame(house({ type: 'shed', pitch: 15 }))!;
        expect(roofHeightAt(shed, [5, -0.2])).toBeCloseTo(1.0);
        expect(roofHeightAt(shed, [5, 6.2])).toBeCloseTo(1.0 + Math.tan((15 * Math.PI) / 180) * 6.4);
        const flipped = roofFrame(house({ type: 'shed', pitch: 15, flip: true }))!;
        expect(roofHeightAt(flipped, [5, 6.2])).toBeCloseTo(1.0);
        const pyr = roofFrame(house({ type: 'pyramid' }))!;
        // all four planes meet at the centre
        expect(roofHeightAt(pyr, [5, 3])).toBeCloseTo(4.2);
        expect(roofHeightAt(pyr, [0, 3])).toBeLessThan(2);
    });

    it('overhangs continue the slope below the eaves', () => {
        const f = roofFrame(house({}))!;
        const ys = roofPlanes(f).flatMap(p => p.points.map(q => q[1]));
        expect(Math.min(...ys)).toBeCloseTo(1.0 - 0.5); // 45°, 50 cm overhang
    });
});

describe('roof mesh', () => {
    it('faces outwards: the top faces up, the underside down', async () => {
        const THREE = await import('three');
        const { buildRoofGeometry } = await import('./mesh');
        const f = roofFrame(house({}))!;
        const geo = buildRoofGeometry(roofPlanes(f), 0.2);
        const pos = geo.attributes.position;
        // the highest triangles (on top of the ridge) must face up
        const tops: number[] = [];
        for (let i = 0; i < pos.count; i += 3) {
            const a = new THREE.Vector3().fromBufferAttribute(pos, i);
            const b = new THREE.Vector3().fromBufferAttribute(pos, i + 1);
            const c = new THREE.Vector3().fromBufferAttribute(pos, i + 2);
            const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
            if (Math.abs(n.y) > 0.5) tops.push(n.y);
        }
        // as many faces up (top) as down (underside)
        expect(tops.filter(y => y > 0).length).toBe(tops.filter(y => y < 0).length);
        // the upper surface of each slab is above its underside: check one plane explicitly
        const plane = roofPlanes(f)[0];
        const g1 = buildRoofGeometry([plane], 0.2);
        const p = g1.attributes.position;
        const first = new THREE.Vector3().fromBufferAttribute(p, 0);
        const n1 = new THREE.Vector3().fromBufferAttribute(p, 1).sub(first).cross(new THREE.Vector3().fromBufferAttribute(p, 2).sub(first));
        expect(n1.y).toBeGreaterThan(0);
    });
});

describe('roof windows and dormers', () => {
    it('finds the roof plane at a point: height, slope and downhill direction', async () => {
        const { roofPointAt } = await import('./roofFeatures');
        const f = roofFrame(house({}))!;
        // on the side towards larger y the roof falls towards +y
        const rp = roofPointAt(f, [5, 5]);
        expect(rp.tan).toBeCloseTo(1, 3);
        expect(rp.downhill[0]).toBeCloseTo(0, 3);
        expect(rp.downhill[1]).toBeCloseTo(1, 3);
        expect(rp.height).toBeCloseTo(1.0 + (6.2 - 5));
        const other = roofPointAt(f, [5, 1]);
        expect(other.downhill[1]).toBeCloseTo(-1, 3);
    });

    it('builds a shed dormer whose roof meets the main roof', async () => {
        const { roofPointAt, dormerShape, DORMER_SHED_PITCH } = await import('./roofFeatures');
        const f = roofFrame(house({}))!;
        const rp = roofPointAt(f, [5, 5]);
        const d = dormerShape(rp, { id: 'd', type: 'dormer', x: 5, y: 5, width: 1.6, frontHeight: 1.3, dormerRoof: 'shed' })!;
        const tan2 = Math.tan((DORMER_SHED_PITCH * Math.PI) / 180);
        expect(d.depth).toBeCloseTo(1.3 / (1 - tan2), 5);
        // at the back the dormer roof is at the height of the main roof surface
        const back = d.roof[0][2];
        expect(back[1]).toBeCloseTo(rp.top + 1 * d.depth, 5);
        expect(d.window[3]).toBeLessThan(d.front[2][1]);
    });

    it('builds gable dormers and refuses dormers on flat roofs', async () => {
        const { roofPointAt, dormerShape } = await import('./roofFeatures');
        const f = roofFrame(house({}))!;
        const g = dormerShape(roofPointAt(f, [5, 5]), { id: 'd', type: 'dormer', x: 5, y: 5, width: 1.6, frontHeight: 1.2, dormerRoof: 'gable' })!;
        expect(g.front.length).toBe(5);
        expect(g.roof.length).toBe(2);
        const flat = roofFrame(house({ type: 'flat' }))!;
        expect(dormerShape(roofPointAt(flat, [5, 5]), { id: 'd', type: 'dormer', x: 5, y: 5, width: 1.6 })).toBeNull();
    });
});

describe('roofs on single rooms (garden shed)', () => {
    /** A garden with a 4 × 3 m shed (24 cm walls, 2.2 m high) and a lone garden wall elsewhere. */
    function garden(): Floor {
        const f: Floor = { id: 'g', name: 'Garten', kind: 'outdoor', height: 2.5, slab: 0.1, nodes: {}, walls: {}, rooms: {}, objects: {} };
        const d = { thickness: 0.24, height: 2.2 };
        const pts: Vec2[] = [[20, 0], [24, 0], [24, 3], [20, 3]];
        for (let i = 0; i < 4; i++) ops.addWall(f, P(pts[i]), P(pts[(i + 1) % 4]), d);
        ops.addWall(f, P([0, 10]), P([8, 10]), { thickness: 0.24, height: 1.2 });
        f.rooms.r = { id: 'r', name: 'Gartenhaus', anchor: [22, 1.5], roof: { type: 'gable', pitch: 30, overhang: 0.3, ridge: 'auto', color: '#000' } };
        return f;
    }

    it('rests on the shed walls and covers only the shed', () => {
        const [r, ...more] = roomRoofs(garden());
        expect(more).toHaveLength(0);
        expect(r.walls.size).toBe(4);
        expect(r.frame.base).toBeCloseTo(2.2);
        expect(r.box[0]).toBeCloseTo(19.88);
        expect(r.box[2]).toBeCloseTo(24.12);
        expect(r.box[3]).toBeCloseTo(3.12);
        expect(r.frame.alongX).toBe(true);
        // ridge: half the depth (3.24 / 2) at 30°, plus the roof's thickness
        expect(roofTop(r.frame)).toBeCloseTo(2.2 + 1.62 * Math.tan(Math.PI / 6) + 0.22, 2);
        expect(roomRoofAt([r], [22, 1])).toBe(r);
        expect(roomRoofAt([r], [4, 10])).toBeUndefined();
    });

    it('needs a room meta roof, and a storey roof takes precedence', () => {
        const f = garden();
        delete f.rooms.r.roof;
        expect(roomRoofs(f)).toHaveLength(0);
        const g = garden();
        g.roof = { type: 'flat', pitch: 0, overhang: 0, ridge: 'auto', color: '#000' };
        expect(roomRoofs(g)).toHaveLength(0);
    });
});
