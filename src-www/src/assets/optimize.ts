/**
 * Merges a model's many small meshes into one mesh per material (and per
 * "glowing part"), so a bush of 60 leaves is one draw call instead of 60.
 * Draw calls are what makes the 3D view slow on phones and tablets.
 *
 * The order in which materials first appear stays the same, so colour
 * overrides by material index (listMaterials) keep pointing at the right
 * material. Meshes the merge cannot handle (skinned, instanced, morphing,
 * several materials per mesh, odd attributes) are kept as they are.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Same rule as the lamps' glowing parts (Objects3D): these stay apart, named so they are still found. */
const EMITTER_NAME = /light|lamp|leuchte|bulb|birne|shade|schirm|emit|glow/i;

const KEEP_ATTRIBUTES = ['position', 'normal', 'uv', 'color'];

interface Part {
    mesh: THREE.Mesh;
    geometry: THREE.BufferGeometry;
}

/** Number of meshes in an object (for tests and statistics). */
export function countMeshes(root: THREE.Object3D): number {
    let n = 0;
    root.traverse(o => (o as THREE.Mesh).isMesh && n++);
    return n;
}

/** Returns a new root with merged meshes (the input is left alone, its geometries are not disposed). */
export function mergeModel(root: THREE.Object3D): THREE.Object3D {
    root.updateMatrixWorld(true);
    const rootInverse = root.matrixWorld.clone().invert();
    const groups = new Map<string, { material: THREE.Material; emitter: boolean; castShadow: boolean; receiveShadow: boolean; parts: Part[] }>();
    const kept: THREE.Object3D[] = [];
    const materialIds = new Map<THREE.Material, number>();

    root.traverse(o => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const g = mesh.geometry as THREE.BufferGeometry;
        const mergeable =
            !(mesh as unknown as THREE.SkinnedMesh).isSkinnedMesh &&
            !(mesh as unknown as THREE.InstancedMesh).isInstancedMesh &&
            !Array.isArray(mesh.material) &&
            !Object.keys(g.morphAttributes).length &&
            !!g.attributes.position &&
            mesh.visible;
        if (!mergeable) {
            // keep it, positioned relative to the new root
            const copy = mesh.clone();
            copy.matrixAutoUpdate = true;
            new THREE.Matrix4().multiplyMatrices(rootInverse, mesh.matrixWorld).decompose(copy.position, copy.quaternion, copy.scale);
            kept.push(copy);
            if (!Array.isArray(mesh.material) && !materialIds.has(mesh.material)) materialIds.set(mesh.material, materialIds.size);
            return;
        }
        const material = mesh.material as THREE.Material;
        if (!materialIds.has(material)) materialIds.set(material, materialIds.size);
        const emitter = EMITTER_NAME.test(mesh.name) || EMITTER_NAME.test(material.name ?? '');
        const key = `${materialIds.get(material)}|${emitter}|${mesh.castShadow}|${mesh.receiveShadow}`;
        let group = groups.get(key);
        if (!group) {
            group = { material, emitter, castShadow: mesh.castShadow, receiveShadow: mesh.receiveShadow, parts: [] };
            groups.set(key, group);
        }
        const m = new THREE.Matrix4().multiplyMatrices(rootInverse, mesh.matrixWorld);
        group.parts.push({ mesh, geometry: bake(g, m) });
    });

    const out = new THREE.Group();
    out.name = root.name;
    out.userData = { ...root.userData };
    // materials in the order they first appeared, as before
    const ordered = [...groups.values()].sort((a, b) => materialIds.get(a.material)! - materialIds.get(b.material)!);
    for (const group of ordered) {
        const geometry = group.parts.length === 1 ? group.parts[0].geometry : mergeParts(group.parts.map(p => p.geometry));
        if (!geometry) {
            // could not merge (attributes differ): keep them separately
            for (const p of group.parts) out.add(meshFor(p.geometry, group, p.mesh.name));
            continue;
        }
        out.add(meshFor(geometry, group, group.emitter ? 'light-emitter' : group.parts[0].mesh.name));
    }
    kept.forEach(k => out.add(k));
    return out;
}

function meshFor(geometry: THREE.BufferGeometry, g: { material: THREE.Material; castShadow: boolean; receiveShadow: boolean }, name: string) {
    const mesh = new THREE.Mesh(geometry, g.material);
    mesh.name = name;
    mesh.castShadow = g.castShadow;
    mesh.receiveShadow = g.receiveShadow;
    return mesh;
}

/** The geometry in the root's frame: only the common attributes, always indexed, winding kept for mirrored parts. */
function bake(source: THREE.BufferGeometry, m: THREE.Matrix4): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    for (const name of KEEP_ATTRIBUTES) {
        const a = source.attributes[name];
        if (a) g.setAttribute(name, toFloat(a as THREE.BufferAttribute));
    }
    if (source.index) g.setIndex(source.index.clone());
    else g.setIndex([...Array(g.attributes.position.count).keys()]);
    if (!g.attributes.normal) g.computeVertexNormals();
    g.applyMatrix4(m);
    // a mirroring transform turns the triangles inside out: swap their winding back
    if (m.determinant() < 0) {
        const idx = g.index!;
        for (let i = 0; i + 2 < idx.count; i += 3) {
            const b = idx.getX(i + 1);
            idx.setX(i + 1, idx.getX(i + 2));
            idx.setX(i + 2, b);
        }
    }
    return g;
}

/** Plain float copy of an attribute (quantised, normalised or interleaved ones included). */
function toFloat(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): THREE.BufferAttribute {
    const n = a.count;
    const size = a.itemSize;
    const out = new Float32Array(n * size);
    for (let i = 0; i < n; i++) for (let c = 0; c < size; c++) out[i * size + c] = a.getComponent(i, c);
    return new THREE.BufferAttribute(out, size);
}

function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
    // every part needs the same attributes: keep those all have, fill in a missing uv
    const common = KEEP_ATTRIBUTES.filter(n => parts.every(p => p.attributes[n]));
    const wantUv = !common.includes('uv') && parts.some(p => p.attributes.uv);
    for (const p of parts) {
        for (const n of Object.keys(p.attributes)) if (!common.includes(n) && !(wantUv && n === 'uv')) p.deleteAttribute(n);
        if (wantUv && !p.attributes.uv) p.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(p.attributes.position.count * 2), 2));
    }
    // item sizes must match too (e.g. RGB vs RGBA colours)
    for (const n of Object.keys(parts[0].attributes)) {
        const size = parts[0].attributes[n].itemSize;
        if (parts.some(p => p.attributes[n].itemSize !== size)) return null;
    }
    try {
        return mergeGeometries(parts, false);
    } catch {
        return null;
    }
}
