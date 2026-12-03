/**
 * Sketched objects: an outline drawn in the plan (e.g. traced from the floor
 * plan image), raised to a body – a kitchen counter, a raised bed, a pool, a
 * pedestal, a hedge. Like stairs, a sketch is an ordinary scene object whose
 * asset id carries its parameters ("shape:{…json…}"), so moving, rotating,
 * scaling, colours and undo work as for furniture.
 *
 * Model convention as for all assets: metres, Y up, pivot at the bottom
 * centre of the outline's bounding box. The outline is stored in the
 * object's own plan frame: x to the right, y to the front (3D +Z).
 */
import * as THREE from 'three';
import type { AssetMeta, SceneObject, Vec2 } from '../model/types';
import { objectAxes } from './placement';
import { signedArea } from './vec';

export type ShapeKind = 'block' | 'frame' | 'hedge' | 'house';
export type HouseRoof = 'gable' | 'hip' | 'flat';

export interface ShapeParams {
    kind: ShapeKind;
    /** Outline in the object's frame, centred on its bounding box (m). */
    pts: Vec2[];
    /** Height (m). */
    h: number;
    /** frame: thickness of the rim (m). */
    t?: number;
    /** frame: filled inside (soil, water) this far below the rim (m); undefined = open. */
    fill?: number;
    /** house: roof shape, pitch (°), ridge across the longer side unless turned. */
    roof?: HouseRoof;
    pitch?: number;
    turn?: boolean;
}

export const HOUSE_ROOFS: Record<HouseRoof, string> = { gable: 'Satteldach', hip: 'Walmdach', flat: 'Flachdach' };
const OVERHANG = 0.4;

export const SHAPE_KINDS: Record<ShapeKind, { label: string; hint: string; height: number }> = {
    block: { label: 'Block', hint: 'massiv: Arbeitsplatte, Schrank, Podest, Mauer', height: 0.9 },
    frame: { label: 'Rahmen', hint: 'Rand mit Füllung: Hochbeet, Pool, Sandkasten', height: 0.6 },
    hedge: { label: 'Hecke', hint: 'Grün, oben gerundet', height: 1.6 },
    house: { label: 'Haus', hint: 'einfaches Haus mit Dach, z. B. ein Nachbarhaus', height: 5.8 },
};

const PREFIX = 'shape:';
export const isShapeId = (id: string) => id.startsWith(PREFIX);

const r3 = (v: number) => Math.round(v * 1000) / 1000;
export const shapeAssetId = (p: ShapeParams) =>
    PREFIX + JSON.stringify({ ...p, pts: p.pts.map(([x, y]) => [r3(x), r3(y)]), h: r3(p.h), ...(p.t !== undefined ? { t: r3(p.t) } : {}) });

export function parseShapeId(id: string): ShapeParams | null {
    if (!isShapeId(id)) return null;
    try {
        const p = JSON.parse(id.slice(PREFIX.length)) as Partial<ShapeParams>;
        if (!Array.isArray(p.pts) || p.pts.length < 3) return null;
        const kind: ShapeKind = p.kind && p.kind in SHAPE_KINDS ? p.kind : 'block';
        const out: ShapeParams = { kind, pts: p.pts, h: Math.max(0.01, Number(p.h) || SHAPE_KINDS[kind].height), t: p.t, fill: p.fill };
        if (kind === 'house') {
            out.roof = p.roof && p.roof in HOUSE_ROOFS ? p.roof : 'gable';
            out.pitch = Math.min(60, Math.max(5, Number(p.pitch) || 35));
            if (p.turn) out.turn = true;
        }
        return out;
    } catch {
        return null;
    }
}

/**
 * A sketch from an outline in plan coordinates: the object's position (the bounding box centre) and
 * the outline relative to it. Repeated points are dropped; null for fewer than 3 points or no area.
 */
export function shapeFromOutline(plan: Vec2[], kind: ShapeKind = 'block'): { x: number; y: number; params: ShapeParams } | null {
    const pts: Vec2[] = [];
    for (const p of plan) {
        const last = pts[pts.length - 1];
        if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.005) pts.push(p);
    }
    if (pts.length > 1 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) <= 0.005) pts.pop();
    if (pts.length < 3 || Math.abs(signedArea(pts)) < 0.0025) return null;
    const xs = pts.map(p => p[0]);
    const ys = pts.map(p => p[1]);
    const x = (Math.min(...xs) + Math.max(...xs)) / 2;
    const y = (Math.min(...ys) + Math.max(...ys)) / 2;
    const params: ShapeParams = { kind, pts: pts.map(([px, py]) => [px - x, py - y]), h: SHAPE_KINDS[kind].height };
    if (kind === 'frame') {
        params.t = 0.12;
        params.fill = 0.08;
    }
    if (kind === 'house') {
        params.roof = 'gable';
        params.pitch = 35;
    }
    return { x, y, params };
}

/** The outline of a placed sketch in plan coordinates (position, rotation, scale, mirror applied). */
export function shapeOutline(o: Pick<SceneObject, 'assetId' | 'x' | 'y' | 'rotation' | 'scale' | 'mirror'>): Vec2[] | null {
    const p = parseShapeId(o.assetId);
    if (!p) return null;
    const { right, front } = objectAxes(o.rotation);
    const sx = o.scale[0] * (o.mirror ? -1 : 1);
    const sz = o.scale[2];
    return p.pts.map(([lx, ly]) => [o.x + right[0] * lx * sx + front[0] * ly * sz, o.y + right[1] * lx * sx + front[1] * ly * sz]);
}

/** Counter-clockwise in the shape's XY plane (x right, y = −plan y), as three.js wants outer contours. */
function contour(pts: Vec2[]): THREE.Vector2[] {
    const v = pts.map(([x, y]) => new THREE.Vector2(x, -y));
    return THREE.ShapeUtils.isClockWise(v) ? v.reverse() : v;
}

/** An inset of a polygon by d (mitred corners, limited at sharp ones). */
export function insetPolygon(pts: Vec2[], d: number): Vec2[] {
    const ccw = signedArea(pts) > 0;
    const n = pts.length;
    return pts.map((p, i) => {
        const a = pts[(i - 1 + n) % n];
        const b = pts[(i + 1) % n];
        const e1 = norm([p[0] - a[0], p[1] - a[1]]);
        const e2 = norm([b[0] - p[0], b[1] - p[1]]);
        // inward normals (left of the edge for a counter-clockwise polygon)
        const s = ccw ? 1 : -1;
        const n1: Vec2 = [-e1[1] * s, e1[0] * s];
        const n2: Vec2 = [-e2[1] * s, e2[0] * s];
        const m = norm([n1[0] + n2[0], n1[1] + n2[1]]);
        const cos = Math.max(0.35, m[0] * n1[0] + m[1] * n1[1]);
        return [p[0] + (m[0] * d) / cos, p[1] + (m[1] * d) / cos];
    });
}

function norm(v: Vec2): Vec2 {
    const l = Math.hypot(v[0], v[1]) || 1;
    return [v[0] / l, v[1] / l];
}

/** Extrudes a shape upwards from y0 to y1 (shape in XY, see contour). */
function prism(shape: THREE.Shape, y0: number, y1: number, bevel = 0): THREE.BufferGeometry {
    const depth = Math.max(0.001, y1 - y0 - 2 * bevel);
    const g = new THREE.ExtrudeGeometry(shape, {
        depth,
        bevelEnabled: bevel > 0,
        bevelThickness: bevel,
        bevelSize: bevel,
        bevelSegments: 3,
        curveSegments: 1,
    });
    g.rotateX(-Math.PI / 2);
    g.translate(0, y0 + bevel, 0);
    g.computeVertexNormals();
    return g;
}

function mesh(geo: THREE.BufferGeometry, m: THREE.Material) {
    const o = new THREE.Mesh(geo, m);
    o.castShadow = true;
    o.receiveShadow = true;
    return o;
}

export function buildShape(p: ShapeParams): THREE.Group {
    const g = new THREE.Group();
    const outer = new THREE.Shape(contour(p.pts));
    if (p.kind === 'hedge') {
        const leaves = new THREE.MeshStandardMaterial({ color: '#4f7a3a', roughness: 0.95, name: 'Hecke' });
        // inset a little so the rounded top stays inside the drawn outline
        const r = Math.min(0.25, p.h / 3, maxInset(p.pts));
        const shape = new THREE.Shape(contour(insetPolygon(p.pts, r)));
        g.add(mesh(prism(shape, 0, p.h, r), leaves));
        return g;
    }
    if (p.kind === 'house') return buildHouse(p, outer, g);
    const body = new THREE.MeshStandardMaterial({ color: p.kind === 'frame' ? '#9a8f80' : '#d9d4cb', roughness: 0.8, name: p.kind === 'frame' ? 'Rand' : 'Körper' });
    if (p.kind === 'block') {
        g.add(mesh(prism(outer, 0, p.h), body));
        return g;
    }
    const t = Math.min(p.t ?? 0.12, maxInset(p.pts) * 0.9);
    const inner = insetPolygon(p.pts, t);
    outer.holes.push(new THREE.Path(contour(inner).reverse()));
    g.add(mesh(prism(outer, 0, p.h), body));
    if (p.fill !== undefined) {
        const fill = new THREE.MeshStandardMaterial({ color: '#5a4636', roughness: 1, name: 'Füllung' });
        g.add(mesh(prism(new THREE.Shape(contour(inner)), 0, Math.max(0.01, p.h - p.fill)), fill));
    }
    return g;
}

/**
 * A simple house: the outline's walls up to the eaves, a roof over the outline's bounding box
 * (with overhang; a flat roof follows the outline). The ridge runs along the longer side.
 */
function buildHouse(p: ShapeParams, outer: THREE.Shape, g: THREE.Group): THREE.Group {
    const facade = new THREE.MeshStandardMaterial({ color: '#e6dfd3', roughness: 0.9, name: 'Fassade' });
    const roofMat = new THREE.MeshStandardMaterial({ color: '#8c4a3c', roughness: 0.8, name: 'Dach', side: THREE.DoubleSide });
    g.add(mesh(prism(outer, 0, p.h), facade));
    if (p.roof === 'flat') {
        g.add(mesh(prism(outer, p.h, p.h + 0.25), roofMat));
        return g;
    }
    const xs = p.pts.map(q => q[0]);
    const zs = p.pts.map(q => q[1]);
    const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    // ridge along x when the house is wider than deep (or turned)
    const alongX = x1 - x0 >= z1 - z0 !== !!p.turn;
    const tan = Math.tan(((p.pitch ?? 35) * Math.PI) / 180);
    // in a frame where u runs along the ridge and v across it; to the model: alongX ? (u, v) : (v, u)
    const [u0, u1, v0, v1] = alongX ? [x0, x1, z0, z1] : [z0, z1, x0, x1];
    const vm = (v0 + v1) / 2;
    const half = (v1 - v0) / 2;
    const ridgeY = p.h + half * tan;
    const eaveY = p.h - OVERHANG * tan;
    const at = (u: number, y: number, v: number) => (alongX ? [u, y, v] : [v, y, u]);
    const tris: number[][] = [];
    const quad = (a: number[], b: number[], c: number[], d: number[]) => tris.push(a, b, c, a, c, d);
    const A = u0 - OVERHANG;
    const B = u1 + OVERHANG;
    const left = vm - half - OVERHANG;
    const right = vm + half + OVERHANG;
    if (p.roof === 'hip') {
        // hips start where the slopes meet: half the depth in from the ends (a pyramid for a square)
        const inset = Math.min(half + OVERHANG, (B - A) / 2);
        const r0 = at(A + inset, ridgeY, vm);
        const r1 = at(B - inset, ridgeY, vm);
        quad(at(A, eaveY, left), r0, r1, at(B, eaveY, left));
        quad(at(B, eaveY, right), r1, r0, at(A, eaveY, right));
        tris.push(at(A, eaveY, right), r0, at(A, eaveY, left));
        tris.push(at(B, eaveY, left), r1, at(B, eaveY, right));
    } else {
        quad(at(A, eaveY, left), at(A, ridgeY, vm), at(B, ridgeY, vm), at(B, eaveY, left));
        quad(at(B, eaveY, right), at(B, ridgeY, vm), at(A, ridgeY, vm), at(A, eaveY, right));
        // gable ends: the wall continues up to the ridge
        const gables: number[][] = [];
        for (const u of [u0, u1]) gables.push(at(u, p.h, vm - half), at(u, ridgeY, vm), at(u, p.h, vm + half));
        const gg = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(gables.flat(), 3));
        gg.computeVertexNormals();
        const gm = facade.clone();
        gm.side = THREE.DoubleSide;
        g.add(mesh(gg, gm));
    }
    const rg = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(tris.flat(), 3));
    rg.computeVertexNormals();
    g.add(mesh(rg, roofMat));
    return g;
}

/** About how far the outline can be inset before it turns over (half its narrowest width). */
function maxInset(pts: Vec2[]): number {
    const xs = pts.map(p => p[0]);
    const ys = pts.map(p => p[1]);
    const narrow = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    const area = Math.abs(signedArea(pts));
    let perimeter = 0;
    pts.forEach((q, i) => {
        const n = pts[(i + 1) % pts.length];
        perimeter += Math.hypot(n[0] - q[0], n[1] - q[1]);
    });
    return Math.max(0.01, Math.min(narrow / 2, (2 * area) / perimeter) * 0.9);
}

/** Highest point of a sketch (a house: its ridge). */
export function shapeTop(p: ShapeParams): number {
    if (p.kind !== 'house' || p.roof === 'flat') return p.h + (p.kind === 'house' ? 0.25 : 0);
    const xs = p.pts.map(q => q[0]);
    const zs = p.pts.map(q => q[1]);
    const w = Math.max(...xs) - Math.min(...xs);
    const d = Math.max(...zs) - Math.min(...zs);
    const across = w >= d !== !!p.turn ? d : w;
    return p.h + (across / 2) * Math.tan(((p.pitch ?? 35) * Math.PI) / 180);
}

const metaCache = new Map<string, AssetMeta>();

export function shapeMeta(id: string): AssetMeta | undefined {
    const hit = metaCache.get(id);
    if (hit) return hit;
    const p = parseShapeId(id);
    if (!p) return undefined;
    const xs = p.pts.map(q => q[0]);
    const ys = p.pts.map(q => q[1]);
    const meta: AssetMeta = {
        id,
        name: p.kind === 'hedge' ? 'Hecke' : p.kind === 'house' ? 'Nachbarhaus' : p.kind === 'frame' ? 'Skizze (Rahmen)' : 'Skizze',
        category: 'other',
        mount: 'floor',
        // the drawn outline; the height up to the ridge
        size: [Math.max(...xs) - Math.min(...xs), shapeTop(p), Math.max(...ys) - Math.min(...ys)],
    };
    if (metaCache.size > 500) metaCache.clear();
    metaCache.set(id, meta);
    return meta;
}
