import { useEffect, useMemo, useRef } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import type { Roof } from '../model/types';
import { roofPlanes, ROOF_THICKNESS, type RoofFrame } from '../geometry/roof';
import { buildRoofGeometry } from '../geometry/mesh';
import { applySnowOpacity, snowMaterial, surfaceMaterial } from './textures';
import { createPvMats, RoofFeatures3D, type FeatureMaterials } from './RoofFeatures3D';
import { useEditor } from '../model/store';
import { OCCLUDER } from './LabelOcclusion';

/**
 * The roof of a storey (or of a single room). `state`: closed (on the house), open (lifted off and
 * faded out, so the storey under it can be seen) or hidden.
 */
export function Roof3D(props: {
    roof: Roof;
    /** Where it sits (see roofFrame / roomRoofs). */
    frame: RoofFrame | null;
    elevation: number;
    offset: number;
    state: 'closed' | 'open' | 'hidden';
    /** Explosion view: the roof slopes move apart, outwards and down their slope. */
    spread?: boolean;
    /** Opacity of the lying snow (0 = none). */
    snow?: number;
    /** Colour of the dormer walls (the facade colour). */
    wallColor?: string;
    onClick?: (e: ThreeEvent<MouseEvent>) => void;
}) {
    const { roof, frame } = props;
    const energy = useEditor(s => s.project.style?.energy);
    // one mesh per roof plane, so the slopes can fold apart in the explosion view
    const parts = useMemo(() => {
        if (!frame) return null;
        return roofPlanes(frame).map(plane => ({
            geometry: buildRoofGeometry([plane], ROOF_THICKNESS),
            dir: outward(plane.points),
            snow: snowLayer(plane.points),
        }));
    }, [frame]);
    useEffect(() => () => parts?.forEach(p => (p.geometry.dispose(), p.snow?.dispose())), [parts]);
    // a real layer above the roof: no depth tricks, so PV modules and roof windows above it stay clear
    const snowMat = useMemo(() => snowMaterial(1, false), []);
    useEffect(() => () => snowMat.dispose(), [snowMat]);
    const snow = props.snow ?? 0;
    const planeRefs = useRef<(THREE.Mesh | null)[]>([]);
    const spread = useRef(props.spread ? 1 : 0);
    const color = roof.color ?? '#8e4636';
    const material = useMemo(() => surfaceMaterial(roof.type === 'flat' ? 'gravel' : 'rooftiles', color, 1, { roughness: 0.8, side: THREE.DoubleSide }), [color, roof.type]);
    useEffect(() => () => material.dispose(), [material]);
    const wallColor = props.wallColor ?? '#e4e0d8';
    const extra = useMemo<Omit<FeatureMaterials, 'roof' | 'pv'>>(
        () => ({
            wall: new THREE.MeshStandardMaterial({ color: wallColor, roughness: 0.9 }),
            frame: new THREE.MeshStandardMaterial({ color: '#4a4f57', roughness: 0.5 }),
            glass: new THREE.MeshStandardMaterial({ color: '#9cc7e6', roughness: 0.05, transparent: true, opacity: 0.45 }),
            glassOpen: new THREE.MeshStandardMaterial({ color: '#ff8a4c', roughness: 0.2, transparent: true, opacity: 0.6 }),
            glassTilted: new THREE.MeshStandardMaterial({ color: '#ffcf4a', roughness: 0.2, transparent: true, opacity: 0.6 }),
        }),
        [wallColor],
    );
    useEffect(() => () => Object.values(extra).forEach(m => m.dispose()), [extra]);
    // own PV materials, so the modules fade out with the roof instead of vanishing at the end
    const pv = useMemo(() => (roof.features?.some(f => f.type === 'pv') ? createPvMats() : undefined), [roof.features]);
    useEffect(() => () => pv && Object.values(pv).forEach(m => m.dispose()), [pv]);
    const fade = useRef(props.state === 'closed' ? 1 : 0);

    const group = useRef<THREE.Group>(null);
    const anim = useRef({ lift: props.state === 'closed' ? 0 : 1, opacity: props.state === 'closed' ? 1 : 0, offset: props.offset });
    useFrame((state, dt) => {
        const g = group.current;
        if (!g) return;
        const a = anim.current;
        const k = 1 - Math.exp(-dt * 5);
        const lift = props.state === 'open' ? 1 : 0;
        const opacity = props.state === 'closed' ? 1 : 0;
        a.lift += (lift - a.lift) * k;
        // a hidden roof flies away with its storey, fading slowly
        a.opacity += (opacity - a.opacity) * (props.state === 'hidden' ? 1 - Math.exp(-dt * 2.2) : k);
        a.offset += (props.offset - a.offset) * k;
        if (Math.abs(a.opacity - opacity) < 1e-3) a.opacity = opacity;
        if (Math.abs(props.offset - a.offset) < 1e-3) a.offset = props.offset;
        if (Math.abs(lift - a.lift) < 1e-3) a.lift = lift;
        const spreadTo = props.spread ? 1 : 0;
        if (Math.abs(spreadTo - spread.current) < 1e-3) spread.current = spreadTo;
        if (a.opacity !== opacity || a.offset !== props.offset || a.lift !== lift || spread.current !== spreadTo) state.invalidate();
        g.position.y = props.elevation + a.offset + a.lift * 3;
        spread.current += ((props.spread ? 1 : 0) - spread.current) * k;
        parts?.forEach((p, i) => planeRefs.current[i]?.position.set(p.dir[0] * spread.current * SPREAD, 0, p.dir[1] * spread.current * SPREAD));
        g.visible = a.opacity > 0.01;
        const transparent = a.opacity < 0.999;
        if (material.transparent !== transparent) {
            material.transparent = transparent;
            material.needsUpdate = true;
        }
        material.opacity = a.opacity;
        material.depthWrite = a.opacity > 0.5;
        fade.current = a.opacity;
        for (const m of [extra.wall, extra.frame, ...(pv ? [pv.cells, pv.frame, pv.rack] : [])]) {
            if (m.transparent !== transparent) {
                m.transparent = transparent;
                m.needsUpdate = true;
            }
            m.opacity = a.opacity;
            m.depthWrite = a.opacity > 0.5;
        }
        applySnowOpacity(snowMat, snow * a.opacity);
        extra.glass.opacity = 0.45 * a.opacity;
        extra.glassOpen.opacity = 0.6 * a.opacity;
        extra.glassTilted.opacity = 0.6 * a.opacity;
    });

    if (!parts) return null;
    return (
        <group ref={group} position={[0, props.elevation + props.offset, 0]}>
            {parts.map((p, i) => (
                <mesh key={i} ref={el => void (planeRefs.current[i] = el)} geometry={p.geometry} material={material} castShadow receiveShadow userData={OCCLUDER} onClick={props.onClick}>
                    {snow > 0 && p.snow && <mesh geometry={p.snow} material={snowMat} receiveShadow raycast={() => null} renderOrder={-1} />}
                </mesh>
            ))}
            {frame && roof.features?.length ? (
                <RoofFeatures3D frame={frame} features={roof.features} mats={{ roof: material, ...extra, pv }} fade={fade} spread={spread} spreadBy={SPREAD} energy={energy} />
            ) : null}
        </group>
    );
}

/** How far the slopes fold apart in the explosion view (m). */
const SPREAD = 1.3;

/** Horizontal direction a roof plane faces (down its slope); none for a flat roof. */
function outward(points: [number, number, number][]): [number, number] {
    const [a, b, c] = points.map(p => new THREE.Vector3(...p));
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).normalize();
    if (n.y < 0) n.negate();
    const h = Math.hypot(n.x, n.z);
    return h < 0.05 ? [0, 0] : [n.x / h, n.z / h];
}

/**
 * Snow on a roof plane: a thin layer on its top face; steep planes (over ~55°) stay bare, the snow slides off.
 * 3 cm, so it stays clearly below the PV modules (from 4 cm above the roof) and the roof windows' glass.
 */
function snowLayer(points: [number, number, number][]): THREE.BufferGeometry | null {
    const v = points.map(p => new THREE.Vector3(...p));
    const n = new THREE.Vector3().subVectors(v[1], v[0]).cross(new THREE.Vector3().subVectors(v[2], v[0])).normalize();
    if (n.y < 0) n.negate();
    if (n.y < 0.57) return null;
    const lifted = v.map(p => p.clone().addScaledVector(n, ROOF_THICKNESS + 0.004));
    return buildRoofGeometry([{ points: lifted.map(p => [p.x, p.y, p.z] as [number, number, number]) }], 0.03);
}
