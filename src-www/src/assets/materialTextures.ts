/**
 * Textures on the materials of placed objects: keep or remove a model's own
 * texture, lay a procedural pattern (wood, tiles, …) or an uploaded image on
 * it, and change how often it repeats and how it is turned.
 *
 * Patterns and images are tinted with the material's colour: a pattern is
 * drawn in that colour, an image is multiplied with it (white = as it is).
 */
import * as THREE from 'three';
import type { MaterialTexture, ProjectTexture } from '../model/types';
import { surfaceTexture } from '../view3d/textures';

export const TEXTURE_PATTERNS = {
    wood: 'Holz',
    tiles: 'Fliesen',
    stone: 'Stein',
    carpet: 'Teppich',
    paving: 'Pflaster',
    gravel: 'Kies',
    grass: 'Rasen',
    rooftiles: 'Dachziegel',
} as const;
export type TexturePattern = keyof typeof TEXTURE_PATTERNS;

export const isPattern = (src: string | undefined): src is TexturePattern => !!src && src in TEXTURE_PATTERNS;
export const imageId = (src: string | undefined) => (src?.startsWith('img:') ? src.slice(4) : null);

/** Is the setting the same as no setting at all? */
export function isDefaultTexture(t: MaterialTexture | undefined): boolean {
    return !t || (t.src === undefined && (t.repeat ?? 1) === 1 && !t.rotate && !t.project);
}

// ---------- images ----------

interface ImageEntry {
    image: HTMLImageElement;
    loaded: boolean;
    /** Textures made before the image had loaded: they are refreshed once it has. */
    waiting: Set<THREE.Texture>;
}
const images = new Map<string, ImageEntry>();

function imageEntry(t: ProjectTexture): ImageEntry {
    const key = `${t.id}|${t.src.length}`;
    let e = images.get(key);
    if (!e) {
        const image = new Image();
        const entry: ImageEntry = { image, loaded: false, waiting: new Set() };
        image.onload = () => {
            entry.loaded = true;
            entry.waiting.forEach(tex => (tex.needsUpdate = true));
            entry.waiting.clear();
        };
        image.src = t.src;
        images.set(key, (e = entry));
    }
    return e;
}

function imageTexture(t: ProjectTexture): THREE.Texture {
    const e = imageEntry(t);
    const tex = new THREE.Texture(e.image);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    if (e.loaded || e.image.complete) tex.needsUpdate = true;
    else e.waiting.add(tex);
    tex.addEventListener('dispose', () => e.waiting.delete(tex));
    return tex;
}

// ---------- even projection ----------

const projected = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();

/**
 * The geometry with UVs in metres, projected along the axis each vertex
 * faces most (box mapping): every side gets the texture at the same scale.
 */
export function boxProjected(g: THREE.BufferGeometry): THREE.BufferGeometry {
    let out = projected.get(g);
    if (out) return out;
    out = g.clone();
    if (!out.attributes.normal) out.computeVertexNormals();
    const pos = out.attributes.position;
    const nor = out.attributes.normal;
    const uv = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        const ax = Math.abs(nor.getX(i));
        const ay = Math.abs(nor.getY(i));
        const az = Math.abs(nor.getZ(i));
        if (ay >= ax && ay >= az) {
            uv[i * 2] = x;
            uv[i * 2 + 1] = z;
        } else if (ax >= az) {
            uv[i * 2] = z;
            uv[i * 2 + 1] = y;
        } else {
            uv[i * 2] = x;
            uv[i * 2 + 1] = y;
        }
    }
    out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    projected.set(g, out);
    return out;
}

// ---------- applying ----------

/**
 * Applies a texture setting to a (cloned, instance-owned) material. `color`
 * is the colour the material should show (override or the model's own).
 * Returns whether the mesh needs the even projection (the setting asks for
 * it, or a new texture goes on a mesh without UVs).
 */
export function applyTexture(
    mat: THREE.Material,
    setting: MaterialTexture,
    color: string | undefined,
    textures: Record<string, ProjectTexture> | undefined,
    hasUv: boolean,
): boolean {
    const std = mat as THREE.MeshStandardMaterial;
    if (!('map' in std)) return false;
    const original = std.map;
    const repeat = setting.repeat && setting.repeat > 0 ? setting.repeat : 1;
    const rotation = ((setting.rotate ?? 0) * Math.PI) / 180;
    let map: THREE.Texture | null = null;
    /** Metres one texture tile covers when the UVs are in metres. */
    let tileMetres = 1;
    const img = imageId(setting.src);
    if (setting.src === 'none') map = null;
    else if (isPattern(setting.src)) {
        const base = color ?? (std.color ? `#${std.color.getHexString()}` : '#cccccc');
        const p = surfaceTexture(setting.src, base);
        if (p) {
            map = p.texture.clone();
            tileMetres = p.metres;
        }
        // the pattern carries the colour itself
        std.color?.set('#ffffff');
    } else if (img) {
        const t = textures?.[img];
        if (t) {
            map = imageTexture(t);
            std.color?.set(color ?? '#ffffff');
        }
    } else if (original) {
        map = original.clone();
    }
    const needsProjection = !!map && (!!setting.project || (!hasUv && map !== null));
    if (map) {
        map.wrapS = map.wrapT = THREE.RepeatWrapping;
        map.center.set(0.5, 0.5);
        const base = setting.src === undefined && original ? original.repeat : new THREE.Vector2(1, 1);
        const k = needsProjection ? repeat / tileMetres : repeat;
        map.repeat.set(base.x * k, base.y * k);
        map.rotation = (setting.src === undefined && original ? original.rotation : 0) + rotation;
        map.needsUpdate = true;
        map.userData.instanceOwned = true;
    }
    std.map = map;
    std.needsUpdate = true;
    return needsProjection;
}

/** A small preview of a texture (data URL), or null if its image cannot be drawn. */
const thumbs = new WeakMap<object, string | null>();
export function textureThumb(tex: THREE.Texture | null | undefined, size = 40): string | null {
    const img = tex?.image as CanvasImageSource | undefined;
    if (!img) return null;
    const key = img as object;
    if (thumbs.has(key)) return thumbs.get(key)!;
    let url: string | null = null;
    try {
        const c = document.createElement('canvas');
        c.width = c.height = size;
        c.getContext('2d')!.drawImage(img, 0, 0, size, size);
        url = c.toDataURL();
    } catch {
        url = null;
    }
    thumbs.set(key, url);
    return url;
}

/** Reads an image file and scales it down to at most `max` pixels (JPEG, or PNG when it is transparent). */
export async function imageFileToTexture(file: File, max = 1024): Promise<Omit<ProjectTexture, 'id'>> {
    const url = URL.createObjectURL(file);
    try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const i = new Image();
            i.onload = () => resolve(i);
            i.onerror = () => reject(new Error('Bild konnte nicht gelesen werden'));
            i.src = url;
        });
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.width * k));
        c.height = Math.max(1, Math.round(img.height * k));
        const ctx = c.getContext('2d')!;
        ctx.drawImage(img, 0, 0, c.width, c.height);
        const data = ctx.getImageData(0, 0, c.width, c.height).data;
        let transparent = false;
        for (let i = 3; i < data.length; i += 4)
            if (data[i] < 250) {
                transparent = true;
                break;
            }
        return {
            name: file.name.replace(/\.[^.]+$/, '') || 'Bild',
            src: transparent ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.85),
        };
    } finally {
        URL.revokeObjectURL(url);
    }
}
