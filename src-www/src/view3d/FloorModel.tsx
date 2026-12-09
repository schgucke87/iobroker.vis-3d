import { openHealth, problemTooltip, useRoomProblems } from '../ui/Health';
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { LabelModeContext, OCCLUDER, OccludedHtml, type LabelMode } from './LabelOcclusion';
import * as THREE from 'three';
import type { DetectedRoom, Floor, Opening, ProjectStyle, Vec2 } from '../model/types';
import { computeWallGeometry, clampOpening, pointOnWall, type WallFrame } from '../geometry/walls';
import { detectRooms, wallSideRooms } from '../geometry/rooms';
import { buildPrism, buildWallGeometry, yawFor } from '../geometry/mesh';
import { subtractConvex } from '../geometry/clip';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { applySnowOpacity, snowMaterial, surfaceMaterial } from './textures';
import { roofFrame, roofHeightAt, roomRoofAt, roomRoofs, wallTopProfile } from '../geometry/roof';
import { DEFAULT_STYLE } from '../model/style';
import { setStateValue, useStateValue } from '../iobroker/connect';
import { formatValue, normalizeValue } from '../iobroker/backend';
import { contactLevel, temperatureColor } from '../model/behaviors';
import { AIR_COLORS, co2Level, comfortHumidity, comfortTemp, humidityLevel, temperatureLevel, numberOf, particlesLevel, sensorActive } from '../model/roomSensors';
import { LOCK_LABELS, ROOM_LABELS, useLabelFilter, useLabelShown } from '../ui/Favorites';
import { blindMenu, blindValues, doorMenu, isLocked, openMenuAt } from '../ui/ObjectMenu';
import { OPEN_REACH, useSmoothed, useWalkNear } from './walkOpen';

export interface FloorModelProps {
    floor: Floor;
    elevation: number;
    /** Extra vertical offset (explosion view). Animated. */
    offset: number;
    /** 1 = visible, 0 = hidden. Animated. */
    opacity: number;
    showLabels: boolean;
    /** Height of the room labels above the floor (default: on the floor); raised while walking. */
    roomLabelHeight?: number;
    /** Index of a room whose label is not drawn (the one the walker stands in: shown at the top of the screen instead). */
    skipRoomLabel?: number | null;
    /** How labels of this storey (objects, doors, rooms) show; default: hidden by what stands in front. */
    labelMode?: LabelMode;
    style?: ProjectStyle;
    /** Colour room floors by temperature. */
    heatmap?: boolean;
    /** Openings in the floor slab (stairs from the storey below), convex plan polygons. */
    holes?: Vec2[][];
    /** Opacity of the lying snow on the areas of a garden floor (0 = none). */
    snow?: number;
    selectedWallId?: string;
    hoverRoom?: number | null;
    onFloorClick?: (e: ThreeEvent<MouseEvent>) => void;
    onRoomClick?: (room: DetectedRoom, e: ThreeEvent<MouseEvent>) => void;
    onRoomHover?: (index: number | null) => void;
    onWallClick?: (wallId: string, e: ThreeEvent<MouseEvent>) => void;
    /** Viewer: tapping a window with a shutter opens its menu (or toggles it). */
    interactive?: boolean;
    /** Placed objects etc., rendered in the storey's coordinate frame and faded with it. */
    children?: ReactNode;
}

const COLORS = {
    wall: '#efede8',
    wallSelected: '#5b8def',
    floor: '#d8c6a5',
    frame: '#fafafa',
    glass: '#9cc7e6',
    leaf: '#e8e1d4',
};

export function FloorModel(props: FloorModelProps) {
    const roomLabelsShown = useLabelShown(ROOM_LABELS);
    const { floor, elevation, offset, opacity } = props;
    const showLabels = props.showLabels && roomLabelsShown;
    const group = useRef<THREE.Group>(null);
    const objects = useRef<THREE.Group>(null);
    const current = useRef({ offset, opacity, applied: 1 });

    const style = props.style ?? DEFAULT_STYLE;
    const geometry = useMemo(() => computeWallGeometry(floor), [floor]);
    const rooms = useMemo(() => detectRooms(floor), [floor]);
    const sides = useMemo(() => wallSideRooms(geometry.frames, rooms), [geometry, rooms]);

    const roof = useMemo(() => roofFrame(floor), [floor]);
    /** Walls with the outside on one side: under a roof they rise up to it (gables). */
    const exterior = (id: string) => !!sides[id] && (!sides[id].left || !sides[id].right);
    /** Roofs on single rooms (garden shed, garage …). */
    const smallRoofs = useMemo(() => roomRoofs(floor), [floor]);
    /** The roof over a wall: the storey's, or the room roof the wall belongs to or stands under. */
    const roofOver = (fr: { wall: { id: string }; start: Vec2; end: Vec2 }) => {
        if (roof) return { frame: roof, rises: exterior(fr.wall.id) };
        const own = smallRoofs.find(r => r.walls.has(fr.wall.id));
        if (own) return { frame: own.frame, rises: true };
        const mid: Vec2 = [(fr.start[0] + fr.end[0]) / 2, (fr.start[1] + fr.end[1]) / 2];
        const under = roomRoofAt(smallRoofs, mid);
        return under ? { frame: under.frame, rises: false } : null;
    };
    const wallGeos = useMemo(
        () =>
            Object.values(geometry.frames).map(fr => {
                // under a roof: exterior walls follow it, interior walls are cut off by the slopes
                const over = roofOver(fr);
                const top = over ? wallTopProfile(over.frame, fr.start, fr.end, over.rises ? Infinity : fr.wall.height) : undefined;
                return { id: fr.wall.id, geo: buildWallGeometry(fr, -floor.slab, top) };
            }),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [geometry, floor.slab, roof, sides, smallRoofs],
    );
    const hubGeos = useMemo(
        () =>
            geometry.hubs.map(h => {
                let height = h.height;
                const node = floor.nodes[h.nodeId];
                if (roof) {
                    const under = roofHeightAt(roof, [node.x, node.y]);
                    const onFacade = Object.values(floor.walls).some(w => (w.a === h.nodeId || w.b === h.nodeId) && exterior(w.id));
                    height = onFacade ? under : Math.min(h.height, under);
                } else if (node) {
                    const own = smallRoofs.find(r => Object.values(floor.walls).some(w => (w.a === h.nodeId || w.b === h.nodeId) && r.walls.has(w.id)));
                    const over = own ?? roomRoofAt(smallRoofs, [node.x, node.y]);
                    if (over) {
                        const under = roofHeightAt(over.frame, [node.x, node.y]);
                        height = own ? under : Math.min(h.height, under);
                    }
                }
                return buildPrism(h.polygon, -floor.slab, height);
            }),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [geometry, floor.slab, roof, sides, smallRoofs],
    );
    const holesKey = JSON.stringify(props.holes ?? []);
    const roomGeos = useMemo(() => {
        const holes: Vec2[][] = JSON.parse(holesKey);
        return rooms.map(r => {
            if (!holes.length) return buildPrism(r.polygon, -floor.slab, 0);
            // cut the stair openings out of the floor: the room's polygon in pieces
            let pieces = [r.polygon];
            for (const h of holes) pieces = pieces.flatMap(pc => subtractConvex(pc, h));
            const geos = pieces.map(pc => buildPrism(pc, -floor.slab, 0).toNonIndexed());
            const merged = geos.length ? mergeGeometries(geos, false) : new THREE.BufferGeometry();
            // the pieces lie one after the other: keep their material groups (top, sides, ceiling)
            if (merged) {
                let at = 0;
                for (const g of geos) {
                    for (const gr of g.groups) merged.addGroup(at + gr.start, gr.count, gr.materialIndex);
                    at += g.getAttribute('position').count;
                }
            }
            geos.forEach(g => g.dispose());
            return merged ?? new THREE.BufferGeometry();
        });
    }, [rooms, floor.slab, holesKey]);
    useEffect(
        () => () => {
            wallGeos.forEach(w => w.geo.dispose());
            hubGeos.forEach(g => g.dispose());
            roomGeos.forEach(g => g.dispose());
        },
        [wallGeos, hubGeos, roomGeos],
    );

    // One material set per storey, so storeys can fade independently.
    const mats = useMemo(() => {
        const std = (color: string, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) =>
            new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0, ...extra });
        const m = {
            wall: std(COLORS.wall),
            wallSelected: std(COLORS.wallSelected),
            floor: std(COLORS.floor, { roughness: 0.8 }),
            frame: std(COLORS.frame, { roughness: 0.5 }),
            glass: new THREE.MeshStandardMaterial({ color: COLORS.glass, roughness: 0.05, transparent: true, opacity: 0.35 }),
            leaf: std(COLORS.leaf, { roughness: 0.6 }),
            glassOpen: new THREE.MeshStandardMaterial({ color: '#ff8a4c', roughness: 0.2, transparent: true, opacity: 0.6 }),
            glassTilted: new THREE.MeshStandardMaterial({ color: '#ffcf4a', roughness: 0.2, transparent: true, opacity: 0.6 }),
            frameOpen: std('#ff8a4c', { roughness: 0.5 }),
            shutter: std('#7b818c', { roughness: 0.7 }),
            /** Coloured/textured wall and floor materials, created on demand. */
            cache: new Map<string, THREE.MeshStandardMaterial>(),
        };
        return m;
    }, []);
    const cached = (key: string, make: () => THREE.MeshStandardMaterial) => {
        let mat = mats.cache.get(key);
        if (!mat) {
            mat = make();
            mats.cache.set(key, mat);
        }
        return mat;
    };
    const wallMat = (color: string) => cached(`wall|${color}`, () => new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0 }));
    const roomMat = (r: DetectedRoom, i: number, heatColor?: string) => {
        // hovering keeps the floor's surface and lights it up a little
        const hover = props.hoverRoom === i;
        const glow = hover ? { emissive: new THREE.Color('#5a4200'), emissiveIntensity: 0.35 } : {};
        if (heatColor) return cached(`heat|${heatColor}|${hover}`, () => new THREE.MeshStandardMaterial({ color: heatColor, roughness: 0.8, ...glow }));
        // garden areas default to paving, rooms to the project's floor
        const outdoor = floor.kind === 'outdoor';
        const pattern = r.meta?.floorMaterial ?? (outdoor ? 'paving' : style.floorMaterial);
        const color = r.meta?.floorColor ?? (outdoor ? '#a39e94' : style.floorColor);
        return cached(`floor|${pattern}|${color}|${hover}`, () => surfaceMaterial(pattern, color, 1, { roughness: 0.8, ...glow }));
    };
    /** The underside of the slab: the ceiling of the storey below (garden areas: the floor's own colour). */
    const ceilingMat = cached(`ceiling|${style.ceilingColor}`, () => new THREE.MeshStandardMaterial({ color: style.ceilingColor, roughness: 0.95, metalness: 0 }));
    /** [right face, left face, edges] of a wall: its own colours, else the interior/exterior colour. */
    const wallMats = (id: string): THREE.Material[] => {
        if (id === props.selectedWallId) return [mats.wallSelected, mats.wallSelected, mats.wallSelected];
        const w = floor.walls[id];
        const side = sides[id];
        const auto = (room: DetectedRoom | null | undefined) => (room ? style.wallInterior : style.wallExterior);
        return [wallMat(w?.colorRight ?? auto(side?.right)), wallMat(w?.colorLeft ?? auto(side?.left)), wallMat(style.wallInterior)];
    };
    useEffect(
        () => () => {
            Object.values(mats).forEach(m => (m instanceof THREE.Material ? m.dispose() : undefined));
            mats.cache.forEach(m => {
                m.map?.dispose();
                m.dispose();
            });
        },
        [mats],
    );

    useFrame((state, dt) => {
        const g = group.current;
        if (!g) return;
        const c = current.current;
        const k = 1 - Math.exp(-dt * 6);
        c.offset += (offset - c.offset) * k;
        // fading out slowly, so a storey visibly flies away; coming back it is there at once
        const kFade = 1 - Math.exp(-dt * (opacity < c.opacity ? 2.2 : 9));
        c.opacity += (opacity - c.opacity) * kFade;
        if (c.offset !== offset || c.opacity !== opacity) state.invalidate();
        if (Math.abs(offset - c.offset) < 1e-3) c.offset = offset;
        if (Math.abs(opacity - c.opacity) < 1e-3) c.opacity = opacity;
        g.position.y = elevation + c.offset;
        g.visible = c.opacity > 0.01;
        const all: THREE.Material[] = [
            mats.wall, mats.wallSelected, mats.floor, mats.frame, mats.leaf, mats.frameOpen, mats.shutter, ...mats.cache.values(),
        ];
        for (const m of all) {
            const transparent = c.opacity < 0.999;
            if (m.transparent !== transparent) {
                m.transparent = transparent;
                m.needsUpdate = true;
            }
            m.opacity = c.opacity;
            m.depthWrite = c.opacity > 0.5;
        }
        mats.glass.opacity = 0.35 * c.opacity;
        mats.glassOpen.opacity = 0.6 * c.opacity;
        mats.glassTilted.opacity = 0.6 * c.opacity;

        // fade the placed objects' own materials (only while the opacity changes)
        if (objects.current && (c.applied !== c.opacity || c.opacity < 0.999)) {
            c.applied = c.opacity;
            objects.current.traverse(o => {
                const mesh = o as THREE.Mesh;
                if (!mesh.isMesh) return;
                for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
                    if (m.userData.baseOpacity === undefined) {
                        m.userData.baseOpacity = m.opacity;
                        m.userData.baseTransparent = m.transparent;
                    }
                    const transparent = m.userData.baseTransparent || c.opacity < 0.999;
                    if (m.transparent !== transparent) {
                        m.transparent = transparent;
                        m.needsUpdate = true;
                    }
                    m.opacity = m.userData.baseOpacity * c.opacity;
                }
            });
        }
    });

    return (
        <LabelModeContext.Provider value={props.labelMode ?? 'occluded'}>
        <group ref={group} position={[0, elevation + offset, 0]} onClick={props.onFloorClick} userData={{ v3floor: floor.id }}>
            {wallGeos.map(w => (
                <mesh
                    key={w.id}
                    geometry={w.geo}
                    material={wallMats(w.id)}
                    castShadow
                    receiveShadow
                    userData={OCCLUDER}
                    onClick={props.onWallClick ? e => props.onWallClick!(w.id, e) : undefined}
                />
            ))}
            {hubGeos.map((g, i) => (
                <mesh key={i} geometry={g} material={wallMat(style.wallInterior)} castShadow receiveShadow userData={OCCLUDER} />
            ))}
            {rooms.map((r, i) => (
                <RoomFloor
                    key={i}
                    room={r}
                    geometry={roomGeos[i]}
                    material={heat => {
                        const top = roomMat(r, i, heat);
                        return floor.kind === 'outdoor' ? top : [top, top, ceilingMat];
                    }}
                    heatmap={!!props.heatmap}
                    onClick={props.onRoomClick ? e => props.onRoomClick!(r, e) : undefined}
                    onPointerOver={props.onRoomHover ? e => (e.stopPropagation(), props.onRoomHover!(i)) : undefined}
                    onPointerOut={props.onRoomHover ? () => props.onRoomHover!(null) : undefined}
                />
            ))}
            {rooms.map((r, i) =>
                r.meta?.motionId || r.meta?.smokeId ? (
                    <RoomAlert key={`alert${i}`} geometry={roomGeos[i]} motionId={r.meta.motionId} smokeId={r.meta.smokeId} fade={() => current.current.opacity} />
                ) : null,
            )}
            {floor.kind === 'outdoor' && (props.snow ?? 0) > 0 && <AreaSnow geometries={roomGeos} amount={props.snow!} opacity={opacity} />}
            {Object.values(geometry.frames).flatMap(fr =>
                fr.wall.openings.map(o => <OpeningModel key={o.id} frame={fr} opening={o} mats={mats} interactive={props.interactive} />),
            )}
            <group ref={objects}>{props.children}</group>
            {showLabels &&
                rooms.map((r, i) =>
                    r.meta && i !== props.skipRoomLabel ? (
                        <OccludedHtml key={i} position={[r.centroid[0], props.roomLabelHeight ?? 0.05, r.centroid[1]]} zIndexRange={[10, 0]}>
                            <RoomLabel room={r} interactive={props.interactive} />
                        </OccludedHtml>
                    ) : null,
                )}
        </group>
        </LabelModeContext.Provider>
    );
}

function RoomFloor(props: {
    room: DetectedRoom;
    geometry: THREE.BufferGeometry;
    material: (heatColor?: string) => THREE.Material | THREE.Material[];
    heatmap: boolean;
    onClick?: (e: ThreeEvent<MouseEvent>) => void;
    onPointerOver?: (e: ThreeEvent<PointerEvent>) => void;
    onPointerOut?: () => void;
}) {
    const temp = useStateValue(props.room.meta?.temperatureId);
    const heat = props.heatmap && typeof temp === 'number' ? temperatureColor(temp) : undefined;
    return (
        <mesh
            geometry={props.geometry}
            material={props.material(heat)}
            receiveShadow
            userData={OCCLUDER}
            onClick={props.onClick}
            onPointerOver={props.onPointerOver}
            onPointerOut={props.onPointerOut}
        />
    );
}

/**
 * Motion and smoke on the room's floor: a soft blue light while someone is
 * moving, a flashing red one while the smoke detector raises the alarm.
 */
function RoomAlert(props: { geometry: THREE.BufferGeometry; motionId?: string; smokeId?: string; fade: () => number }) {
    const motion = useStateValue(props.motionId);
    const smoke = useStateValue(props.smokeId);
    const alarm = !!props.smokeId && sensorActive(smoke);
    const moving = !!props.motionId && sensorActive(motion);
    const mat = useMemo(
        () => new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
        [],
    );
    useEffect(() => () => mat.dispose(), [mat]);
    useFrame(({ clock, invalidate }) => {
        if (!alarm && !moving) return;
        mat.color.set(alarm ? '#e5302a' : '#3d8bfd');
        const base = alarm ? 0.3 + 0.25 * Math.sin(clock.elapsedTime * 7) : 0.3;
        mat.opacity = base * props.fade();
        if (alarm) invalidate();
    });
    if (!alarm && !moving) return null;
    return <mesh geometry={props.geometry} material={mat} position={[0, 0.01, 0]} renderOrder={2} userData={{ noWalk: true }} />;
}

export function RoomLabel({ room, interactive }: { room: DetectedRoom; interactive?: boolean }) {
    const m = room.meta!;
    const temp = numberOf(useStateValue(m.temperatureId));
    const hum = numberOf(useStateValue(m.humidityId));
    const column = useLabelFilter(s => s.roomLayout) === 'column';
    const motion = useStateValue(m.motionId);
    const smoke = useStateValue(m.smokeId);
    const co2 = numberOf(useStateValue(m.co2Id));
    const pm = numberOf(useStateValue(m.particlesId));
    const alarm = !!m.smokeId && sensorActive(smoke);
    const moving = !!m.motionId && sensorActive(motion);
    const menu = interactive && m.menu?.items.length ? m.menu : undefined;
    const problems = useRoomProblems(m.name, [m.temperatureId, m.humidityId, m.motionId, m.smokeId, m.particlesId, m.co2Id]);
    const parts: ReactNode[] = [];
    const tRange = comfortTemp(m);
    const hRange = comfortHumidity(m);
    if (temp !== undefined)
        parts.push(
            <span key="temp" title={`Temperatur (Wohlfühlbereich ${tRange[0]}–${tRange[1]} °C)`}>
                <i className="air-dot" style={{ background: AIR_COLORS[temperatureLevel(temp, tRange)] }} />
                {formatValue(temp, 1, '°C')}
            </span>,
        );
    if (hum !== undefined)
        parts.push(
            <span key="hum" title={`Luftfeuchte (Wohlfühlbereich ${hRange[0]}–${hRange[1]} %)`}>
                <i className="air-dot" style={{ background: AIR_COLORS[humidityLevel(hum, hRange)] }} />
                {formatValue(hum, 0, '%')}
            </span>,
        );
    if (co2 !== undefined)
        parts.push(
            <span key="co2" title="CO₂">
                <i className="air-dot" style={{ background: AIR_COLORS[co2Level(co2)] }} />
                CO₂ {formatValue(co2, 0, 'ppm')}
            </span>,
        );
    if (pm !== undefined)
        parts.push(
            <span key="pm" title="Feinstaub PM2.5">
                <i className="air-dot" style={{ background: AIR_COLORS[particlesLevel(pm)] }} />
                PM {formatValue(pm, 0, 'µg/m³')}
            </span>,
        );
    return (
        <div
            className={`room-label-3d${column ? ' column' : ''}${alarm ? ' alarm' : ''}${moving ? ' motion' : ''}${menu ? ' has-menu' : ''}`}
            title={menu ? 'Menü öffnen' : undefined}
            onClick={
                menu
                    ? e => {
                          e.stopPropagation();
                          openMenuAt({ ...menu, title: menu.title || m.name }, e.clientX, e.clientY, { kind: 'room', roomId: m.id });
                      }
                    : undefined
            }
        >
            <span className="room-name">
                {alarm && <span className="room-alarm">🔥 Rauchalarm{column ? '' : ' · '}</span>}
                {alarm && column && <br />}
                {moving && (
                    <span className="room-motion" title="Bewegung erkannt">
                        🚶{' '}
                    </span>
                )}
                {problems.length > 0 && (
                    <span
                        className="room-health"
                        title={problemTooltip(problems)}
                        onClick={
                            interactive
                                ? e => {
                                      e.stopPropagation();
                                      openHealth();
                                  }
                                : undefined
                        }
                    >
                        ⚠{problems.length > 1 ? problems.length : ''}{' '}
                    </span>
                )}
                {m.name}
                {menu && column && <span className="room-menu-mark"> {menu.icon || '☰'}</span>}
            </span>
            {parts.map((p, i) => (
                <span key={i} className="room-values">
                    {!column && ' · '}
                    {p}
                </span>
            ))}
            {menu && !column && <span className="room-menu-mark"> {menu.icon || '☰'}</span>}
        </div>
    );
}

interface OpeningMats {
    frame: THREE.Material;
    frameOpen: THREE.Material;
    glass: THREE.Material;
    glassOpen: THREE.Material;
    glassTilted: THREE.Material;
    leaf: THREE.Material;
    shutter: THREE.Material;
}

/** Gap under a door leaf (m). */
const LEAF_GAP = 0.008;

function OpeningModel({ frame, opening, mats, interactive }: { frame: WallFrame; opening: Opening; mats: OpeningMats; interactive?: boolean }) {
    const o = clampOpening(opening, frame);
    const [x, z] = pointOnWall(frame, o.offset);
    const yaw = yawFor(frame.dir);
    const p = 0.06; // frame profile
    const depth = Math.min(0.08, frame.wall.thickness);
    const w = o.width;
    const h = o.height;
    const bars: [number, number, number, number][] = [
        // [cx, cy, sx, sy] in opening-local coordinates (origin at bottom centre)
        [-w / 2 + p / 2, h / 2, p, h],
        [w / 2 - p / 2, h / 2, p, h],
        [0, h - p / 2, w, p],
    ];
    if (o.type === 'window') bars.push([0, p / 2, w, p]);
    const state = useStateValue(opening.stateId);
    const level = opening.stateId ? contactLevel(state, opening.invert) : 0;
    const frameMat = level > 0 ? mats.frameOpen : mats.frame;
    // Rundgang: doors open when the walker comes near, windows when standing right in front of them
    const groupRef = useRef<THREE.Group>(null);
    const walkNear = useWalkNear(groupRef, OPEN_REACH[o.type === 'door' ? 'door' : 'window'], o.sill);
    const doorSwing = useSmoothed(o.type === 'door' ? Math.max(level, walkNear ? 1 : 0) : 0);
    const windowSwing = useSmoothed(o.type === 'window' && walkNear && level < 1 ? 1 : 0);
    const sw = w - 2 * p; // sash / leaf width
    const blindVal = useStateValue(opening.blindId);
    const blindOpen = opening.blindId
        ? (() => {
              const v = normalizeValue(blindVal, 0, opening.blindMax || 100);
              return opening.blindInvert ? 1 - v : v;
          })()
        : 1;
    const lockVal = useStateValue(opening.lockId);
    const locked = opening.lockId ? isLocked(opening, lockVal) : undefined;
    const lockShown = useLabelShown(LOCK_LABELS);
    // the shutter comes down from the lintel on the wall's right side
    const shutterH = (h - p) * (1 - blindOpen);
    const shutterZ = -Math.min(frame.wall.thickness / 2 - 0.01, 0.08);
    return (
        <group ref={groupRef} position={[x, o.sill, z]} rotation={[0, yaw, 0]}>
            {bars.map(([cx, cy, sx, sy], i) => (
                <mesh key={i} position={[cx, cy, 0]} material={frameMat} castShadow>
                    <boxGeometry args={[sx, sy, depth]} />
                </mesh>
            ))}
            {o.type === 'window' && <WindowSashes w={w} h={h} p={p} level={level} swing={windowSwing} opening={o} mats={mats} />}
            {o.type === 'window' && shutterH > 0.005 && (
                <mesh position={[0, h - p - shutterH / 2, shutterZ]} material={mats.shutter} castShadow>
                    <boxGeometry args={[w, shutterH, 0.025]} />
                </mesh>
            )}
            {interactive && o.type === 'door' && (opening.lockId || opening.openerId || !!opening.menu?.items.length) && (
                <mesh
                    position={[0, h / 2, 0]}
                    onClick={e => {
                        e.stopPropagation();
                        openMenuAt(doorMenu(opening), e.nativeEvent.clientX, e.nativeEvent.clientY, { kind: 'door', openingId: opening.id });
                    }}
                    onPointerOver={() => (document.body.style.cursor = 'pointer')}
                    onPointerOut={() => (document.body.style.cursor = '')}
                >
                    <boxGeometry args={[w + 0.1, h + 0.1, frame.wall.thickness + 0.12]} />
                    <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
                </mesh>
            )}
            {o.type === 'door' && lockShown && ((opening.lockId && locked !== undefined) || !!opening.menu?.items.length) && (
                <OccludedHtml position={[0, h + 0.18, 0]} zIndexRange={[15, 0]}>
                    <div
                        className={`lock-badge ${locked === undefined ? 'menu' : locked ? 'locked' : 'unlocked'}${opening.menu?.items.length ? ' with-menu' : ''}`}
                        title={`${locked === undefined ? '' : locked ? 'abgeschlossen' : 'aufgeschlossen'}${interactive ? ' – Menü öffnen' : ''}`}
                        onClick={
                            interactive
                                ? e => {
                                      e.stopPropagation();
                                      openMenuAt(doorMenu(opening), e.clientX, e.clientY, { kind: 'door', openingId: opening.id });
                                  }
                                : undefined
                        }
                    >
                        {locked === undefined ? opening.menu?.icon || '☰' : locked ? '🔒' : '🔓'}
                        {locked !== undefined && !!opening.menu?.items.length && <span className="lock-badge-menu">{opening.menu.icon || '☰'}</span>}
                    </div>
                </OccludedHtml>
            )}
            {interactive && o.type === 'window' && opening.blindId && (
                // the whole window (and its shutter) answers a tap
                <mesh
                    position={[0, h / 2, 0]}
                    onClick={e => {
                        e.stopPropagation();
                        if (opening.blindTap === 'toggle') {
                            const v = blindValues(opening);
                            setStateValue(opening.blindId!, blindOpen > 0.5 ? v.closed : v.open);
                        } else openMenuAt(blindMenu(opening), e.nativeEvent.clientX, e.nativeEvent.clientY);
                    }}
                    onPointerOver={() => (document.body.style.cursor = 'pointer')}
                    onPointerOut={() => (document.body.style.cursor = '')}
                >
                    <boxGeometry args={[w + 0.1, h + 0.1, frame.wall.thickness + 0.12]} />
                    <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
                </mesh>
            )}
            {o.type === 'door' &&
                leavesOf(o, sw).map((lf, i) => (
                    // a door leaf turns around its hinge towards the swing side
                    <group key={i} position={[lf.hinge, 0, 0]} rotation={[0, lf.turn * THREE.MathUtils.degToRad(80 * doorSwing), 0]}>
                        {/* a little air under the leaf, like a real door (and it does not touch the floor) */}
                        <mesh position={[(lf.dir * lf.width) / 2, LEAF_GAP + (h - p - LEAF_GAP) / 2, 0]} material={mats.leaf} castShadow userData={{ noWalk: true }}>
                            <boxGeometry args={[lf.width, h - p - LEAF_GAP, 0.04]} />
                        </mesh>
                    </group>
                ))}
        </group>
    );
}

/**
 * The leaves (door) or sashes (window) of an opening: hinge position along the opening, the direction the
 * leaf extends from it, and the turn direction so it swings to the chosen side (left side of the wall = +z).
 */
function leavesOf(o: Opening, sw: number): { hinge: number; dir: 1 | -1; width: number; turn: number }[] {
    const side = o.swingRight ? -1 : 1;
    const leaf = (dir: 1 | -1, width: number) => ({ hinge: (-dir * sw) / 2, dir, width, turn: -dir * side });
    if (o.leaves === 2) return [leaf(1, sw / 2), leaf(-1, sw / 2)];
    return [leaf(o.hingeEnd ? -1 : 1, sw)];
}

/** Glass sashes of a window; open sashes turn on their hinges, a tilted one leans in at the top. */
function WindowSashes({ w, h, p, level, swing, opening, mats }: { w: number; h: number; p: number; level: number; swing: number; opening: Opening; mats: OpeningMats }) {
    const sw = w - 2 * p;
    const gh = h - 2 * p;
    const leaves = leavesOf(opening, sw);
    const double = leaves.length === 2;
    return (
        <>
            {/* centre post of a double window */}
            {double && (
                <mesh position={[0, h / 2, 0]} material={mats.frame} castShadow>
                    <boxGeometry args={[p * 0.8, h, Math.min(0.08, 0.07)]} />
                </mesh>
            )}
            {leaves.map((lf, i) => {
                const width = double ? lf.width - p * 0.4 : lf.width;
                const center = lf.hinge + (lf.dir * lf.width) / 2;
                if (level >= 1) {
                    return (
                        <group key={i} position={[lf.hinge, 0, 0]} rotation={[0, lf.turn * THREE.MathUtils.degToRad(70), 0]}>
                            <mesh position={[(lf.dir * lf.width) / 2, h / 2, 0]} material={mats.glassOpen}>
                                <boxGeometry args={[width, gh, 0.02]} />
                            </mesh>
                        </group>
                    );
                }
                // opened by the walker (Rundgang): swings open, in its normal glass (not the "open" alert colour)
                if (swing > 0.001) {
                    return (
                        <group key={i} position={[lf.hinge, 0, 0]} rotation={[0, lf.turn * THREE.MathUtils.degToRad(70 * swing), 0]}>
                            <mesh position={[(lf.dir * lf.width) / 2, h / 2, 0]} material={mats.glass}>
                                <boxGeometry args={[width, gh, 0.02]} />
                            </mesh>
                        </group>
                    );
                }
                // tilted: a single window tilts; of a double window only the second sash
                if (level > 0 && (!double || i === 1)) {
                    const side = opening.swingRight ? -1 : 1;
                    return (
                        <group key={i} position={[center, p, 0]} rotation={[side * THREE.MathUtils.degToRad(12), 0, 0]}>
                            <mesh position={[0, gh / 2, 0]} material={mats.glassTilted}>
                                <boxGeometry args={[width, gh, 0.02]} />
                            </mesh>
                        </group>
                    );
                }
                return (
                    <mesh key={i} position={[center, h / 2, 0]} material={level > 0 ? mats.glassTilted : mats.glass}>
                        <boxGeometry args={[width, gh, 0.01]} />
                    </mesh>
                );
            })}
        </>
    );
}

/** Snow lying on the garden areas (terraces, paths …). */
function AreaSnow({ geometries, amount, opacity }: { geometries: THREE.BufferGeometry[]; amount: number; opacity: number }) {
    const material = useMemo(() => snowMaterial(1), []);
    useEffect(() => () => material.dispose(), [material]);
    applySnowOpacity(material, amount * opacity);
    return (
        <>
            {geometries.map((g, i) => (
                <mesh key={i} geometry={g} material={material} position={[0, 0.012, 0]} receiveShadow raycast={() => null} renderOrder={-1} />
            ))}
        </>
    );
}
