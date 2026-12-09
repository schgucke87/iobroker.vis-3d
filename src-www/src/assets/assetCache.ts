import type { FileEntry } from '../iobroker/backend';

/**
 * Local copies of the models stored in ioBroker: the app keeps each model in
 * the browser (IndexedDB) together with a stamp (last change and size of the
 * file in ioBroker). At the start one folder listing tells which copies are
 * still current; only new or changed models are downloaded again.
 */

export interface CachedAsset {
    stamp: string;
    data: ArrayBuffer;
}

/** Where the copies live (IndexedDB in the app, a Map in tests). */
export interface CacheStorage {
    get(id: string): Promise<CachedAsset | undefined>;
    put(id: string, v: CachedAsset): Promise<void>;
    delete(id: string): Promise<void>;
    keys(): Promise<string[]>;
}

/** The stamp of a file: only with both last change and size (else nothing is cached). */
export function fileStamp(e: FileEntry | undefined): string | null {
    return e && e.modified !== undefined && e.size !== undefined ? `${e.modified}-${e.size}` : null;
}

/** "assets/<id>.glb" names → stamp per asset id. */
export function stampsOf(entries: FileEntry[]): Map<string, string> {
    const out = new Map<string, string>();
    for (const e of entries) {
        const m = /^(.+)\.glb$/.exec(e.name.split('/').pop() ?? '');
        const st = fileStamp(e);
        if (m && st) out.set(m[1], st);
    }
    return out;
}

/**
 * Reads a model: the local copy when its stamp matches, else from ioBroker
 * (stored locally afterwards). Without a stamp nothing is cached; when the
 * download fails the last copy is used.
 */
export async function readCached(
    id: string,
    stamp: string | null,
    download: () => Promise<ArrayBuffer | null>,
    store: CacheStorage,
): Promise<{ data: ArrayBuffer | undefined; from: 'cache' | 'remote' | 'stale' | 'none' }> {
    const hit = await store.get(id).catch(() => undefined);
    if (hit && stamp && hit.stamp === stamp) return { data: hit.data, from: 'cache' };
    const data = await download().catch(() => null);
    if (data) {
        if (stamp) await store.put(id, { stamp, data }).catch(() => undefined);
        else if (hit) await store.delete(id).catch(() => undefined);
        return { data, from: 'remote' };
    }
    return hit ? { data: hit.data, from: 'stale' } : { data: undefined, from: 'none' };
}

/** Removes copies of models that no longer exist in ioBroker. */
export async function pruneCache(stamps: Map<string, string>, store: CacheStorage): Promise<number> {
    const keys = await store.keys().catch(() => [] as string[]);
    const gone = keys.filter(k => !stamps.has(k));
    await Promise.all(gone.map(k => store.delete(k).catch(() => undefined)));
    return gone.length;
}

// ---------- IndexedDB ----------

const DB_NAME = 'vis3d-asset-cache';
const STORE = 'files';
let dbPromise: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
    if (!dbPromise) {
        dbPromise = new Promise((resolve, reject) => {
            const req = indexedDB.open(DB_NAME, 1);
            req.onupgradeneeded = () => req.result.createObjectStore(STORE);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        dbPromise.catch(() => (dbPromise = null));
    }
    return dbPromise;
}

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    return db().then(
        d =>
            new Promise<T>((resolve, reject) => {
                const req = fn(d.transaction(STORE, mode).objectStore(STORE));
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => reject(req.error);
            }),
    );
}

export const idbCache: CacheStorage = {
    get: id => run<CachedAsset | undefined>('readonly', s => s.get(id)),
    put: (id, v) => run('readwrite', s => s.put(v, id)).then(() => undefined),
    delete: id => run('readwrite', s => s.delete(id)).then(() => undefined),
    keys: () => run<IDBValidKey[]>('readonly', s => s.getAllKeys()).then(k => k.map(String)),
};
