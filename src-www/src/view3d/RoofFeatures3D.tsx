import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { EnergyConfig, RoofFeature } from '../model/types';
import type { RoofFrame } from '../geometry/roof';
import { dormerShape, pvLayout, PV_MODULE, roofPointAt } from '../geometry/roofFeatures';
import { formatPower, num } from '../model/energy';
import { PV_LABELS, useLabelShown } from '../ui/Favorites';
import { buildRoofGeometry } from '../geometry/mesh';
import { useEnergy, useStateValue } from '../iobroker/connect';
import { contactLevel } from '../model/behaviors';
import { useOcclusion } from './LabelOcclusion';

export interface FeatureMaterials {
    roof: THREE.Material;
    wall: THREE.Material;
    frame: THREE.Material;
    glass: THREE.Material;
    glassOpen: THREE.Material;
    glassTilted: THREE.Material;
    /** PV modules: own materials per roof, so they fade with it (default: shared ones). */
    pv?: PvMaterials;
}

export type PvMaterials = { cells: THREE.MeshStandardMaterial; frame: THREE.MeshStandardMaterial; rack: THREE.MeshStandardMaterial };

/** Roof windows and dormers of a roof, in the storey's coordinate frame. */
export function RoofFeatures3D({
    frame,
    features,
    mats,
    spread,
    spreadBy = 0,
    energy,
    fade,
}: {
    frame: RoofFrame;
    features: RoofFeature[];
    /** 0…1: how visible the roof is right now (labels fade with it). */
    fade?: { current: number };
    mats: FeatureMaterials;
    /** 0…1: how far the roof planes have moved apart (explosion view); features move with their plane. */
    spread?: { current: number };
    spreadBy?: number;
    /** Energy settings: the total PV power is shown at the first array without a datapoint of its own. */
    energy?: EnergyConfig;
}) {
    const firstPv = features.find(f => f.type === 'pv' && !f.stateId)?.id;
    return (
        <>
            {features.map(f => (
                <Spread key={f.id} frame={frame} feature={f} spread={spread} by={spreadBy}>
                    {f.type === 'window' ? (
                        <RoofWindow frame={frame} feature={f} mats={mats} />
                    ) : f.type === 'pv' ? (
                        <>
                            <PvArray frame={frame} feature={f} mats={mats.pv} />
                            <PvLabel frame={frame} feature={f} energy={f.id === firstPv || f.stateId ? energy : undefined} fade={fade} />
                        </>
                    ) : (
                        <Dormer frame={frame} feature={f} mats={mats} />
                    )}
                </Spread>
            ))}
        </>
    );
}

/** Basis on the roof plane: X along the eaves, Y out of the roof, Z up the slope. */
function slopeBasis(frame: RoofFrame, x: number, y: number) {
    const rp = roofPointAt(frame, [x, y]);
    const [dx, dy] = rp.downhill;
    const X = new THREE.Vector3(-dy, 0, dx);
    const Z = new THREE.Vector3(-dx, rp.tan, -dy).normalize(); // up the slope
    let Y = new THREE.Vector3().crossVectors(Z, X);
    if (Y.y < 0) {
        X.negate();
        Y = new THREE.Vector3().crossVectors(Z, X);
    }
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y.normalize(), Z));
    return { rp, q };
}

let pvTexture: THREE.CanvasTexture | null = null;
let pvShared: PvMaterials | null = null;
/** Dark blue cells with thin silver lines (one texture for all modules). */
function pvCellTexture() {
    if (pvTexture) return pvTexture;
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 192;
    const g = c.getContext('2d')!;
    g.fillStyle = '#c9ced6';
    g.fillRect(0, 0, c.width, c.height);
    const cols = 6;
    const rows = 10;
    const cw = c.width / cols;
    const ch = c.height / rows;
    for (let i = 0; i < cols; i++)
        for (let j = 0; j < rows; j++) {
            const grad = g.createLinearGradient(i * cw, j * ch, (i + 1) * cw, (j + 1) * ch);
            grad.addColorStop(0, '#1d2b4f');
            grad.addColorStop(1, '#142040');
            g.fillStyle = grad;
            g.fillRect(i * cw + 1, j * ch + 1, cw - 2, ch - 2);
        }
    // busbars
    g.strokeStyle = 'rgba(190,200,215,0.35)';
    g.lineWidth = 1;
    for (let i = 0; i < cols; i++)
        for (const f of [0.33, 0.66]) {
            g.beginPath();
            g.moveTo(i * cw + cw * f, 0);
            g.lineTo(i * cw + cw * f, c.height);
            g.stroke();
        }
    pvTexture = new THREE.CanvasTexture(c);
    pvTexture.colorSpace = THREE.SRGBColorSpace;
    pvTexture.anisotropy = 4;
    return pvTexture;
}

/** A new set of PV materials (the cell texture is shared); a roof that fades uses its own set. */
export function createPvMats(): PvMaterials {
    return {
        cells: new THREE.MeshStandardMaterial({ map: pvCellTexture(), roughness: 0.25, metalness: 0.35, envMapIntensity: 1 }),
        frame: new THREE.MeshStandardMaterial({ color: '#b9bec6', roughness: 0.4, metalness: 0.7 }),
        rack: new THREE.MeshStandardMaterial({ color: '#8a8f96', roughness: 0.6, metalness: 0.5 }),
    };
}

function pvMats() {
    return (pvShared ??= createPvMats());
}

/** Flat roofs get the modules on a rack tilted towards the "downhill" side. */
const FLAT_TILT = (15 * Math.PI) / 180;

/** A PV array: a grid of modules on the slope. */
function PvArray({ frame, feature: f, mats: own }: { frame: RoofFrame; feature: RoofFeature; mats?: PvMaterials }) {
    const layout = pvLayout(f);
    const { position, quaternion, flat } = useMemo(() => {
        const { rp, q } = slopeBasis(frame, f.x, f.y);
        return { position: new THREE.Vector3(f.x, rp.top + 0.06, f.y), quaternion: q, flat: rp.tan < 0.05 };
    }, [frame, f.x, f.y]);
    const mats = own ?? pvMats();
    const { cols, rows, mw, ml } = layout;
    const g = PV_MODULE.gap;
    const W = cols * (mw + g) - g;
    const L = rows * (ml + g) - g;
    const tilt = flat ? FLAT_TILT : 0;
    const modules: [number, number][] = [];
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) modules.push([-W / 2 + mw / 2 + i * (mw + g), -L / 2 + ml / 2 + j * (ml + g)]);
    return (
        <group position={position} quaternion={quaternion}>
            <group position={[0, flat ? (L / 2) * Math.sin(tilt) + 0.15 : 0, 0]} rotation={[-tilt, 0, 0]}>
                {modules.map(([x, z], i) => (
                    <group key={i} position={[x, 0, z]}>
                        <mesh material={mats.frame} castShadow receiveShadow>
                            <boxGeometry args={[mw, 0.035, ml]} />
                        </mesh>
                        <mesh position={[0, 0.019, 0]} rotation={[-Math.PI / 2, 0, f.landscape ? Math.PI / 2 : 0]} material={mats.cells}>
                            <planeGeometry args={f.landscape ? [ml - 0.03, mw - 0.03] : [mw - 0.03, ml - 0.03]} />
                        </mesh>
                    </group>
                ))}
                {/* mounting rails under the modules */}
                {[-0.25, 0.25].flatMap(r =>
                    Array.from({ length: rows }, (_, j) => (
                        <mesh key={`${r}${j}`} position={[0, -0.04, -L / 2 + ml / 2 + j * (ml + g) + r * ml]} material={mats.rack}>
                            <boxGeometry args={[W, 0.04, 0.04]} />
                        </mesh>
                    )),
                )}
            </group>
        </group>
    );
}

/** Current power above a PV array: a sprite of constant screen size (outside the array's tilted frame). */
function PvLabel({ frame, feature: f, energy, fade }: { frame: RoofFrame; feature: RoofFeature; energy?: EnergyConfig; fade?: { current: number } }) {
    const own = num(useStateValue(f.stateId));
    // an array's own datapoint is in W; else the PV total of the energy settings (all PV systems)
    const total = useEnergy(f.stateId ? undefined : energy)?.pv;
    const power = f.stateId ? own : total;
    const y = useMemo(() => roofPointAt(frame, [f.x, f.y]).top + 1.1, [frame, f.x, f.y]);
    const shown = useLabelShown(PV_LABELS);
    const text = power === undefined || !shown ? null : `☀ ${formatPower(power)}`;
    const on = (power ?? 0) > 20;
    const label = useMemo(() => (text ? labelTexture(text, on ? '#d69600' : '#142040') : null), [text, on]);
    useEffect(() => () => label?.texture.dispose(), [label]);
    const sprite = useRef<THREE.Sprite>(null);
    const invalidate = useThree(s => s.invalidate);
    const hidden = useRef(false);
    useOcclusion(sprite, h => {
        hidden.current = h;
        if (sprite.current) sprite.current.visible = !h;
        invalidate();
    });
    // the label fades with its roof (it is drawn on top of everything, so it would otherwise stay until the roof is gone)
    useFrame(() => {
        const m = sprite.current?.material;
        if (m && fade) m.opacity = fade.current;
    });
    if (!label) return null;
    const h = 0.036;
    return (
        <sprite ref={sprite} visible={!hidden.current} position={[f.x, y, f.y]} scale={[h * label.aspect, h, 1]} renderOrder={20}>
            <spriteMaterial map={label.texture} sizeAttenuation={false} depthTest={false} transparent toneMapped={false} />
        </sprite>
    );
}

/** A rounded label with white text, as a texture. */
function labelTexture(text: string, bg: string): { texture: THREE.CanvasTexture; aspect: number } {
    const scale = 3;
    const c = document.createElement('canvas');
    const g = c.getContext('2d')!;
    const font = `600 ${13 * scale}px system-ui, sans-serif`;
    g.font = font;
    const w = Math.ceil(g.measureText(text).width + 18 * scale);
    const hh = 24 * scale;
    c.width = w;
    c.height = hh;
    g.font = font;
    g.fillStyle = bg;
    g.globalAlpha = 0.9;
    g.beginPath();
    roundRectPath(g, 0, 0, w, hh, hh / 2);
    g.fill();
    g.globalAlpha = 1;
    g.fillStyle = '#ffffff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, w / 2, hh / 2 + scale);
    const texture = new THREE.CanvasTexture(c);
    texture.colorSpace = THREE.SRGBColorSpace;
    return { texture, aspect: w / hh };
}

/** A rounded rectangle path (CanvasRenderingContext2D.roundRect is missing before Safari 16, e.g. on iPad Air 2). */
function roundRectPath(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
    const rr = Math.max(0, Math.min(r, w / 2, h / 2));
    g.moveTo(x + rr, y);
    g.arcTo(x + w, y, x + w, y + h, rr);
    g.arcTo(x + w, y + h, x, y + h, rr);
    g.arcTo(x, y + h, x, y, rr);
    g.arcTo(x, y, x + w, y, rr);
    g.closePath();
}

function Spread({ frame, feature, spread, by, children }: { frame: RoofFrame; feature: RoofFeature; spread?: { current: number }; by: number; children: ReactNode }) {
    const ref = useRef<THREE.Group>(null);
    const dir = useMemo(() => (frame.roof.type === 'flat' ? [0, 0] : roofPointAt(frame, [feature.x, feature.y]).downhill), [frame, feature.x, feature.y]);
    useFrame(() => {
        const s = (spread?.current ?? 0) * by;
        ref.current?.position.set(dir[0] * s, 0, dir[1] * s);
    });
    return <group ref={ref}>{children}</group>;
}

function useContact(f: RoofFeature) {
    const v = useStateValue(f.stateId);
    return f.stateId ? contactLevel(v, f.invert) : 0;
}

/** A roof window lying on the slope; open or tilted windows lift their sash. */
function RoofWindow({ frame, feature: f, mats }: { frame: RoofFrame; feature: RoofFeature; mats: FeatureMaterials }) {
    const level = useContact(f);
    const { position, quaternion } = useMemo(() => {
        const { rp, q } = slopeBasis(frame, f.x, f.y);
        return { position: new THREE.Vector3(f.x, rp.top + 0.02, f.y), quaternion: q };
    }, [frame, f.x, f.y]);
    const w = f.width;
    const l = f.length ?? 1.18;
    const p = 0.07;
    // the sash opens around its top edge: open lifts it more than tilted
    const angle = level >= 1 ? 0.45 : level > 0 ? 0.15 : 0;
    const glass = level >= 1 ? mats.glassOpen : level > 0 ? mats.glassTilted : mats.glass;
    return (
        <group position={position} quaternion={quaternion}>
            {[
                [0, -l / 2 + p / 2, w, p],
                [0, l / 2 - p / 2, w, p],
                [-w / 2 + p / 2, 0, p, l],
                [w / 2 - p / 2, 0, p, l],
            ].map(([x, z, sx, sz], i) => (
                <mesh key={i} position={[x, 0.03, z]} material={mats.frame} castShadow>
                    <boxGeometry args={[sx, 0.06, sz]} />
                </mesh>
            ))}
            <group position={[0, 0.04, l / 2 - p]} rotation={[angle, 0, 0]}>
                <mesh position={[0, 0, -(l - 2 * p) / 2]} material={glass}>
                    <boxGeometry args={[w - 2 * p, 0.02, l - 2 * p]} />
                </mesh>
            </group>
        </group>
    );
}

/** A dormer: front wall with window, side walls and its own small roof. */
function Dormer({ frame, feature: f, mats }: { frame: RoofFrame; feature: RoofFeature; mats: FeatureMaterials }) {
    const level = useContact(f);
    const built = useMemo(() => {
        const rp = roofPointAt(frame, [f.x, f.y]);
        const shape = dormerShape(rp, f);
        if (!shape) return null;
        const [dx, dy] = rp.downhill;
        // local frame: x along the eaves, y up, z up the slope (horizontal)
        const q = new THREE.Quaternion().setFromRotationMatrix(
            new THREE.Matrix4().makeBasis(new THREE.Vector3(-dy, 0, dx), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-dx, 0, -dy)),
        );
        const outline = new THREE.Shape(shape.front.map(([x, y]) => new THREE.Vector2(x, y)));
        const [x0, y0, x1, y1] = shape.window;
        const hole = new THREE.Path();
        hole.moveTo(x0, y0);
        hole.lineTo(x0, y1);
        hole.lineTo(x1, y1);
        hole.lineTo(x1, y0);
        hole.closePath();
        outline.holes.push(hole);
        const front = new THREE.ExtrudeGeometry(outline, { depth: 0.1, bevelEnabled: false });
        front.computeVertexNormals();
        const cheeks = buildRoofGeometry(shape.cheeks.map(points => ({ points })), 0.1);
        const roof = buildRoofGeometry(shape.roof.map(points => ({ points })), 0.12);
        return { q, front, cheeks, roof, window: shape.window };
    }, [frame, f]);
    useEffect(
        () => () => {
            built?.front.dispose();
            built?.cheeks.dispose();
            built?.roof.dispose();
        },
        [built],
    );
    if (!built) return null;
    const [x0, y0, x1, y1] = built.window;
    const glass = level >= 1 ? mats.glassOpen : level > 0 ? mats.glassTilted : mats.glass;
    return (
        <group position={[f.x, 0, f.y]} quaternion={built.q}>
            <mesh geometry={built.front} material={mats.wall} castShadow receiveShadow />
            <mesh geometry={built.cheeks} material={mats.wall} castShadow receiveShadow />
            <mesh geometry={built.roof} material={mats.roof} castShadow receiveShadow />
            <mesh position={[(x0 + x1) / 2, (y0 + y1) / 2, 0.05]} material={glass}>
                <boxGeometry args={[x1 - x0, y1 - y0, 0.02]} />
            </mesh>
            {[
                [(x0 + x1) / 2, y0 + 0.03, x1 - x0, 0.06],
                [(x0 + x1) / 2, y1 - 0.03, x1 - x0, 0.06],
                [x0 + 0.03, (y0 + y1) / 2, 0.06, y1 - y0],
                [x1 - 0.03, (y0 + y1) / 2, 0.06, y1 - y0],
            ].map(([x, y, sx, sy], i) => (
                <mesh key={i} position={[x, y, 0.05]} material={mats.frame}>
                    <boxGeometry args={[sx, sy, 0.08]} />
                </mesh>
            ))}
        </group>
    );
}
