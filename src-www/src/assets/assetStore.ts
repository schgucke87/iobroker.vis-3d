/**
 * Storage and loading of 3D model assets.
 *
 * Imported models are stored as normalised GLB blobs: with ioBroker in the
 * adapter instance's file storage (vis-3d.0/main/assets/<id>.glb), in the
 * standalone app in the browser's IndexedDB.
 */
import * as THREE from 'three';
import { create } from 'zustand';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { createBuiltin, isBuiltin } from './builtin';
import { mergeModel } from './optimize';
import { canCompress, gunzip, gzip, isGzip } from './gzip';
import type { FileStore } from '../iobroker/backend';
import type { MaterialTexture, ProjectTexture } from '../model/types';
import { applyTexture, boxProjected, isDefaultTexture } from './materialTextures';
import { idbCache, pruneCache, readCached, stampsOf } from './assetCache';

let remote: FileStore | null = null;
/** Store models in ioBroker's file storage instead of the browser's IndexedDB. */
export function setAssetFiles(f: FileStore | null) {
    remote = f;
    stampsPromise = null;
}
const assetPath = (id: string) => `main/assets/${id}.glb`;

const DB_NAME = 'vis3d-assets';
const STORE = 'glb';

let dbPromise: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
    if (!dbPromise) {
        dbPromise = new Promise((resolve, reject) => {
            const req = indexedDB.open(DB_NAME, 1);
            req.onupgradeneeded = () => req.result.createObjectStore(STORE);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
    }
    return dbPromise;
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    return db().then(
        d =>
            new Promise<T>((resolve, reject) => {
                const req = fn(d.transaction(STORE, mode).objectStore(STORE));
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            }),
    );
}

// ---------- local copies of the models in ioBroker (see assetCache.ts) ----------

/** Stamps of the model files in ioBroker, read once (again after a model was written or deleted). */
let stampsPromise: Promise<Map<string, string>> | null = null;
function assetStamps(): Promise<Map<string, string>> {
    if (!remote?.list) return Promise.resolve(new Map());
    if (!stampsPromise) {
        const files = remote;
        stampsPromise = (async () => {
            const entries = await files.list!('main/assets');
            if (!entries) return new Map<string, string>();
            const stamps = stampsOf(entries);
            // copies of models that are gone: free the space (only with a complete listing)
            if (entries.length) void pruneCache(stamps, idbCache);
            return stamps;
        })().catch(() => new Map<string, string>());
    }
    return stampsPromise;
}

const writeRaw = async (id: string, data: ArrayBuffer): Promise<unknown> => {
    if (!remote) return tx('readwrite', s => s.put(data, id));
    await remote.writeBinary(assetPath(id), data);
    stampsPromise = null;
    await idbCache.delete(id).catch(() => undefined);
    return undefined;
};
const readRaw = async (id: string): Promise<ArrayBuffer | undefined> => {
    if (!remote) return tx<ArrayBuffer | undefined>('readonly', s => s.get(id));
    const files = remote;
    const stamp = (await assetStamps()).get(id) ?? null;
    const r = await readCached(id, stamp, () => files.readBinary(assetPath(id)), idbCache);
    return r.data;
};

/** Stores a model, gzip-compressed (about a fifth of the size) where the browser can. */
export const putAssetData = async (id: string, data: ArrayBuffer): Promise<unknown> => writeRaw(id, canCompress() && !isGzip(data) ? await gzip(data) : data);

/** Models stored before compression existed are compressed once when they are read (if we may write). */
const recompressed = new Set<string>();

/** Reads a model (GLB), unpacking it if it is stored compressed. */
export const getAssetData = async (id: string): Promise<ArrayBuffer | undefined> => {
    const data = await readRaw(id);
    if (!data) return undefined;
    if (isGzip(data)) return gunzip(data);
    if (canCompress() && !recompressed.has(id) && allowRecompress) {
        recompressed.add(id);
        void gzip(data)
            .then(z => writeRaw(id, z))
            .catch(() => undefined);
    }
    return data;
};

let allowRecompress = false;
/** The editor may rewrite stored models compressed (the viewer only reads). */
export function setRecompressAssets(on: boolean) {
    allowRecompress = on;
}
export const deleteAssetData = async (id: string): Promise<unknown> => {
    if (!remote) return tx('readwrite', s => s.delete(id));
    await remote.delete(assetPath(id));
    stampsPromise = null;
    await idbCache.delete(id).catch(() => undefined);
    return undefined;
};

// ---------- loading ----------

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);

const cache = new Map<string, Promise<THREE.Object3D | null>>();

/**
 * Models being read right now, for the progress notice: `done` and `total`
 * count since the last time nothing was loading; `failed` those that could
 * not be read.
 */
export const useAssetLoading = create<{ pending: number; done: number; total: number; failed: number }>(() => ({ pending: 0, done: 0, total: 0, failed: 0 }));
function loadStarted() {
    useAssetLoading.setState(s => (s.pending === 0 ? { pending: 1, done: 0, total: 1, failed: 0 } : { pending: s.pending + 1, total: s.total + 1 }));
}
function loadEnded(ok: boolean) {
    useAssetLoading.setState(s => ({ pending: Math.max(0, s.pending - 1), done: s.done + 1, failed: s.failed + (ok ? 0 : 1) }));
}
const listeners = new Set<() => void>();

/** Loads an asset's prototype object (shared; clone it before adding to a scene). */
export function loadAsset(id: string): Promise<THREE.Object3D | null> {
    let p = cache.get(id);
    if (!p) {
        if (isBuiltin(id)) {
            p = (async () => {
                const obj = createBuiltin(id);
                return obj ? mergeModel(obj) : null;
            })().catch(() => null);
            cache.set(id, p);
            return p;
        }
        loadStarted();
        let ok = false;
        p = (async () => {
            const data = await getAssetData(id);
            if (!data) return null;
            const gltf = await loader.parseAsync(data, '');
            gltf.scene.traverse(o => {
                const m = o as THREE.Mesh;
                if (m.isMesh) {
                    m.castShadow = true;
                    m.receiveShadow = true;
                }
            });
            // one mesh per material: far fewer draw calls (see optimize.ts)
            const model = mergeModel(gltf.scene);
            ok = true;
            return model;
        })()
            .catch(err => {
                console.error(`Asset ${id} konnte nicht geladen werden`, err);
                return null;
            })
            .finally(() => loadEnded(ok));
        cache.set(id, p);
    }
    return p;
}

/** Forget a cached asset (after deleting or replacing it). */
export function invalidateAsset(id: string) {
    cache.delete(id);
    listeners.forEach(l => l());
}

export function onAssetsChanged(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
}

export interface ModelMaterial {
    /** Index in the order the materials appear in the model (key of SceneObject.materialColors). */
    index: number;
    name: string;
    color: string;
    /** The model's own texture, if it has one. */
    texture?: THREE.Texture;
}

/** The distinct materials of a model, in a stable order. */
export function listMaterials(proto: THREE.Object3D): ModelMaterial[] {
    const seen = new Map<THREE.Material, ModelMaterial>();
    proto.traverse(o => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
            if (seen.has(mat)) continue;
            const color = (mat as THREE.MeshStandardMaterial).color;
            seen.set(mat, {
                index: seen.size,
                name: mat.name || o.name || `Material ${seen.size + 1}`,
                color: color ? `#${color.getHexString()}` : '#ffffff',
                texture: (mat as THREE.MeshStandardMaterial).map ?? undefined,
            });
        }
    });
    return [...seen.values()];
}

/**
 * Deep clone with its own materials, so each placed instance can be faded or
 * tinted independently. Geometry and textures stay shared. `colors` overrides
 * the colour of materials by their index (see listMaterials), `textures` their
 * texture (see materialTextures.ts; `images` are the project's uploaded ones).
 */
export function cloneInstance(
    proto: THREE.Object3D,
    colors?: Record<string, string>,
    textures?: Record<string, MaterialTexture>,
    images?: Record<string, ProjectTexture>,
): THREE.Object3D {
    // index the prototype's materials first; the shallow clone still shares them
    const index = new Map<THREE.Material, number>();
    for (const m of listMaterialsRaw(proto)) index.set(m, index.size);
    const copy = proto.clone(true);
    const clones = new Map<THREE.Material, THREE.Material>();
    /** Materials whose meshes get the even projection; null: only where the mesh has no UVs. */
    const project = new Map<THREE.Material, boolean>();
    const cloneOf = (mat: THREE.Material, hasUv: boolean) => {
        let c = clones.get(mat);
        if (!c) {
            c = mat.clone();
            const key = String(index.get(mat));
            const override = colors?.[key];
            const std = c as THREE.MeshStandardMaterial;
            if (override && std.color) std.color.set(override);
            const tex = textures?.[key];
            if (tex && !isDefaultTexture(tex)) project.set(c, applyTexture(c, tex, override, images, hasUv));
            clones.set(mat, c);
        }
        return c;
    };
    copy.traverse(o => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const hasUv = !!m.geometry.attributes.uv;
        m.material = Array.isArray(m.material) ? m.material.map(x => cloneOf(x, hasUv)) : cloneOf(m.material, hasUv);
        if (!Array.isArray(m.material) && project.get(m.material)) m.geometry = boxProjected(m.geometry);
    });
    return copy;
}

function listMaterialsRaw(proto: THREE.Object3D): THREE.Material[] {
    const list: THREE.Material[] = [];
    proto.traverse(o => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        for (const mat of Array.isArray(m.material) ? m.material : [m.material]) if (!list.includes(mat)) list.push(mat);
    });
    return list;
}

// ---------- export / import of asset data inside project files ----------

export function bufferToBase64(buf: ArrayBuffer): string {
    const bytes = new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
}

export function base64ToBuffer(b64: string): ArrayBuffer {
    const s = atob(b64);
    const bytes = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
    return bytes.buffer;
}
