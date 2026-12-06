/**
 * Point lights in three.js shine through walls and ceilings (they cast no
 * shadows – with dozens of lamps that would be far too slow). This keeps
 * the house's lamps where they belong, in the shaders of all lit materials:
 *
 * - a lamp inside the house lights only its own storey (bands between the
 *   storeys' slabs) and only surfaces inside its own room – not the next
 *   room through the inner wall, the outside of the outer walls, the lawn or
 *   the terrace;
 * - a lamp outside (garden, outdoor wall lights) lights only what is outside
 *   the rooms, so it does not shine into the house through the walls.
 *
 * Lamps tell the shader which kind they are, and which room they are in, by
 * their decay (differences far too small to see): 2 + k · ROOM_STEP inside
 * (k = room number + 1, 0 = no room found: the whole storey), OUTDOOR_DECAY
 * outside.
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { Project } from '../model/types';
import { detectRooms } from '../geometry/rooms';

export const INDOOR_DECAY = 2;
export const OUTDOOR_DECAY = 2.002;
/** Decay step per room number (inside lamps). */
const ROOM_STEP = 1e-5;
/** Room numbers that fit below the outdoor decay. */
const MAX_ROOMS = 140;
const OUTDOOR_BORDER = 2.0015;


const MAX_BANDS = 8;

const uniforms = {
    uV3On: { value: 0 },
    uV3Slab: { value: new Array<number>(MAX_BANDS).fill(1e9) },
    uV3SlabN: { value: 0 },
    uV3Edges: { value: null as THREE.DataTexture | null },
    uV3Band: { value: Array.from({ length: MAX_BANDS + 1 }, () => new THREE.Vector2(0, 0)) },
    uV3Box: { value: Array.from({ length: MAX_BANDS + 1 }, () => new THREE.Vector4()) },
    uV3InvView: { value: new THREE.Matrix4() },
};

if (typeof window !== 'undefined' && new URLSearchParams(location.search).has('debug')) (window as unknown as { __v3u: unknown }).__v3u = uniforms;

const vertexDecl = /* glsl */ `
uniform mat4 uV3InvView;
varying vec3 vV3World;
`;

const fragmentDecl = /* glsl */ `
uniform float uV3On;
uniform float uV3Slab[${MAX_BANDS}];
uniform int uV3SlabN;
uniform sampler2D uV3Edges;
uniform vec2 uV3Band[${MAX_BANDS + 1}];
uniform vec4 uV3Box[${MAX_BANDS + 1}];
uniform mat4 uV3InvView;
varying vec3 vV3World;

int v3band(float y) {
    int b = 0;
    for (int i = 0; i < ${MAX_BANDS}; i++) {
        if (i >= uV3SlabN) break;
        if (y >= uV3Slab[i]) b = i + 1;
    }
    return b;
}

// the room of a band the point lies in: its number + 1, 0 outside all rooms, -1 when the band has no rooms
// (crossing test over the room edges, which lie room after room; the second row holds each edge's room number)
int v3room(vec2 p, int b) {
    int start = int(uV3Band[b].x);
    int count = int(uV3Band[b].y);
    if (count == 0) return -1;
    vec4 bb = uV3Box[b];
    if (p.x < bb.x || p.y < bb.y || p.x > bb.z || p.y > bb.w) return 0;
    bool c = false;
    int cur = -1;
    for (int i = 0; i < 4096; i++) {
        if (i >= count) break;
        int r = int(texelFetch(uV3Edges, ivec2(start + i, 1), 0).x + 0.5);
        if (r != cur) {
            if (c) return cur + 1;
            cur = r;
        }
        vec4 e = texelFetch(uV3Edges, ivec2(start + i, 0), 0);
        if ((e.y > p.y) != (e.w > p.y) && p.x < (e.z - e.x) * (p.y - e.y) / (e.w - e.y) + e.x) c = !c;
    }
    return c ? cur + 1 : 0;
}
`;

/** three's light loop with the culling inside the point light loop (drops lights where they do not belong). */
export const CULLED_LIGHTS = THREE.ShaderChunk.lights_fragment_begin.replace(
    'getPointLightInfo( pointLight, geometryPosition, directLight );',
    `getPointLightInfo( pointLight, geometryPosition, directLight );
if ( uV3On > 0.5 ) {
    vec3 v3lp = ( uV3InvView * vec4( pointLight.position, 1.0 ) ).xyz;
    bool v3out = pointLight.decay > ${OUTDOOR_BORDER.toFixed(4)};
    int v3lr = int( ( pointLight.decay - ${INDOOR_DECAY.toFixed(1)} ) / ${ROOM_STEP.toExponential()} + 0.5 );
    bool v3ok = v3out ? !v3fin : ( v3fin && v3band( v3lp.y ) == v3fb && ( v3lr == 0 || v3fr < 0 || v3fr == v3lr ) );
    if ( !v3ok ) directLight.color = vec3( 0.0 );
}`,
);
if (!CULLED_LIGHTS.includes('v3ok')) console.warn('vis-3d: point light culling could not be installed (three.js shader changed)');

/** Patches a lit material's shaders (once). */
function patch(m: THREE.Material) {
    const u = m.userData as { v3?: boolean };
    if (u.v3) return;
    u.v3 = true;
    const prev = m.onBeforeCompile;
    m.onBeforeCompile = (shader, renderer) => {
        prev?.call(m, shader, renderer);
        Object.assign(shader.uniforms, uniforms);
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', `#include <common>\n${vertexDecl}`)
            .replace('#include <project_vertex>', '#include <project_vertex>\nvV3World = (uV3InvView * mvPosition).xyz;');
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', `#include <common>\n${fragmentDecl}`)
            // the light loop itself is an include: expand it here to reach the point light loop
            .replace(
                '#include <lights_fragment_begin>',
                `int v3fb = v3band(vV3World.y);
int v3fr = uV3On > 0.5 ? v3room(vV3World.xz, v3fb) : -1;
bool v3fin = v3fr != 0;
${CULLED_LIGHTS}`,
            );
    };
    // the key must still tell apart materials whose own shader hooks differ
    const prevKey = m.customProgramCacheKey;
    const own = prevKey === THREE.Material.prototype.customProgramCacheKey ? (prev ? prev.toString() : '') : prevKey.call(m);
    m.customProgramCacheKey = () => `${own}|v3light`;
    m.needsUpdate = true;
}

const LIT = (m: THREE.Material) =>
    (m as THREE.MeshStandardMaterial).isMeshStandardMaterial || (m as THREE.MeshLambertMaterial).isMeshLambertMaterial || (m as THREE.MeshPhongMaterial).isMeshPhongMaterial;

/** Rooms of the indoor storeys as edges (x1, z1, x2, z2), per storey, plus bounding boxes. */
function roomEdges(project: Project) {
    const storeys = project.floors.filter(f => (f.kind ?? 'normal') !== 'outdoor');
    const edges: number[] = [];
    /** Room number of each edge (counted over all storeys). */
    const roomOf: number[] = [];
    const polys: { poly: [number, number][]; storey: number }[] = [];
    const ranges: { id: string; slab: number; start: number; count: number; box: [number, number, number, number] }[] = [];
    for (const f of storeys) {
        const start = edges.length / 4;
        const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
        for (const r of detectRooms(f)) {
            const poly = r.polygon;
            const n = polys.length;
            polys.push({ poly: poly as [number, number][], storey: ranges.length });
            for (let i = 0; i < poly.length; i++) {
                roomOf.push(n);
                const a = poly[i];
                const b = poly[(i + 1) % poly.length];
                edges.push(a[0], a[1], b[0], b[1]);
                box[0] = Math.min(box[0], a[0]);
                box[1] = Math.min(box[1], a[1]);
                box[2] = Math.max(box[2], a[0]);
                box[3] = Math.max(box[3], a[1]);
            }
        }
        ranges.push({ id: f.id, slab: f.slab, start, count: edges.length / 4 - start, box });
    }
    return { edges, roomOf, polys, ranges };
}

/** Where the storeys are now (bands, bottom to top) – for finding a lamp's room on the CPU, like the shader does. */
const live = { slabs: [] as number[], storeys: [] as number[], polys: [] as { poly: [number, number][]; storey: number }[] };

function inPoly(x: number, z: number, poly: [number, number][]) {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, zi] = poly[i];
        const [xj, zj] = poly[j];
        if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
    }
    return c;
}

/** The decay a lamp inside the house gets: tells the shader which room it is in (world position). */
export function indoorDecay(x: number, y: number, z: number): number {
    let band = 0;
    live.slabs.forEach((s, i) => {
        if (y >= s) band = i + 1;
    });
    const storey = live.storeys[band];
    if (storey === undefined) return INDOOR_DECAY;
    const n = live.polys.findIndex(p => p.storey === storey && inPoly(x, z, p.poly));
    return n < 0 || n + 1 > MAX_ROOMS ? INDOOR_DECAY : INDOOR_DECAY + (n + 1) * ROOM_STEP;
}

/**
 * Keeps the culling data in step with the scene: patches new materials, and
 * follows the storeys' heights (they move apart in the explosion view).
 */
export function LightCulling({ project }: { project: Project }) {
    const scene = useThree(s => s.scene);
    const data = useMemo(() => roomEdges(project), [project]);
    useEffect(() => {
        const n = Math.max(1, data.edges.length / 4);
        // row 0: the edges, row 1: their room numbers
        const arr = new Float32Array(n * 4 * 2);
        arr.set(data.edges);
        data.roomOf.forEach((r, i) => (arr[(n + i) * 4] = r));
        const tex = new THREE.DataTexture(arr, n, 2, THREE.RGBAFormat, THREE.FloatType);
        tex.minFilter = tex.magFilter = THREE.NearestFilter;
        tex.needsUpdate = true;
        uniforms.uV3Edges.value = tex;
        return () => tex.dispose();
    }, [data]);
    useEffect(
        () => () => {
            uniforms.uV3On.value = 0;
        },
        [],
    );

    const frame = useRef(0);
    const groups = useRef(new Map<string, THREE.Object3D>());
    const tmp = useMemo(() => new THREE.Vector3(), []);
    const floorY = (id: string) => {
        const g = groups.current.get(id);
        return g ? g.getWorldPosition(tmp).y : undefined;
    };
    useFrame(({ camera, clock }) => {
        uniforms.uV3InvView.value.copy(camera.matrixWorld);
        // storeys bottom to top at their current heights; the band border is the middle of the upper storey's slab
        const st = data.ranges
            .map(r => ({ ...r, y: floorY(r.id) }))
            .filter((r): r is typeof r & { y: number } => r.y !== undefined)
            .sort((a, b) => a.y - b.y)
            .slice(0, MAX_BANDS + 1);
        st.forEach((r, i) => {
            if (i > 0) uniforms.uV3Slab.value[i - 1] = r.y - r.slab / 2;
            uniforms.uV3Band.value[i].set(r.start, r.count);
            const [x0, z0, x1, z1] = r.box;
            uniforms.uV3Box.value[i].set(x0 - 0.01, z0 - 0.01, x1 + 0.01, z1 + 0.01);
        });
        uniforms.uV3SlabN.value = Math.max(0, st.length - 1);
        live.slabs = st.slice(1).map(r => r.y - r.slab / 2);
        live.storeys = st.map(r => data.ranges.indexOf(data.ranges.find(x => x.id === r.id)!));
        live.polys = data.polys;
        uniforms.uV3On.value = st.length ? 1 : 0;
        // new materials (objects loaded, colours changed …): look three times a second, by time – slow devices draw few frames
        if (clock.elapsedTime - frame.current > 0.3 || frame.current === 0) {
            frame.current = clock.elapsedTime || 1e-6;
            groups.current.clear();
            scene.traverse(o => {
                const id = (o.userData as { v3floor?: string }).v3floor;
                if (id) groups.current.set(id, o);
                const mat = (o as THREE.Mesh).material;
                if (!mat) return;
                for (const m of Array.isArray(mat) ? mat : [mat]) if (LIT(m)) patch(m);
            });
        }
    });
    return null;
}
