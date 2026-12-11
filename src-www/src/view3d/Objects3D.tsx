import { HIT_AREAS, usePrefs } from '../ui/prefs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { OccludedHtml } from './LabelOcclusion';
import { useShallow } from 'zustand/react/shallow';
import type { AssetMeta, Behavior, SceneObject } from '../model/types';
import { cloneInstance, loadAsset, onAssetsChanged } from '../assets/assetStore';
import { setStateValue, useConnection } from '../iobroker/connect';
import { isTruthy, normalizeValue, type StateValue } from '../iobroker/backend';
import { actionValue, behaviorStateIds, formatMeasurement, lightColor, lightLevel } from '../model/behaviors';
import { openHealth, problemTooltip, useProblemFor } from '../ui/Health';
import { openObjectMenu, useObjectMenu } from '../ui/ObjectMenu';
import { RobotPicker, robotHasMenu, useRobotState } from './RobotControl';
import { INDOOR_DECAY, OUTDOOR_DECAY } from './LightCulling';
import { LampLight } from './LightPool';
import { useLabelFilter } from '../ui/Favorites';
import { useEditor } from '../model/store';
import { RobotDriver, RobotMarker, RobotTrail, useRobotTarget, type RobotBehavior } from './RobotView';

/** Loads an asset prototype; re-loads when the asset store changes. */
export function useAssetPrototype(id: string | null | undefined): THREE.Object3D | null {
    const [proto, setProto] = useState<THREE.Object3D | null>(null);
    const [version, setVersion] = useState(0);
    useEffect(() => {
        const off = onAssetsChanged(() => setVersion(v => v + 1));
        return () => void off();
    }, []);
    useEffect(() => {
        let alive = true;
        setProto(null);
        if (id) void loadAsset(id).then(p => alive && setProto(p));
        return () => {
            alive = false;
        };
    }, [id, version]);
    return proto;
}

const SELECT_COLOR = '#3b74e8';

export interface ObjectInstanceProps {
    obj: Pick<SceneObject, 'x' | 'y' | 'elevation' | 'rotation' | 'scale' | 'behaviors' | 'materialColors' | 'materialTextures' | 'mirror'> & { id?: string };
    asset: AssetMeta;
    selected?: boolean;
    ghost?: boolean;
    /** Viewer mode: clicks run the object's action instead of selecting it. */
    interactive?: boolean;
    /** The object's lamps are outside the house (they must not shine into the rooms, see LightCulling). */
    lightOutside?: boolean;
    onClick?: (e: ThreeEvent<MouseEvent>) => void;
    /** Editor, free-move mode: grabbing the object starts dragging it. */
    onPointerDown?: (e: ThreeEvent<PointerEvent>) => void;
    groupRef?: (g: THREE.Group | null) => void;
}

export function ObjectInstance({ obj, asset, selected, ghost, interactive, lightOutside, onClick, onPointerDown, groupRef }: ObjectInstanceProps) {
    const proto = useAssetPrototype(asset.id);
    const colorKey = JSON.stringify(obj.materialColors ?? {});
    const textureKey = JSON.stringify(obj.materialTextures ?? {});
    const images = useEditor(s => s.project.textures);
    const instance = useMemo(() => {
        if (!proto) return null;
        const inst = cloneInstance(proto, JSON.parse(colorKey), JSON.parse(textureKey), images);
        if (ghost) {
            inst.traverse(o => {
                const m = o as THREE.Mesh;
                if (!m.isMesh) return;
                m.castShadow = false;
                m.raycast = () => {};
                (Array.isArray(m.material) ? m.material : [m.material]).forEach(mat => {
                    mat.transparent = true;
                    mat.opacity = 0.55;
                    mat.depthWrite = false;
                });
            });
        }
        return inst;
    }, [proto, ghost, colorKey, textureKey, images]);
    useEffect(
        () => () =>
            instance?.traverse(o => {
                const m = o as THREE.Mesh;
                if (!m.isMesh) return;
                (Array.isArray(m.material) ? m.material : [m.material]).forEach(x => {
                    const map = (x as THREE.MeshStandardMaterial).map;
                    if (map?.userData.instanceOwned) map.dispose();
                    x.dispose();
                });
            }),
        [instance],
    );

    const [w, h, d] = asset.size;
    const hitArea = usePrefs(st => st.hitArea);
    const outline = useMemo(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(w, h, d)), [w, h, d]);
    useEffect(() => () => outline.dispose(), [outline]);

    // ---------- behaviours ----------
    const behaviors = ghost ? [] : (obj.behaviors ?? []);
    const problem = useProblemFor(behaviors.flatMap(b => (b.type === 'menu' ? [] : behaviorStateIds(b))));
    const problemBadge = problem && (
        <div
            className="health-badge"
            title={problemTooltip([problem])}
            onClick={
                interactive
                    ? e => {
                          e.stopPropagation();
                          openHealth();
                      }
                    : undefined
            }
        >
            ⚠
        </div>
    );
    const values = useConnection(useShallow(s => behaviors.map(b => (b.stateId ? s.values[b.stateId]?.val : undefined))));
    // extra datapoints of lights: on/off and colour
    const lightExtras = useConnection(
        useShallow(s =>
            behaviors.flatMap(b => (b.type === 'light' ? [b.onId, ...(b.colorIds ?? [])] : [])).map(id => (id ? s.values[id]?.val : undefined)),
        ),
    );
    const emitters = useMemo(() => (instance ? findEmitters(instance) : []), [instance]);
    const lightPos = useMemo(() => {
        if (!instance || !emitters.length) return new THREE.Vector3(0, h * 0.6, 0);
        const box = new THREE.Box3();
        instance.updateMatrixWorld(true);
        emitters.forEach(m => box.expandByObject(m));
        return box.getCenter(new THREE.Vector3());
    }, [instance, emitters, h]);

    let visible = true;
    const rot: [number, number, number] = [0, 0, 0];
    const pos: [number, number, number] = [0, 0, 0];
    const lights: { color: string; intensity: number; range: number }[] = [];
    const labels: { id: string; name: string; text: string; color?: string; offset: number }[] = [];
    let menu: Extract<Behavior, { type: 'menu' }> | null = null;
    const hiddenLabels = useLabelFilter(s => s.hidden);
    let glow: { color: string; level: number } | null = null;
    let tint: string | null = null;
    let action: Extract<Behavior, { type: 'action' }> | null = null;
    let actionValueNow: StateValue | undefined;
    const axis = { x: 0, y: 1, z: 2 } as const;
    let extra = 0;
    for (let i = 0; i < behaviors.length; i++) {
        const b = behaviors[i];
        const v = values[i];
        switch (b.type) {
            case 'visibility':
                if (b.stateId && v !== undefined && isTruthy(v) === b.invert) visible = false;
                break;
            case 'transform': {
                const t = normalizeValue(v, b.min, b.max);
                const amount = b.from + (b.to - b.from) * t;
                if (b.mode === 'rotate') rot[axis[b.axis]] += THREE.MathUtils.degToRad(amount);
                else pos[axis[b.axis]] += amount;
                break;
            }
            case 'light': {
                const onVal = lightExtras[extra];
                const colorVals = lightExtras.slice(extra + 1, extra + 1 + (b.colorIds?.length ?? 0));
                extra += 1 + (b.colorIds?.length ?? 0);
                let level = lightLevel(v, b.max);
                // a separate on/off datapoint switches the light off whatever the level says
                if (b.onId && onVal !== undefined) level = isTruthy(onVal) ? (b.onId === b.stateId ? 1 : level || 1) : 0;
                const color = lightColor(b.colorMode, colorVals, b.colorMax) ?? b.color;
                lights.push({ color, intensity: b.intensity * level, range: b.range });
                if (level > 0) glow = { color, level };
                break;
            }
            case 'color':
                if (v !== undefined) tint = mixColor(b.colorMin, b.colorMax, normalizeValue(v, b.min, b.max));
                break;
            case 'label':
                if (b.stateId && !hiddenLabels.includes(b.category?.trim() ?? '')) labels.push({ id: b.id, name: b.prefix, text: formatMeasurement(v, b), color: b.color, offset: b.offset ?? 0.15 });
                break;
            case 'action':
                action = b;
                actionValueNow = v;
                break;
            case 'menu':
                if (b.items.length) menu = b;
                break;
        }
    }

    // robot vacuum: in the view the object drives to the reported position; the editor marks where it is
    const robot = behaviors.find((b): b is RobotBehavior => b.type === 'robot');
    const { target: robotAt } = useRobotTarget(robot);
    const driving = !!robot && !!interactive && !!robotAt;
    const { text: robotStatus, fault: robotFault } = useRobotState(robot);
    if (robotStatus && !ghost) labels.push({ id: 'robot-status', name: '', text: robotStatus, color: robotFault ? '#c0392b' : undefined, offset: 0.15 });
    const robotMenu = interactive && obj.id && robot && !menu && robotHasMenu(robot) ? robot : null;
    const ownGroup = useRef<THREE.Group | null>(null);
    const setGroup = useCallback(
        (g: THREE.Group | null) => {
            ownGroup.current = g;
            groupRef?.(g);
        },
        [groupRef],
    );

    useEffect(() => applyGlow(emitters, glow), [emitters, glow?.color, glow?.level]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => applyTint(instance, tint), [instance, tint]);

    // a menu wins over a plain click action
    const openMenu = interactive && obj.id ? menu : null;
    const runAction = interactive && (action || openMenu || robotMenu);
    const handleClick = (e: ThreeEvent<MouseEvent>) => {
        if (robotMenu) {
            e.stopPropagation();
            useObjectMenu.setState({ open: { objectId: obj.id!, behaviorId: robotMenu.id, x: e.nativeEvent.clientX, y: e.nativeEvent.clientY } });
            return;
        }
        if (openMenu) {
            e.stopPropagation();
            openObjectMenu(obj.id!, openMenu.id, e.nativeEvent.clientX, e.nativeEvent.clientY);
            return;
        }
        if (runAction && action) {
            e.stopPropagation();
            if (action.stateId) setStateValue(action.stateId, actionValue(action, actionValueNow));
            return;
        }
        onClick?.(e);
    };

    // hit box in the object's (scaled) frame: at least min3d metres, plus a margin
    const hit = HIT_AREAS[hitArea];
    const hitScale: [number, number, number] = [w, h, d].map((v, i) => {
        const sc = Math.abs(obj.scale[i]) || 1;
        return Math.max(v * sc + 2 * hit.pad3d, hit.min3d) / sc;
    }) as [number, number, number];

    return (
        <>
        {robot?.trail && <RobotTrail id={obj.id ?? robot.id} target={robotAt} />}
        {robot && !interactive && !ghost && robotAt && <RobotMarker target={robotAt} />}
        {robot && interactive && obj.id && <RobotPicker objectId={obj.id} b={robot} robotAt={robotAt} />}
        <group
            ref={setGroup}
            // a driving robot is moved by RobotDriver, not by the stored place
            position={driving ? undefined : [obj.x, obj.elevation, obj.y]}
            rotation={driving ? undefined : [0, obj.rotation, 0]}
            scale={obj.mirror ? [-obj.scale[0], obj.scale[1], obj.scale[2]] : obj.scale}
            visible={visible}
            onClick={runAction || onClick ? handleClick : undefined}
            onPointerDown={onPointerDown}
            onPointerOver={runAction ? () => (document.body.style.cursor = 'pointer') : undefined}
            onPointerOut={runAction ? () => (document.body.style.cursor = '') : undefined}
        >
            {lights.map((l, i) => (
                <LampLight key={i} position={lightPos} color={l.color} intensity={l.intensity} range={l.range} decay={lightOutside ? OUTDOOR_DECAY : INDOOR_DECAY} />
            ))}
            {problemBadge && labels.length === 0 && (
                <OccludedHtml position={[0, h + 0.05, 0]} zIndexRange={[21, 0]}>
                    {problemBadge}
                </OccludedHtml>
            )}
            {openMenu && labels.length === 0 && (
                <OccludedHtml position={[0, h / 2, 0]} zIndexRange={[19, 0]}>
                    <div className="menu-badge" title={openMenu.title}>
                        {openMenu.icon || '☰'}
                    </div>
                </OccludedHtml>
            )}
            {labels.length > 0 && (
                // labels at the same height stack; each one may float at its own height
                <>
                    {[...new Set(labels.map(l => l.offset))].map((off, gi) => (
                        <OccludedHtml key={off} position={[0, h + off, 0]} zIndexRange={[20, 0]}>
                            <div className="value-labels-3d">
                                {/* with labels, the menu hint goes into the first stack */}
                                {problemBadge && gi === 0 && problemBadge}
                                {openMenu && gi === 0 && <div className="value-label-3d menu-hint">{openMenu.icon || '☰'} {openMenu.title || 'Menü'}</div>}
                                {labels
                                    .filter(l => l.offset === off)
                                    .map(l => (
                                        <div key={l.id} className="value-label-3d" style={l.color ? { background: l.color } : undefined}>
                                            {l.name && <span className="vl-name">{l.name}</span>}
                                            {l.text}
                                        </div>
                                    ))}
                            </div>
                        </OccludedHtml>
                    ))}
                </>
            )}
            {instance ? (
                <group rotation={rot} position={pos}>
                    <primitive object={instance} />
                </group>
            ) : (
                // placeholder while loading (or if the asset is missing)
                <mesh position={[0, h / 2, 0]} raycast={ghost ? () => null : undefined}>
                    <boxGeometry args={[w, h, d]} />
                    <meshStandardMaterial color="#c8ccd2" transparent opacity={0.5} />
                </mesh>
            )}
            {!ghost && (onClick || runAction || onPointerDown) && hit.min3d > 0 && (
                // invisible, slightly larger box so small objects are easy to click
                <mesh position={[0, h / 2, 0]} scale={hitScale}>
                    <boxGeometry args={[1, 1, 1]} />
                    <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
                </mesh>
            )}
            {(selected || ghost) && (
                <lineSegments geometry={outline} position={[0, h / 2, 0]} raycast={() => null}>
                    <lineBasicMaterial color={SELECT_COLOR} depthTest={false} transparent opacity={0.9} />
                </lineSegments>
            )}
            {driving && <RobotDriver group={ownGroup} target={robotAt} start={{ x: obj.x, y: obj.y, yaw: obj.rotation, elevation: obj.elevation }} />}
        </group>
        </>
    );
}

// ---------- behaviour helpers ----------

const EMITTER_NAME = /light|lamp|leuchte|bulb|birne|shade|schirm|emit|glow/i;

/** Meshes that glow when a light is on: named parts if the model has them, otherwise the whole model. */
function findEmitters(root: THREE.Object3D): THREE.Mesh[] {
    const named: THREE.Mesh[] = [];
    const all: THREE.Mesh[] = [];
    root.traverse(o => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        all.push(m);
        if (EMITTER_NAME.test(m.name) || EMITTER_NAME.test(materials(m)[0]?.name ?? '')) named.push(m);
    });
    return named.length ? named : all;
}

const materials = (m: THREE.Mesh) => (Array.isArray(m.material) ? m.material : [m.material]) as THREE.MeshStandardMaterial[];

function applyGlow(meshes: THREE.Mesh[], glow: { color: string; level: number } | null) {
    for (const mesh of meshes) {
        for (const mat of materials(mesh)) {
            if (!('emissive' in mat)) continue;
            if (mat.userData.baseEmissive === undefined) {
                mat.userData.baseEmissive = mat.emissive.getHex();
                mat.userData.baseEmissiveIntensity = mat.emissiveIntensity;
            }
            if (glow) {
                mat.emissive.set(glow.color);
                mat.emissiveIntensity = 0.25 + 0.9 * glow.level;
            } else {
                mat.emissive.setHex(mat.userData.baseEmissive);
                mat.emissiveIntensity = mat.userData.baseEmissiveIntensity;
            }
        }
    }
}

function applyTint(root: THREE.Object3D | null, color: string | null) {
    root?.traverse(o => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        for (const mat of materials(m)) {
            if (!mat.color) continue;
            if (mat.userData.baseColor === undefined) mat.userData.baseColor = mat.color.getHex();
            if (color) mat.color.set(color);
            else mat.color.setHex(mat.userData.baseColor);
        }
    });
}

function mixColor(a: string, b: string, t: number): string {
    return '#' + new THREE.Color(a).lerp(new THREE.Color(b), t).getHexString();
}
