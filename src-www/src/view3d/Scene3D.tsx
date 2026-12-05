import { useGraphicsLost } from '../ui/CrashScreen';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber';
import { CameraControls, TransformControls } from '@react-three/drei';
import * as THREE from 'three';
import { findAsset, floorElevations, normalizeAngle, useEditor } from '../model/store';
import type { DetectedRoom, Floor, Project, Vec2 } from '../model/types';
import { FloorModel } from './FloorModel';
import { Roof3D } from './Roof3D';
import { LightCulling } from './LightCulling';
import { ShadowUpdater } from './ShadowUpdater';
import { FrameDriver } from './FrameDriver';
import { LightPool } from './LightPool';
import { LabelOcclusion } from './LabelOcclusion';
import { useQualitySettings } from '../ui/prefs';
import { detectRooms } from '../geometry/rooms';
import { pointInPolygon } from '../geometry/vec';
import { FreeDrag, type FreeDragHandle } from './FreeDrag';
import { TransformBox } from './TransformBox';
import { roofFrame, roofTop, roomRoofs } from '../geometry/roof';
import { Environment, GROUND_Y } from './Environment';
import { useSnowCover } from './useSnowCover';
import { stairOpenings } from '../model/stairOpenings';
import { snowOpacity } from './textures';
import { projectStyle } from '../model/style';
import { ObjectInstance } from './Objects3D';
import { computePlacement } from '../geometry/placement';
import { Walker } from './Walker';
import { FloorTag } from './FloorTag';

/** Smallest air gap between storeys in the explosion view (m). */
const EXPLODE_GAP = 5;
/** In the explosion view a roof also lifts off its storey by this much. */
const ROOF_GAP = 2.2;
/** Default tilts from straight above (degrees); the project can change them (style.view). */
export const DEFAULT_TILTS = { building: 62, floor: 18, room: 28, explode: 58 };
const POLAR_BUILDING = THREE.MathUtils.degToRad(DEFAULT_TILTS.building);
const POLAR_EXPLODE = THREE.MathUtils.degToRad(DEFAULT_TILTS.explode);
/** A storey is shown nearly from above (a little tilt keeps the walls readable). */
const POLAR_FLOOR = THREE.MathUtils.degToRad(DEFAULT_TILTS.floor);
const POLAR_ROOM = THREE.MathUtils.degToRad(DEFAULT_TILTS.room);
/** Tilt in degrees → polar angle, kept off the exact vertical (the controls cannot look straight down). */
const tilt = (deg: number | undefined, fallback: number) => (deg === undefined ? fallback : THREE.MathUtils.degToRad(Math.min(85, Math.max(1, deg))));

/** The camera controls of the 3D view, for "save the current camera" (null while there is no 3D view). */
export const viewCamera: { current: CameraControls | null } = { current: null };
/** Reads the camera as a start position (rounded to cm). */
export function currentCamera(): { position: [number, number, number]; target: [number, number, number] } | null {
    const c = viewCamera.current;
    if (!c) return null;
    const r = (v: THREE.Vector3) => v.toArray().map(n => Math.round(n * 100) / 100) as [number, number, number];
    return { position: r(c.getPosition(new THREE.Vector3())), target: r(c.getTarget(new THREE.Vector3())) };
}
/** Moves the 3D view's camera to a saved position. */
export function showCamera(cam: { position: [number, number, number]; target: [number, number, number] }, smooth = true) {
    void viewCamera.current?.setLookAt(...cam.position, ...cam.target, smooth);
}

/**
 * Air between the storeys in the explosion view: so much that, seen from the
 * explosion camera, a storey does not cover the one below it (a storey of
 * depth D appears D·cos θ high, the gap g·sin θ: g ≥ D·cot θ), so every room
 * of every storey can be seen.
 */
function explodeGap(project: Project, polar = POLAR_EXPLODE, spacing = 1): number {
    let w = 0;
    for (const f of project.floors) {
        const xs = Object.values(f.nodes).map(n => n.x);
        const zs = Object.values(f.nodes).map(n => n.y);
        if (xs.length) w = Math.max(w, Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
    }
    return spacing * Math.min(14, Math.max(EXPLODE_GAP, (w * 0.95) / Math.tan(polar)));
}

function floorBox(floor: Floor, y0: number, y1: number, pad = 0.5): THREE.Box3 | null {
    const nodes = Object.values(floor.nodes);
    if (!nodes.length) return null;
    const xs = nodes.map(n => n.x);
    const zs = nodes.map(n => n.y);
    return new THREE.Box3(
        new THREE.Vector3(Math.min(...xs) - pad, y0, Math.min(...zs) - pad),
        new THREE.Vector3(Math.max(...xs) + pad, y1, Math.max(...zs) + pad),
    );
}

/** Height of a storey including its roof (gables reach up to the ridge). */
function storeyHeight(f: Floor): number {
    const rf = f.roof ? roofFrame(f) : null;
    const rooms = roomRoofs(f).map(r => roofTop(r.frame));
    return Math.max(rf ? Math.max(f.height, roofTop(rf)) : f.height, ...rooms);
}

function buildingBox(project: Project, offsets: number[], elevations: number[], roofLift: number[]): THREE.Box3 {
    const box = new THREE.Box3();
    project.floors.forEach((f, i) => {
        const b = floorBox(f, elevations[i] + offsets[i] - f.slab, elevations[i] + offsets[i] + storeyHeight(f) + roofLift[i]);
        if (b) box.union(b);
    });
    if (box.isEmpty()) box.set(new THREE.Vector3(-5, 0, -5), new THREE.Vector3(5, 3, 5));
    return box;
}

/**
 * Smoothly moves the camera so the box fills the view as well as possible:
 * looking from the given polar angle and azimuth, at the distance where all
 * eight corners just fit (with a margin), centred on what is seen. (A
 * bounding sphere would waste much of the screen on flat storeys.)
 */
function flyTo(c: CameraControls, box: THREE.Box3, polar: number, azimuth: number, margin: number) {
    const cam = (c.camera as THREE.PerspectiveCamera).clone();
    cam.updateProjectionMatrix();
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map(
        i => new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z),
    );
    const limit = 1 / margin;
    const target = box.getCenter(new THREE.Vector3());
    const place = (t: THREE.Vector3, d: number) => {
        cam.position.copy(t).add(new THREE.Vector3().setFromSphericalCoords(d, polar, azimuth));
        cam.lookAt(t);
        cam.updateMatrixWorld(true);
    };
    const extent = (t: THREE.Vector3, d: number) => {
        place(t, d);
        let x0 = Infinity;
        let x1 = -Infinity;
        let y0 = Infinity;
        let y1 = -Infinity;
        for (const p of corners) {
            const v = p.clone().project(cam);
            if (v.z > 1) return null; // behind the camera
            x0 = Math.min(x0, v.x);
            x1 = Math.max(x1, v.x);
            y0 = Math.min(y0, v.y);
            y1 = Math.max(y1, v.y);
        }
        return { x0, x1, y0, y1 };
    };
    let d = 10;
    for (let pass = 0; pass < 3; pass++) {
        // the closest distance where everything fits
        let lo = 0.5;
        let hi = 400;
        for (let i = 0; i < 40; i++) {
            const mid = (lo + hi) / 2;
            const e = extent(target, mid);
            if (e && Math.max(-e.x0, e.x1, -e.y0, e.y1) <= limit) hi = mid;
            else lo = mid;
        }
        d = hi;
        // centre the picture: shift the target by the off-centre part of the projected box
        const e = extent(target, d)!;
        const cx = (e.x0 + e.x1) / 2;
        const cy = (e.y0 + e.y1) / 2;
        const halfH = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * d;
        const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
        const up = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
        target.addScaledVector(right, cx * halfH * cam.aspect).addScaledVector(up, cy * halfH);
    }
    place(target, d);
    void c.setLookAt(cam.position.x, cam.position.y, cam.position.z, target.x, target.y, target.z, true);
}

/**
 * Of the four straight views (0°, 90°, 180°, 270°), the one closest to the
 * current direction in which the box's long side lies along the screen's
 * long side.
 */
function alignedAzimuth(current: number, box: THREE.Box3, aspect: number): number {
    const size = box.getSize(new THREE.Vector3());
    // azimuth 0 / π: screen x = world x; ±π/2: screen x = world z
    const wantXAcross = size.x >= size.z === aspect >= 1;
    const options = wantXAcross ? [0, Math.PI] : [Math.PI / 2, -Math.PI / 2];
    const dist = (a: number) => Math.abs(Math.atan2(Math.sin(a - current), Math.cos(a - current)));
    const best = options.reduce((x, y) => (dist(y) < dist(x) ? y : x));
    // keep the number of turns of the current azimuth, so the camera turns the short way
    return current + Math.atan2(Math.sin(best - current), Math.cos(best - current));
}

export function Scene3D({ editable }: { editable: boolean }) {
    const project = useEditor(s => s.project);
    const focusFloorId = useEditor(s => s.focusFloorId);
    const explode = useEditor(s => s.explode);
    const selection = useEditor(s => s.selection);
    const setFocusFloor = useEditor(s => s.setFocusFloor);
    const setActiveFloor = useEditor(s => s.setActiveFloor);
    const select = useEditor(s => s.select);
    const tool = useEditor(s => s.tool);
    const placeAssetId = useEditor(s => s.placeAssetId);
    const placeRotation = useEditor(s => s.placeRotation);
    const gizmo = useEditor(s => s.gizmo);
    const settings = useEditor(s => s.settings);
    const heatmap = useEditor(s => s.heatmap);
    const walk = useEditor(s => s.walk);
    const style = useMemo(() => projectStyle(project), [project]);
    const snow = snowOpacity(useSnowCover(style).amount, style.snowDensity);
    const [selectedGroup, setSelectedGroup] = useState<THREE.Group | null>(null);
    const [placePoint, setPlacePoint] = useState<Vec2 | null>(null);

    const quality = useQualitySettings();
    const controls = useRef<CameraControls>(null);
    // the controls come and go (not while walking): flights wait until they exist (the canvas renders after this component)
    const [controlsReady, setControlsReady] = useState<CameraControls | null>(null);
    const controlsRef = useCallback((c: CameraControls | null) => {
        controls.current = c;
        viewCamera.current = c;
        setControlsReady(c);
    }, []);
    const [focusRoom, setFocusRoom] = useState<DetectedRoom | null>(null);
    const [hover, setHover] = useState<{ floor: string; room: number } | null>(null);

    const elevations = useMemo(() => floorElevations(project), [project]);
    const roofs = useMemo(() => project.floors.map(f => ({ main: roofFrame(f), rooms: roomRoofs(f) })), [project]);
    const openings = useMemo(() => stairOpenings(project, elevations), [project, elevations]);
    const focusIndex = project.floors.findIndex(f => f.id === focusFloorId);
    // explosion: storeys move apart in their stacking order; the garden stays on the ground
    const storeyRank = (() => {
        let r = 0;
        return project.floors.map(f => (f.kind === 'outdoor' ? 0 : r++));
    })();
    // a roof lifts off its storey too, and the storeys above make room for it
    const exploding = explode && focusIndex < 0;
    const explodeView = project.style?.view;
    const explodePolar = tilt(explodeView?.explodeTilt, POLAR_EXPLODE);
    const explodeSpacing = (explodeView?.explodeSpacing ?? 100) / 100;
    const gap = useMemo(() => explodeGap(project, explodePolar, explodeSpacing), [project, explodePolar, explodeSpacing]);
    // the roof floats as far above its storey as the storeys are apart
    const roofLift = project.floors.map(f => (exploding && f.roof && f.kind !== 'outdoor' ? Math.max(ROOF_GAP, gap) : 0));
    const offsets = (() => {
        let extra = 0;
        return project.floors.map((f, i) => {
            if (!exploding || f.kind === 'outdoor') return 0;
            const o = storeyRank[i] * gap + extra;
            extra += roofLift[i];
            return o;
        });
    })();
    const focusElevation = focusIndex >= 0 ? elevations[focusIndex] : Infinity;
    const focusKind = focusIndex >= 0 ? (project.floors[focusIndex].kind ?? 'normal') : null;

    // a room chosen at a storey label is shown once its storey is
    const pendingRoom = useRef<DetectedRoom | null>(null);
    useEffect(() => {
        setFocusRoom(pendingRoom.current);
        pendingRoom.current = null;
    }, [focusFloorId]);
    // storey labels (instead of the buttons): which one is folded open
    const floorTags = project.style?.view?.floorNav === 'labels' && focusIndex < 0 && !walk;
    const [openTag, setOpenTag] = useState<string | null>(null);
    const homeTick = useEditor(s => s.homeTick);

    // the house keeps rain and snow out (not in the explosion view, where it is taken apart)
    const shelter = useMemo(() => {
        if (explode) return undefined;
        const box = new THREE.Box3();
        project.floors.forEach((f, i) => {
            if (f.kind === 'outdoor') return;
            const b = floorBox(f, elevations[i], elevations[i] + storeyHeight(f), 0.3);
            if (b) box.union(b);
        });
        return box.isEmpty() ? undefined : { minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z, top: box.max.y };
    }, [project, elevations, explode]);

    // the storeys' footprint (without the garden), for the walk: inside it the terrain is not walked on
    const houseBox = useMemo(() => {
        const box = new THREE.Box3();
        project.floors.forEach((f, i) => {
            if (f.kind === 'outdoor') return;
            const b = floorBox(f, elevations[i], elevations[i] + storeyHeight(f), 0);
            if (b) box.union(b);
        });
        return box.isEmpty() ? null : box;
    }, [project, elevations]);

    // Camera flights. Only re-run when the navigation target changes, not on every edit.
    // (the floor ids change when another project is loaded, which also re-fits the camera)
    const view = project.style?.view;
    const navKey = `${focusFloorId ?? 'building'}|${homeTick}|${explode}|${walk}|${focusRoom ? focusRoom.centroid.join(',') : ''}|${project.floors.map(f => f.id).join()}|${view?.floorTilt}|${view?.roomTilt}|${view?.buildingTilt}|${view?.keepDirection}|${view?.explodeTilt}|${view?.explodeSpacing}`;
    // the view opens at the saved camera (once, and only while nothing else was chosen)
    const startCamera = useRef(!editable && view?.start === 'camera' && view.startCamera ? view.startCamera : null);
    const projectRef = useRef(project);
    projectRef.current = project;
    useEffect(() => {
        const c = controls.current;
        if (!c || walk) return;
        const p = projectRef.current;
        const idx = p.floors.findIndex(f => f.id === focusFloorId);
        const v = p.style?.view;
        const start = startCamera.current;
        startCamera.current = null;
        if (start && idx < 0 && !explode) {
            void c.setLookAt(...start.position, ...start.target, false);
            return;
        }
        let box: THREE.Box3 | null;
        let polar: number;
        if (idx < 0) {
            box = buildingBox(p, offsets, elevations, roofLift);
            polar = explode ? tilt(v?.explodeTilt, POLAR_EXPLODE) : tilt(v?.buildingTilt, POLAR_BUILDING);
        } else if (focusRoom) {
            const e = elevations[idx];
            const xs = focusRoom.polygon.map(q => q[0]);
            const zs = focusRoom.polygon.map(q => q[1]);
            box = new THREE.Box3(
                new THREE.Vector3(Math.min(...xs), e, Math.min(...zs)),
                new THREE.Vector3(Math.max(...xs), e + p.floors[idx].height, Math.max(...zs)),
            );
            polar = tilt(v?.roomTilt, POLAR_ROOM);
        } else {
            const f = p.floors[idx];
            box = floorBox(f, elevations[idx], elevations[idx] + storeyHeight(f));
            polar = tilt(v?.floorTilt, POLAR_FLOOR);
        }
        if (!box) return;
        const aspect = (c.camera as THREE.PerspectiveCamera).aspect || 1;
        // storeys and rooms: turned so they fill the screen best (unless the project keeps the direction)
        const azimuth = idx < 0 || v?.keepDirection ? c.azimuthAngle : alignedAzimuth(c.azimuthAngle, box, aspect);
        flyTo(c, box, polar, azimuth, idx < 0 ? 1.12 : 1.06);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [navKey, controlsReady]);

    const selectedWallId = selection?.kind === 'wall' ? selection.id : undefined;
    const selectedObjectId = selection?.kind === 'object' ? selection.id : undefined;
    const multi = useEditor(s => s.multi);
    const selectedIds = selectedObjectId ? [selectedObjectId, ...multi] : [];
    const freeDrag = useRef<FreeDragHandle>(null);
    const placing = editable && tool === 'place' && !!placeAssetId && focusIndex >= 0;
    const placeAsset = placeAssetId ? findAsset(project, placeAssetId) : undefined;
    const focusFloor = focusIndex >= 0 ? project.floors[focusIndex] : undefined;
    const placementAt = (point: Vec2) =>
        placing && placeAsset && focusFloor
            ? computePlacement({ floor: focusFloor, asset: placeAsset, point, rotation: placeRotation, scale: [1, 1, 1], grid: settings.grid, snap: settings.snap })
            : null;
    const placement = placePoint ? placementAt(placePoint) : null;
    /** Places the chosen library object at a floor point (tap, click, or where a finger was lifted). */
    const placeAt = (point: Vec2) => {
        const pl = placementAt(point);
        if (!pl || !placeAsset) return;
        const { againstWall: _w, ...pos } = pl;
        void _w;
        useEditor.getState().addObject({ assetId: placeAsset.id, name: placeAsset.name, scale: [1, 1, 1], ...pos });
    };
    const touchPlacing = useRef(false);

    /** Writes the gizmo result back to the store. */
    const commitTransform = () => {
        const g = selectedGroup;
        if (!g || !selectedObjectId) return;
        const grid = settings.snap ? settings.grid : 0;
        const r = (v: number) => (grid ? Math.round(v / grid) * grid : v);
        const st = useEditor.getState();
        const floor = st.project.floors.find(f => f.id === st.activeFloorId);
        const before = floor?.objects[selectedObjectId];
        if (!floor || !before) return;
        const next = { x: r(g.position.x), y: r(g.position.z), elevation: Math.max(0, r(g.position.y)), rotation: normalizeAngle(g.rotation.y) };
        // the other selected objects move, lift and turn by the same amount
        const dx = next.x - before.x;
        const dy = next.y - before.y;
        const dz = next.elevation - before.elevation;
        const dr = next.rotation - before.rotation;
        st.editFloor(f => {
            Object.assign(f.objects[selectedObjectId], next);
            for (const id of multi) {
                const o = f.objects[id];
                if (!o) continue;
                o.x += dx;
                o.y += dy;
                o.elevation = Math.max(0, o.elevation + dz);
                o.rotation = normalizeAngle(o.rotation + dr);
            }
        });
    };

    return (
        <Canvas
            // own stacking layer: the labels (HTML above the canvas) stay below the menus around the view
            style={{ isolation: 'isolate', zIndex: 0 }}
            shadows
            frameloop="demand" dpr={quality.dpr} camera={{ position: [18, 16, 22], fov: 40, near: 0.1, far: 500 }} onPointerMissed={() => (setHover(null), setOpenTag(null))}
            onCreated={({ gl }) => {
                // the browser can drop the 3D graphics (out of graphics memory): say so instead of a black picture.
                // Not when the view itself was closed (e.g. the editor switched to 2D): then the graphics are let go on purpose.
                const canvas = gl.domElement;
                canvas.addEventListener('webglcontextlost', () => {
                    setTimeout(() => {
                        if (canvas.isConnected) useGraphicsLost.setState({ lost: true });
                    }, 0);
                });
                gl.domElement.addEventListener('webglcontextrestored', () => useGraphicsLost.setState({ lost: false }));
            }}>
            {/* the ground hides the basement: fade it out while a basement is selected */}
            {!NO_LIGHT_CULL && <LightCulling project={project} />}
            <ShadowUpdater />
            <FrameDriver />
            <LightPool size={quality.lights} />
            <LabelOcclusion />
            <Environment style={style} groundOpacity={focusKind === 'basement' ? 0.12 : 1} shelter={shelter} snowCover={snow} />

            {project.floors.map((f, i) => {
                // everything above the selected floor is hidden (by height, so the garden and the
                // ground floor show together)
                const hidden = focusIndex >= 0 && elevations[i] > focusElevation + 0.01;
                const isFocus = i === focusIndex;
                // the roof opens when its storey is selected, and disappears with the storey
                const roofState = isFocus ? 'open' : hidden ? 'hidden' : 'closed';
                // storeys above the selected one fly up and away (the higher, the further) instead of just fading
                const fly = hidden ? FLY_AWAY + Math.max(0, elevations[i] - focusElevation) * 1.5 : 0;
                return (
                    <group key={f.id}>
                    {(() => {
                        const roofClick =
                            roofState === 'closed' && !walk
                                ? (e: ThreeEvent<MouseEvent>) => {
                                      e.stopPropagation();
                                      if (editable) setActiveFloor(f.id);
                                      else setFocusFloor(f.id);
                                  }
                                : undefined;
                        return (
                            <>
                                {f.roof && (
                                    <Roof3D
                                        roof={f.roof}
                                        frame={roofs[i].main}
                                        elevation={elevations[i]}
                                        offset={offsets[i] + roofLift[i] + fly}
                                        state={roofState}
                                        spread={roofLift[i] > 0}
                                        snow={snow}
                                        wallColor={style.wallExterior}
                                        onClick={roofClick}
                                    />
                                )}
                                {/* roofs of single rooms (garden shed, garage): they open and lift like the house's */}
                                {roofs[i].rooms.map(r => (
                                    <Roof3D
                                        key={r.roomId}
                                        roof={r.frame.roof}
                                        frame={r.frame}
                                        elevation={elevations[i]}
                                        offset={offsets[i] + (exploding ? ROOF_GAP : 0) + fly}
                                        state={roofState}
                                        spread={exploding}
                                        snow={snow}
                                        wallColor={style.wallExterior}
                                        onClick={roofClick}
                                    />
                                ))}
                            </>
                        );
                    })()}
                    <FloorModel
                        key={f.id}
                        floor={f}
                        elevation={elevations[i]}
                        offset={offsets[i] + fly}
                        opacity={hidden ? 0 : 1}
                        showLabels={isFocus}
                        labelMode={focusIndex < 0 ? 'occluded' : !isFocus ? 'hidden' : walk ? 'occluded' : 'always'}
                        interactive={!editable && !hidden}
                        style={style}
                        heatmap={heatmap}
                        snow={snow}
                        holes={openings[i]}
                        selectedWallId={isFocus || focusIndex < 0 ? selectedWallId : undefined}
                        hoverRoom={hover?.floor === f.id && !placing ? hover.room : null}
                        onFloorClick={
                            !walk && (focusIndex < 0 || (!isFocus && !hidden))
                                ? e => {
                                      e.stopPropagation();
                                      if (editable) setActiveFloor(f.id);
                                      else setFocusFloor(f.id);
                                  }
                                : undefined
                        }
                        onRoomClick={
                            isFocus && !placing
                                ? (room, e) => {
                                      e.stopPropagation();
                                      setFocusRoom(room);
                                      if (editable) select({ kind: 'room', anchor: room.meta?.anchor ?? room.centroid });
                                  }
                                : undefined
                        }
                        onRoomHover={isFocus && !placing ? room => setHover(room === null ? null : { floor: f.id, room }) : undefined}
                        onWallClick={
                            isFocus && editable && !placing
                                ? (id, e) => {
                                      e.stopPropagation();
                                      select({ kind: 'wall', id });
                                  }
                                : undefined
                        }
                    >
                        {Object.values(f.objects).map(o => {
                            const asset = findAsset(project, o.assetId);
                            if (!asset || o.hidden) return null;
                            const selected = isFocus && selectedIds.includes(o.id);
                            const primary = isFocus && o.id === selectedObjectId;
                            return (
                                <group key={o.id} position-y={groundDrop(f, o.x, o.y)}>
                                <ObjectInstance
                                    obj={o}
                                    asset={asset}
                                    selected={selected}
                                    interactive={!editable}
                                    lightOutside={isOutdoorSpot(f, o.x, o.y)}
                                    groupRef={primary ? setSelectedGroup : undefined}
                                    onClick={
                                        isFocus && editable && !placing
                                            ? e => {
                                                  e.stopPropagation();
                                                  if (e.shiftKey || e.ctrlKey || e.metaKey) useEditor.getState().toggleObjectSelection(o.id);
                                                  else if (gizmo !== 'free' || !selectedIds.includes(o.id)) select({ kind: 'object', id: o.id });
                                              }
                                            : undefined
                                    }
                                    onPointerDown={
                                        isFocus && editable && !placing && gizmo === 'free'
                                            ? e => {
                                                  if (e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey) return;
                                                  e.stopPropagation();
                                                  // drag the grabbed object, and the others if it is part of the selection
                                                  const ids = selectedIds.includes(o.id) ? [o.id, ...selectedIds.filter(x => x !== o.id)] : [o.id];
                                                  if (!selectedIds.includes(o.id)) select({ kind: 'object', id: o.id });
                                                  const c = controls.current;
                                                  if (c) c.enabled = false;
                                                  const level = elevations[i] + offsets[i] + groundDrop(f, o.x, o.y) + o.elevation;
                                                  freeDrag.current?.start(ids, level, e.nativeEvent.clientX, e.nativeEvent.clientY, () => {
                                                      if (controls.current) controls.current.enabled = true;
                                                  });
                                              }
                                            : undefined
                                    }
                                />
                                </group>
                            );
                        })}
                        {isFocus && editable && !placing && tool === 'select' && selectedObjectId && !multi.length && (gizmo === 'none' || gizmo === 'free') && (
                            <ObjectBox floor={f} id={selectedObjectId} grid={settings.snap ? settings.grid : 0} proportional={settings.proportional} />
                        )}
                        {isFocus && placing && (
                            <mesh
                                rotation={[-Math.PI / 2, 0, 0]}
                                position={[0, 0.002, 0]}
                                onPointerDown={e => {
                                    if (e.pointerType !== 'touch') return;
                                    // finger: the preview follows it, the camera stays; lifting the finger places the object
                                    e.stopPropagation();
                                    touchPlacing.current = true;
                                    if (controls.current) controls.current.enabled = false;
                                    setPlacePoint([e.point.x, e.point.z]);
                                }}
                                onPointerMove={e => setPlacePoint([e.point.x, e.point.z])}
                                onPointerUp={e => {
                                    if (!touchPlacing.current) return;
                                    touchPlacing.current = false;
                                    if (controls.current) controls.current.enabled = true;
                                    placeAt([e.point.x, e.point.z]);
                                    setPlacePoint(null);
                                }}
                                onPointerOut={() => !touchPlacing.current && setPlacePoint(null)}
                                onClick={e => {
                                    e.stopPropagation();
                                    // mouse: place where clicked (a finger was handled on lifting)
                                    if ((e.nativeEvent as PointerEvent).pointerType === 'touch') return;
                                    placeAt([e.point.x, e.point.z]);
                                }}
                            >
                                <planeGeometry args={[400, 400]} />
                                <meshBasicMaterial transparent opacity={0} depthWrite={false} />
                            </mesh>
                        )}
                        {isFocus && placement && placeAsset && (
                            <group position-y={groundDrop(f, placement.x, placement.y)}>
                                <ObjectInstance obj={{ ...placement, scale: [1, 1, 1] }} asset={placeAsset} ghost />
                            </group>
                        )}
                    </FloorModel>
                    {floorTags && (() => {
                        const box = floorBox(f, elevations[i], elevations[i] + storeyHeight(f), 0);
                        if (!box) return null;
                        const show = (room: DetectedRoom | null) => {
                            setOpenTag(null);
                            pendingRoom.current = room;
                            if (editable) setActiveFloor(f.id);
                            else setFocusFloor(f.id);
                        };
                        return (
                            <FloorTag
                                floor={f}
                                box={box}
                                offset={offsets[i]}
                                open={openTag === f.id}
                                onToggle={() => setOpenTag(t => (t === f.id ? null : f.id))}
                                onShow={() => show(null)}
                                onRoom={show}
                            />
                        );
                    })()}
                    </group>
                );
            })}

            {editable && <FreeDrag ref={freeDrag} grid={settings.grid} snap={settings.snap} />}
            {editable && selectedObjectId && selectedGroup && tool === 'select' && (gizmo === 'translate' || gizmo === 'rotate') && (
                <TransformControls
                    object={selectedGroup}
                    mode={gizmo}
                    size={0.8}
                    showX={gizmo === 'translate'}
                    showZ={gizmo === 'translate'}
                    showY
                    translationSnap={settings.snap ? settings.grid : null}
                    rotationSnap={settings.snap ? Math.PI / 12 : null}
                    onMouseUp={commitTransform}
                />
            )}

            <DebugHandle />
            {walk ? (
                <Walker house={houseBox} />
            ) : (
                <CameraControls ref={controlsRef} makeDefault minDistance={2} maxDistance={150} maxPolarAngle={Math.PI / 2 - 0.05} />
            )}
        </Canvas>
    );
}

/** The transformation box of the selected object (house editor). Stairs are sized by their parameters instead. */
function ObjectBox({ floor, id, grid, proportional }: { floor: Floor; id: string; grid: number; proportional: boolean }) {
    const o = floor.objects[id];
    const project = useEditor(s => s.project);
    const asset = o ? findAsset(project, o.assetId) : undefined;
    const quaternion = useMemo(() => new THREE.Quaternion().setFromEuler(new THREE.Euler(0, o?.rotation ?? 0, 0)), [o?.rotation]);
    if (!o || !asset || o.hidden || o.assetId.startsWith('stair:')) return null;
    const [w, h, d] = asset.size;
    const st = useEditor.getState;
    return (
        <group position-y={groundDrop(floor, o.x, o.y)}>
        <TransformBox
            position={[o.x, o.elevation, o.y]}
            quaternion={quaternion}
            scale={[Math.abs(o.scale[0]), Math.abs(o.scale[1]), Math.abs(o.scale[2])]}
            min={[-w / 2, 0, -d / 2]}
            max={[w / 2, h, d / 2]}
            grid={grid}
            proportional={proportional}
            minY={0}
            onStart={() => st().beginGesture()}
            onChange={t =>
                st().editFloor(f => {
                    const obj = f.objects[id];
                    if (!obj) return;
                    obj.x = t.position[0];
                    obj.elevation = Math.max(0, t.position[1]);
                    obj.y = t.position[2];
                    obj.scale = [t.scale[0], t.scale[1], t.scale[2]];
                })
            }
            onEnd={() => st().endGesture()}
        />
        </group>
    );
}

/** With ?debug, exposes the camera so tests can project scene positions to the screen. */
function DebugHandle() {
    const camera = useThree(s => s.camera);
    const gl = useThree(s => s.gl);
    const scene = useThree(s => s.scene);
    const controls = useThree(s => s.controls);
    useEffect(() => {
        if (!new URLSearchParams(location.search).has('debug')) return;
        const w = window as unknown as { __vis3d?: Record<string, unknown> };
        w.__vis3d = { ...w.__vis3d, camera, scene, controls, gl, canvas: gl.domElement };
    }, [camera, gl, scene, controls]);
    return null;
}

const roomCache = new WeakMap<Floor, { rooms: Vec2[][]; box: [number, number, number, number] }>();

function floorOutline(f: Floor) {
    let c = roomCache.get(f);
    if (!c) {
        const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
        for (const w of Object.values(f.walls)) {
            if (w.boundary) continue;
            for (const id of [w.a, w.b]) {
                const n = f.nodes[id];
                if (!n) continue;
                box[0] = Math.min(box[0], n.x);
                box[1] = Math.min(box[1], n.y);
                box[2] = Math.max(box[2], n.x);
                box[3] = Math.max(box[3], n.y);
            }
        }
        c = { rooms: detectRooms(f).map(r => r.polygon), box };
        roomCache.set(f, c);
    }
    return c;
}

/**
 * How far below its level a garden object stands: outside every area it stands on the bare terrain,
 * which lies lower than the paved areas (they end at 0). Storeys keep their floor as reference.
 */
function groundDrop(f: Floor, x: number, y: number): number {
    if (f.kind !== 'outdoor') return 0;
    return floorOutline(f).rooms.some(p => pointInPolygon([x, y], p)) ? 0 : GROUND_Y;
}
/**
 * Is a lamp at this plan position outside the house? Garden lamps are; on a storey, a lamp outside all
 * rooms and not well inside the walls' outline (e.g. a wall light on the facade). A lamp in an area that
 * is not a closed room counts as inside.
 */
function isOutdoorSpot(f: Floor, x: number, y: number): boolean {
    const c = floorOutline(f);
    if (f.kind === 'outdoor') return true;
    if (!c.rooms.length || c.rooms.some(p => pointInPolygon([x, y], p))) return false;
    const m = 0.15; // the outline runs along the walls' centre lines: a facade light sits outside it
    const [x0, y0, x1, y1] = c.box;
    return !(x > x0 + m && x < x1 - m && y > y0 + m && y < y1 - m);
}

/** How far a hidden storey flies up (m), plus more for the ones further above. */
const FLY_AWAY = 9;

/** ?nolightcull: lamps shine through walls again (for comparing). */
const NO_LIGHT_CULL = typeof location !== 'undefined' && new URLSearchParams(location.search).has('nolightcull');
