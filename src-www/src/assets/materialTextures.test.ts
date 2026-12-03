import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { cloneInstance, listMaterials } from './assetStore';
import { boxProjected, isDefaultTexture } from './materialTextures';
import { useEditor } from '../model/store';

function model(withUv = true) {
    const tex = new THREE.Texture();
    tex.repeat.set(2, 3);
    const wood = new THREE.MeshStandardMaterial({ name: 'Holz', map: tex });
    const metal = new THREE.MeshStandardMaterial({ name: 'Metall', color: '#888888' });
    const box = new THREE.BoxGeometry(2, 1, 1);
    if (!withUv) box.deleteAttribute('uv');
    const root = new THREE.Group();
    root.add(new THREE.Mesh(box, wood), new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), metal));
    return { root, tex };
}
const mats = (o: THREE.Object3D) => {
    const list: THREE.MeshStandardMaterial[] = [];
    o.traverse(x => (x as THREE.Mesh).isMesh && list.push((x as THREE.Mesh).material as THREE.MeshStandardMaterial));
    return list;
};

describe('material textures', () => {
    it('lists the model textures', () => {
        const { root, tex } = model();
        const list = listMaterials(root);
        expect(list[0].texture).toBe(tex);
        expect(list[1].texture).toBeUndefined();
    });

    it('removes a model texture, or repeats and turns it, without touching the prototype', () => {
        const { root, tex } = model();
        const plain = cloneInstance(root, undefined, { 0: { src: 'none' } });
        expect(mats(plain)[0].map).toBeNull();
        const tiled = cloneInstance(root, undefined, { 0: { repeat: 2, rotate: 90 } });
        const map = mats(tiled)[0].map!;
        expect(map).not.toBe(tex);
        expect(map.source).toBe(tex.source);
        expect(map.repeat.x).toBeCloseTo(4);
        expect(map.repeat.y).toBeCloseTo(6);
        expect(map.rotation).toBeCloseTo(Math.PI / 2);
        expect(tex.repeat.x).toBe(2);
        expect(mats(root)[0].map).toBe(tex);
    });

    it('lays a texture evenly in metres on request', () => {
        const { root } = model();
        const inst = cloneInstance(root, undefined, { 0: { project: true } });
        const mesh = inst.children[0] as THREE.Mesh;
        const proto = root.children[0] as THREE.Mesh;
        expect(mesh.geometry).not.toBe(proto.geometry);
        // the 2 m long top face spans 2 UV units
        const uv = mesh.geometry.attributes.uv;
        let min = Infinity;
        let max = -Infinity;
        for (let i = 0; i < uv.count; i++) {
            min = Math.min(min, uv.getX(i));
            max = Math.max(max, uv.getX(i));
        }
        expect(max - min).toBeCloseTo(2);
        // shared between instances
        expect((cloneInstance(root, undefined, { 0: { project: true } }).children[0] as THREE.Mesh).geometry).toBe(mesh.geometry);
        expect(boxProjected(proto.geometry)).toBe(mesh.geometry);
    });

    it('knows when a setting changes nothing', () => {
        expect(isDefaultTexture(undefined)).toBe(true);
        expect(isDefaultTexture({ repeat: 1 })).toBe(true);
        expect(isDefaultTexture({ src: 'none' })).toBe(false);
        expect(isDefaultTexture({ rotate: 90 })).toBe(false);
    });

    it('drops uploaded images nothing uses any more', () => {
        const st = useEditor.getState();
        const id = st.addObject({ assetId: 'builtin:box', x: 0, y: 0, elevation: 0, rotation: 0, scale: [1, 1, 1] });
        const t1 = useEditor.getState().addTexture({ name: 'a', src: 'data:image/png;base64,' });
        useEditor.getState().setMaterialTexture(id, [0], { src: `img:${t1}` });
        expect(useEditor.getState().project.textures?.[t1]).toBeDefined();
        useEditor.getState().setMaterialTexture(id, [0], { src: 'wood' });
        expect(useEditor.getState().project.textures).toBeUndefined();
        const o = Object.values(useEditor.getState().project.floors.flatMap(f => Object.values(f.objects))).find(x => x.id === id)!;
        expect(o.materialTextures).toEqual({ 0: { src: 'wood' } });
    });
});
