import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildShape, insetPolygon, parseShapeId, shapeAssetId, shapeFromOutline, shapeMeta, shapeOutline, shapeTop } from './shapes';
import { computePlacement } from './placement';
import { newFloor } from '../model/store';
import type { Vec2 } from '../model/types';

const L: Vec2[] = [
    [1, 1],
    [4, 1],
    [4, 2],
    [2, 2],
    [2, 3],
    [1, 3],
];

describe('sketched objects', () => {
    it('centres the outline on its bounding box and round-trips through the asset id', () => {
        const sh = shapeFromOutline(L)!;
        expect(sh.x).toBeCloseTo(2.5);
        expect(sh.y).toBeCloseTo(2);
        const id = shapeAssetId(sh.params);
        expect(parseShapeId(id)).toEqual(sh.params);
        expect(shapeMeta(id)!.size).toEqual([3, 0.9, 2]);
    });

    it('drops repeated points (double click) and rejects outlines without area', () => {
        const sh = shapeFromOutline([[0, 0], [2, 0], [2, 0], [2, 1], [0, 1], [0, 1], [0, 0]])!;
        expect(sh.params.pts).toHaveLength(4);
        expect(shapeFromOutline([[0, 0], [1, 0], [2, 0]])).toBeNull();
        expect(shapeFromOutline([[0, 0], [1, 0]])).toBeNull();
    });

    it('puts the outline back where it was drawn, also rotated and scaled', () => {
        const sh = shapeFromOutline(L)!;
        const o = { assetId: shapeAssetId(sh.params), x: sh.x, y: sh.y, rotation: 0, scale: [1, 1, 1] as [number, number, number] };
        shapeOutline(o)!.forEach((p, i) => {
            expect(p[0]).toBeCloseTo(L[i][0]);
            expect(p[1]).toBeCloseTo(L[i][1]);
        });
        // a quarter turn counter-clockwise in the plan: local right (1, 0) points to (0, -1)
        const turned = shapeOutline({ ...o, rotation: Math.PI / 2 })!;
        expect(turned[0][0]).toBeCloseTo(sh.x + -1);
        expect(turned[0][1]).toBeCloseTo(sh.y + 1.5);
    });

    it('builds a body that covers the drawn outline in 3D (x = plan x, z = plan y)', () => {
        const sh = shapeFromOutline(L)!;
        const g = buildShape(sh.params);
        const box = new THREE.Box3().setFromObject(g);
        expect(box.min.x).toBeCloseTo(-1.5);
        expect(box.max.x).toBeCloseTo(1.5);
        expect(box.min.z).toBeCloseTo(-1);
        expect(box.max.z).toBeCloseTo(1);
        expect(box.min.y).toBeCloseTo(0);
        expect(box.max.y).toBeCloseTo(0.9);
        // the L's notch (plan x 2…4, y 2…3) stays empty: a ray straight down there hits nothing
        const ray = new THREE.Raycaster(new THREE.Vector3(3 - sh.x, 5, 2.5 - sh.y), new THREE.Vector3(0, -1, 0));
        expect(ray.intersectObject(g, true)).toHaveLength(0);
        const hit = new THREE.Raycaster(new THREE.Vector3(1.5 - sh.x, 5, 2.5 - sh.y), new THREE.Vector3(0, -1, 0));
        expect(hit.intersectObject(g, true)[0]?.point.y).toBeCloseTo(0.9);
    });

    it('a frame has a rim and a lower filling inside', () => {
        const sh = shapeFromOutline([[0, 0], [2, 0], [2, 1], [0, 1]], 'frame')!;
        const g = buildShape(sh.params);
        const down = (x: number, z: number) => new THREE.Raycaster(new THREE.Vector3(x, 5, z), new THREE.Vector3(0, -1, 0)).intersectObject(g, true)[0]?.point.y;
        // rim along the edges, the filling 8 cm lower in the middle
        expect(down(-0.95, 0)).toBeCloseTo(0.6);
        expect(down(0, 0.45)).toBeCloseTo(0.6);
        expect(down(0, 0)).toBeCloseTo(0.52);
        expect(down(0.5, 0.1)).toBeCloseTo(0.52);
    });

    it('insets a square evenly', () => {
        const sq: Vec2[] = [
            [0, 0],
            [2, 0],
            [2, 2],
            [0, 2],
        ];
        const r = insetPolygon(sq, 0.1);
        expect(r[0][0]).toBeCloseTo(0.1);
        expect(r[0][1]).toBeCloseTo(0.1);
        expect(r[2][0]).toBeCloseTo(1.9);
    });

    it('is not turned against a wall when moved close to one', () => {
        const sh = shapeFromOutline(L)!;
        const asset = shapeMeta(shapeAssetId(sh.params))!;
        const floor = newFloor('EG');
        floor.nodes = { a: { id: 'a', x: 0, y: 0 }, b: { id: 'b', x: 10, y: 0 } };
        floor.walls = { w: { id: 'w', a: 'a', b: 'b', thickness: 0.2, openings: [] } } as unknown as typeof floor.walls;
        const pl = computePlacement({ floor, asset, point: [5, 1.2], rotation: 0, scale: [1, 1, 1], grid: 0.1, snap: true });
        expect(pl.rotation).toBe(0);
        expect(pl.againstWall).toBe(false);
    });

    describe('houses', () => {
        // 10 m wide (x), 8 m deep (y): the ridge runs along x, 4 m from the eaves line
        const sh = shapeFromOutline([[0, 0], [10, 0], [10, 8], [0, 8]], 'house')!;
        const top = (g: THREE.Object3D, x: number, z: number) =>
            new THREE.Raycaster(new THREE.Vector3(x, 50, z), new THREE.Vector3(0, -1, 0)).intersectObject(g, true)[0]?.point.y;
        const rise = 4 * Math.tan((35 * Math.PI) / 180);

        it('has walls up to the eaves and a gable roof up to the ridge', () => {
            expect(sh.params.roof).toBe('gable');
            const g = buildShape(sh.params);
            expect(top(g, 0, 0)).toBeCloseTo(5.8 + rise, 3);
            expect(top(g, 0, 2)).toBeCloseTo(5.8 + rise / 2, 3);
            expect(shapeTop(sh.params)).toBeCloseTo(5.8 + rise, 3);
            expect(shapeMeta(shapeAssetId(sh.params))!.size[1]).toBeCloseTo(5.8 + rise, 3);
            // the overhang: 40 cm beyond the wall, lower than the eaves
            expect(top(g, 0, 4.2)).toBeLessThan(5.8);
        });

        it('a hip roof slopes down at the ends too; a turned ridge runs along y', () => {
            const hip = buildShape({ ...sh.params, roof: 'hip' });
            expect(top(hip, 0, 0)).toBeCloseTo(5.8 + rise, 3);
            expect(top(hip, 4.9, 0)).toBeLessThan(5.8 + 0.2 * rise);
            const turned = { ...sh.params, turn: true };
            expect(top(buildShape(turned), 0, 0)).toBeCloseTo(5.8 + 5 * Math.tan((35 * Math.PI) / 180), 3);
            expect(shapeTop(turned)).toBeCloseTo(5.8 + 5 * Math.tan((35 * Math.PI) / 180), 3);
        });

        it('a flat roof follows the outline', () => {
            const g = buildShape({ ...sh.params, roof: 'flat' });
            expect(top(g, 2, 2)).toBeCloseTo(6.05, 3);
            expect(parseShapeId(shapeAssetId({ ...sh.params, roof: 'flat' }))!.roof).toBe('flat');
        });
    });
});
