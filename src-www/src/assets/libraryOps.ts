/**
 * Library actions on single assets: duplicate, export (GLB or a vis-3d
 * package that keeps name, category, mount and the furniture-editor
 * document) and importing such a package again.
 */
import type { AssetMeta } from '../model/types';
import { useEditor } from '../model/store';
import { uid } from '../model/ops';
import { createBuiltin, disposeObject, isBuiltin } from './builtin';
import { base64ToBuffer, bufferToBase64, getAssetData, invalidateAsset, putAssetData } from './assetStore';
import { exportGLB, renderThumbnail } from './importer';

export const PACKAGE_EXT = '.vis3d-asset';

/** The model of an asset as GLB (built-in models are exported on the fly). */
export async function assetGLB(a: AssetMeta): Promise<ArrayBuffer> {
    if (isBuiltin(a.id)) {
        const obj = createBuiltin(a.id);
        if (!obj) throw new Error('Modell nicht gefunden');
        try {
            return await exportGLB(obj);
        } finally {
            disposeObject(obj);
        }
    }
    const data = await getAssetData(a.id);
    if (!data) throw new Error('Modelldatei nicht gefunden');
    return data;
}

function thumbnailOf(a: AssetMeta): string | undefined {
    if (a.thumbnail) return a.thumbnail;
    const obj = isBuiltin(a.id) ? createBuiltin(a.id) : null;
    if (!obj) return undefined;
    const t = renderThumbnail(obj);
    disposeObject(obj);
    return t;
}

async function addCopy(meta: Omit<AssetMeta, 'id'>, data: ArrayBuffer): Promise<AssetMeta> {
    const id = uid('a');
    await putAssetData(id, data);
    const copy: AssetMeta = { ...meta, id, bytes: data.byteLength };
    useEditor.getState().addAsset(copy);
    invalidateAsset(id);
    return copy;
}

/** A copy of an asset in the project's library ("… (Kopie)"); built-in models become own, editable entries. */
export async function duplicateAsset(a: AssetMeta): Promise<AssetMeta> {
    const data = await assetGLB(a);
    const { id: _id, ...rest } = a; // eslint-disable-line @typescript-eslint/no-unused-vars
    return addCopy({ ...rest, name: `${a.name} (Kopie)`, thumbnail: thumbnailOf(a), cad: a.cad ? structuredClone(a.cad) : undefined }, data);
}

const safeName = (n: string) => n.replace(/[^\w\-äöüÄÖÜß ()]+/g, '_').trim() || 'modell';

function download(data: BlobPart, name: string, type: string) {
    const url = URL.createObjectURL(new Blob([data], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Download as GLB, for other programs (Blender, other projects' import). */
export async function exportAssetGLB(a: AssetMeta) {
    download(await assetGLB(a), `${safeName(a.name)}.glb`, 'model/gltf-binary');
}

interface AssetPackage {
    format: 'vis3d-asset';
    version: 1;
    meta: Omit<AssetMeta, 'id' | 'bytes'>;
    glb: string;
}

/** Download as a vis-3d package: keeps name, category, mount, thumbnail and the furniture-editor document. */
export async function exportAssetPackage(a: AssetMeta) {
    const { id: _id, bytes: _b, ...meta } = a; // eslint-disable-line @typescript-eslint/no-unused-vars
    const pkg: AssetPackage = { format: 'vis3d-asset', version: 1, meta: { ...meta, thumbnail: thumbnailOf(a) }, glb: bufferToBase64(await assetGLB(a)) };
    download(JSON.stringify(pkg), `${safeName(a.name)}${PACKAGE_EXT}`, 'application/json');
}

export const isAssetPackage = (f: File) => f.name.toLowerCase().endsWith(PACKAGE_EXT);

/** Adds an exported package to the library. */
export async function importAssetPackage(f: File): Promise<AssetMeta> {
    let pkg: AssetPackage;
    try {
        pkg = JSON.parse(await f.text());
    } catch {
        throw new Error(`${f.name} ist keine gültige vis-3d-Objektdatei`);
    }
    if (pkg?.format !== 'vis3d-asset' || typeof pkg.glb !== 'string' || !pkg.meta?.name) throw new Error(`${f.name} ist keine vis-3d-Objektdatei`);
    return addCopy(pkg.meta, base64ToBuffer(pkg.glb));
}
