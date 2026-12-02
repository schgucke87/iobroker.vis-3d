import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { countMeshes, mergeModel } from './optimize';
import { builtinAssets, createBuiltin } from './builtin';
import { listMaterials } from './assetStore';

const box = (o: THREE.Object3D) => new THREE.Box3().setFromObject(o, true);

describe('mergeModel', () => {
    it('keeps every built-in model the same size, materials and glowing parts, with fewer meshes', () => {
        let before = 0;
        let after = 0;
        for (const a of builtinAssets()) {
            const obj = createBuiltin(a.id)!;
            const merged = mergeModel(obj);
            before += countMeshes(obj);
            after += countMeshes(merged);
            const b0 = box(obj);
            const b1 = box(merged);
            expect(b1.min.distanceTo(b0.min), a.id).toBeLessThan(1e-4);
            expect(b1.max.distanceTo(b0.max), a.id).toBeLessThan(1e-4);
            // same materials in the same order: colour overrides by index still fit
            expect(listMaterials(merged).map(m => m.name), a.id).toEqual(listMaterials(obj).map(m => m.name));
            // the 3D view's rule for glowing parts (Objects3D findEmitters)
            const rule = /light|lamp|leuchte|bulb|birne|shade|schirm|emit|glow/i;
            const glowing = (o: THREE.Object3D) => {
                let n = 0;
                o.traverse(x => {
                    const m = x as THREE.Mesh;
                    if (m.isMesh && (rule.test(m.name) || rule.test((m.material as THREE.Material).name ?? ''))) n++;
                });
                return n > 0;
            };
            expect(glowing(merged), a.id).toBe(glowing(obj));
        }
        expect(after).toBeLessThan(before * 0.5);
    });
    it('keeps mirrored parts facing outwards and converts quantised positions', () => {
        const g = new THREE.BoxGeometry(1, 1, 1);
        const q = new THREE.BufferAttribute(new Int16Array(g.attributes.position.array.length).map((_, i) => Math.round((g.attributes.position.array[i] as number) * 32767)), 3, true);
        const quant = new THREE.BufferGeometry();
        quant.setAttribute('position', q);
        quant.setIndex(g.index);
        const mat = new THREE.MeshStandardMaterial();
        const root = new THREE.Group();
        const a = new THREE.Mesh(quant, mat);
        a.position.x = 3;
        const b = new THREE.Mesh(g, mat);
        b.scale.x = -1;
        root.add(a, b);
        const merged = mergeModel(root);
        expect(countMeshes(merged)).toBe(1);
        const bb = box(merged);
        expect(bb.max.x).toBeCloseTo(3.5, 3);
        expect(bb.min.x).toBeCloseTo(-0.5, 3);
        // the mirrored box: its first triangle's normal still points like the original one
        const m = merged.children[0] as THREE.Mesh;
        const pos = m.geometry.attributes.position;
        const idx = m.geometry.index!;
        const tri = (base: number) => {
            const [i0, i1, i2] = [idx.getX(base), idx.getX(base + 1), idx.getX(base + 2)];
            const v = (i: number) => new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i));
            return new THREE.Vector3().crossVectors(v(i1).sub(v(i0)), v(i2).sub(v(i0))).normalize();
        };
        const n0 = tri(0);
        const nMirrored = tri(36);
        // box face 0 is +x; mirrored it becomes the -x face and must point to -x
        expect(n0.x).toBeGreaterThan(0.9);
        expect(nMirrored.x).toBeLessThan(-0.9);
    });
});
