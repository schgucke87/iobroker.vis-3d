import { isStairId, stairTreadOutlines } from '../geometry/stairs';
import { isShapeId, SHAPE_KINDS, shapeAssetId, shapeFromOutline, shapeOutline, type ShapeKind } from '../geometry/shapes';
import { stairOpenings } from '../model/stairOpenings';
import { HIT_AREAS, usePrefs } from '../ui/prefs';
import { applyProposals, discardProposals, toggleProposal, useWallProposals, type WallProposal } from './wallProposals';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DetectedRoom, Floor, Opening, SceneObject, Vec2 } from '../model/types';
import { activeFloor, findAsset, floorElevations, selectedObjectIds, useEditor } from '../model/store';
import { computePlacement, objectAxes, objectFootprint } from '../geometry/placement';
import { roofCreases, roofFrame, roofOutline } from '../geometry/roof';
import { featureFootprint, pvLayout } from '../geometry/roofFeatures';
import * as ops from '../model/ops';
import { computeWallGeometry, clampOpening, openingRange, pointOnWall, type WallFrame } from '../geometry/walls';
import { detectRooms } from '../geometry/rooms';
import { add, dist, dot, interiorPoint, pointInPolygon, projectOnSegment, scale, sub } from '../geometry/vec';
import { snapPoint, type SnapResult } from './snapping';

interface View {
    /** Plan coordinate at the top-left corner of the viewport. */
    x: number;
    y: number;
    /** Pixels per metre. */
    s: number;
}

type Drag =
    | { kind: 'pan'; start: Vec2; view: View; moved: boolean }
    | { kind: 'node'; id: string }
    | { kind: 'wall'; id: string; start: Vec2; origin: Record<string, Vec2> }
    | { kind: 'opening'; wallId: string; id: string }
    | { kind: 'background'; start: Vec2; origin: Vec2 }
    | { kind: 'object'; id: string; start: Vec2; origin: Vec2; others: { id: string; origin: Vec2 }[] }
    | { kind: 'roofFeature'; id: string; start: Vec2; origin: Vec2 }
    /** two fingers: zoom and move the view */
    | { kind: 'pinch'; dist: number; mid: [number, number]; view: View }
    /** placing with a finger: the preview follows it, lifting it places the object */
    | { kind: 'placeTouch' }
    /** sketch: pressed on the first point; dragging draws a rectangle */
    | { kind: 'sketchRect'; start: Vec2; moved: boolean };

const MOUNT_ORDER = { floor: 0, wall: 1, ceiling: 2 } as const;
const fmt = (m: number) => `${m.toFixed(2).replace('.', ',')} m`;
const ptsAttr = (poly: Vec2[]) => poly.map(p => `${p[0]},${p[1]}`).join(' ');

export function PlanEditor() {
    const floor = useEditor(activeFloor);
    const tool = useEditor(s => s.tool);
    const selection = useEditor(s => s.selection);
    const settings = useEditor(s => s.settings);
    const floors = useEditor(s => s.project.floors);
    const project = useEditor(s => s.project);
    const placeAssetId = useEditor(s => s.placeAssetId);
    const placeRotation = useEditor(s => s.placeRotation);
    const [placePoint, setPlacePoint] = useState<Vec2 | null>(null);
    const api = useEditor.getState;
    const proposalState = useWallProposals();
    const proposals = proposalState.floorId === floor.id ? proposalState.proposals : [];

    const svgRef = useRef<SVGSVGElement>(null);
    const [size, setSize] = useState({ w: 0, h: 0 });
    const [view, setView] = useState<View>({ x: -2, y: -2, s: 50 });
    const [cursor, setCursor] = useState<SnapResult | null>(null);
    const [drawFrom, setDrawFrom] = useState<{ target: ops.AttachTarget; point: Vec2 } | null>(null);
    const [typed, setTyped] = useState('');
    const [calib, setCalib] = useState<Vec2[]>([]);
    /** Sketch tool: the outline clicked so far, and what it becomes. */
    const [sketch, setSketch] = useState<Vec2[]>([]);
    const [sketchKind, setSketchKind] = useState<ShapeKind>(() => {
        try {
            const k = localStorage.getItem('vis3d.sketchKind') as ShapeKind | null;
            return k && k in SHAPE_KINDS ? k : 'block';
        } catch {
            return 'block';
        }
    });
    const chooseSketchKind = (k: ShapeKind) => {
        setSketchKind(k);
        try {
            localStorage.setItem('vis3d.sketchKind', k);
        } catch {
            /* storage blocked */
        }
    };
    const [calibLen, setCalibLen] = useState('');
    const drag = useRef<Drag | null>(null);
    const fitted = useRef<string | null>(null);

    const geometry = useMemo(() => computeWallGeometry(floor), [floor]);
    const roof = useMemo(() => roofFrame(floor), [floor]);
    const roofFeatures = useMemo(
        () => (roof ? (floor.roof?.features ?? []).map(f => ({ f, poly: featureFootprint(roof, f) })) : []),
        [roof, floor.roof?.features],
    );
    const rooms = useMemo(() => detectRooms(floor), [floor]);
    const mpp = 1 / view.s;

    // floor below, drawn faintly as a reference
    /** Reference shown faintly: the floor below; for the garden and a basement the ground floor. */
    const below = useMemo(() => {
        const i = floors.findIndex(f => f.id === floor.id);
        const storeys = floors.filter(f => f.kind !== 'outdoor');
        const ground = storeys.find(f => f.kind !== 'basement');
        let ref: Floor | undefined;
        if (floor.kind === 'outdoor' || floor.kind === 'basement') ref = ground && ground.id !== floor.id ? ground : undefined;
        else ref = [...floors.slice(0, i)].reverse().find(f => f.kind !== 'outdoor');
        return ref ? computeWallGeometry(ref) : null;
    }, [floors, floor.id, floor.kind]);
    /** The wall tool draws walls, the area tool invisible area boundaries (garden). */
    const drawing = tool === 'wall' || tool === 'area';
    const boundaries = useMemo(() => Object.values(floor.walls).filter(w => w.boundary), [floor.walls]);

    // viewport size
    useEffect(() => {
        const el = svgRef.current!;
        const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
        ro.observe(el);
        setSize({ w: el.clientWidth, h: el.clientHeight });
        return () => ro.disconnect();
    }, []);

    const fitView = useCallback(
        (f: Floor) => {
            const nodes = Object.values(f.nodes);
            const xs = nodes.map(n => n.x);
            const ys = nodes.map(n => n.y);
            if (f.background) {
                xs.push(f.background.x, f.background.x + f.background.pxWidth * f.background.scale);
                ys.push(f.background.y, f.background.y + f.background.pxHeight * f.background.scale);
            }
            if (!xs.length) {
                setView({ x: -2, y: -2, s: 50 });
                return;
            }
            const minX = Math.min(...xs) - 1.5;
            const maxX = Math.max(...xs) + 1.5;
            const minY = Math.min(...ys) - 1.5;
            const maxY = Math.max(...ys) + 1.5;
            const s = Math.min(size.w / (maxX - minX), size.h / (maxY - minY));
            setView({ x: (minX + maxX) / 2 - size.w / s / 2, y: (minY + maxY) / 2 - size.h / s / 2, s });
        },
        [size],
    );

    // fit once per floor (and once the viewport has a real size)
    useEffect(() => {
        if (size.w < 50) return;
        if (fitted.current !== floor.id) {
            fitted.current = floor.id;
            fitView(floor);
        }
    }, [floor, size, fitView]);

    // cancel drawing when switching tools or floors
    useEffect(() => {
        setDrawFrom(null);
        setTyped('');
        setCalib([]);
        setSketch([]);
    }, [tool, floor.id]);

    /** Turns the outline into an object, selects it and returns to the select tool. */
    const finishSketch = (outline: Vec2[]) => {
        setSketch([]);
        setTyped('');
        const sh = shapeFromOutline(outline, sketchKind);
        if (!sh) return;
        const id = api().addObject({
            assetId: shapeAssetId(sh.params),
            name: sketchKind === 'hedge' ? 'Hecke' : undefined,
            x: sh.x,
            y: sh.y,
            elevation: 0,
            rotation: 0,
            scale: [1, 1, 1],
        });
        api().setTool('select');
        api().select({ kind: 'object', id });
    };

    const toPlan = (e: { clientX: number; clientY: number }): Vec2 => {
        const r = svgRef.current!.getBoundingClientRect();
        return [view.x + (e.clientX - r.left) / view.s, view.y + (e.clientY - r.top) / view.s];
    };

    // ---------- touch: two-finger zoom, long press ----------
    const touches = useRef(new Map<number, [number, number]>());
    const longPress = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
    const cancelLongPress = () => {
        if (longPress.current) clearTimeout(longPress.current.timer);
        longPress.current = null;
    };
    const pinchState = () => {
        const [a, b] = [...touches.current.values()];
        return { dist: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as [number, number] };
    };

    const snap = (p: Vec2, e: { shiftKey: boolean }, extra: Partial<Parameters<typeof snapPoint>[2]> = {}) =>
        snapPoint(floor, p, { mpp, grid: settings.grid, enabled: settings.snap && !e.shiftKey, ...extra });

    // ---------- hit testing ----------
    const hitNode = (p: Vec2): string | null => {
        let best: string | null = null;
        let bd = 9 * mpp;
        for (const n of Object.values(floor.nodes)) {
            const d = dist(p, [n.x, n.y]);
            if (d < bd) {
                bd = d;
                best = n.id;
            }
        }
        return best;
    };
    const hitOpening = (p: Vec2): { wallId: string; id: string } | null => {
        for (const fr of Object.values(geometry.frames)) {
            for (const raw of fr.wall.openings) {
                const o = clampOpening(raw, fr);
                const rel = sub(p, fr.start);
                const u = dot(rel, fr.dir);
                const v = dot(rel, fr.normal);
                if (Math.abs(u - o.offset) <= o.width / 2 && Math.abs(v) <= fr.wall.thickness / 2 + 4 * mpp) {
                    return { wallId: fr.wall.id, id: o.id };
                }
            }
        }
        return null;
    };
    const hitBoundary = (p: Vec2): string | null => {
        let best: string | null = null;
        let bd = 6 * mpp;
        for (const w of boundaries) {
            const a = floor.nodes[w.a];
            const b = floor.nodes[w.b];
            const d = projectOnSegment(p, [a.x, a.y], [b.x, b.y]).distance;
            if (d < bd) {
                bd = d;
                best = w.id;
            }
        }
        return best;
    };
    const hitWall = (p: Vec2, tolPx = 3): WallFrame | null => {
        let best: WallFrame | null = null;
        let bd = Infinity;
        for (const fr of Object.values(geometry.frames)) {
            const rel = sub(p, fr.start);
            const u = dot(rel, fr.dir);
            const v = Math.abs(dot(rel, fr.normal));
            if (u >= -0.01 && u <= fr.length + 0.01 && v <= fr.wall.thickness / 2 + tolPx * mpp && v < bd) {
                bd = v;
                best = fr;
            }
        }
        return best;
    };
    const floorIndex = project.floors.findIndex(f => f.id === floor.id);
    const openingsHere = useMemo(() => stairOpenings(project, floorElevations(project))[floorIndex] ?? [], [project, floorIndex]);
    const objectsDrawn = useMemo(
        () =>
            Object.values(floor.objects)
                .filter(o => !o.hidden)
                .map(o => ({ o, asset: findAsset(project, o.assetId) }))
                .filter((x): x is { o: typeof x.o; asset: NonNullable<typeof x.asset> } => !!x.asset)
                // draw floor objects first, then wall- and ceiling-mounted ones above them
                .sort((a, b) => MOUNT_ORDER[a.asset.mount] - MOUNT_ORDER[b.asset.mount]),
        [floor.objects, project],
    );
    const hitPx = usePrefs(st => HIT_AREAS[st.hitArea].px);
    const multi = useEditor(st => st.multi);
    const selectedIds = selection?.kind === 'object' ? [selection.id, ...multi] : [];
    const hitObject = (p: Vec2, withMargin = true): string | null => {
        // topmost first (wall- and ceiling-mounted objects are drawn above floor objects)
        for (let i = objectsDrawn.length - 1; i >= 0; i--) {
            const { o, asset } = objectsDrawn[i];
            if (pointInPolygon(p, objectFootprint(o, asset))) return o.id;
        }
        // nothing hit exactly: the nearest object within the click margin (small objects)
        const reach = withMargin ? hitPx * mpp : 0;
        let best: string | null = null;
        let bestD = reach;
        for (let i = objectsDrawn.length - 1; i >= 0 && reach > 0; i--) {
            const { o, asset } = objectsDrawn[i];
            const poly = objectFootprint(o, asset);
            const d = Math.min(...poly.map((a, k) => segmentDistance(p, a, poly[(k + 1) % poly.length])));
            if (d < bestD) {
                bestD = d;
                best = o.id;
            }
        }
        return best;
    };
    const placeAsset = tool === 'place' && placeAssetId ? findAsset(project, placeAssetId) : undefined;
    const placement = (p: Vec2, e: { shiftKey: boolean }) =>
        placeAsset
            ? computePlacement({
                  floor,
                  asset: placeAsset,
                  point: p,
                  rotation: placeRotation,
                  scale: [1, 1, 1],
                  grid: settings.grid,
                  snap: settings.snap && !e.shiftKey,
              })
            : null;

    const hitRoom = (p: Vec2): DetectedRoom | null => {
        const inside = rooms.filter(r => pointInPolygon(p, r.polygon));
        return inside.sort((a, b) => a.area - b.area)[0] ?? null;
    };

    /** Preview of a door/window placed under the cursor. */
    const openingPreview = (p: Vec2) => {
        const fr = hitWall(p, 14);
        if (!fr) return null;
        const preset = ops.OPENING_PRESETS[tool === 'door' ? 'door' : 'window'];
        const [lo, hi] = openingRange(fr);
        const u0 = dot(sub(p, fr.start), fr.dir);
        const u = Math.min(Math.max(Math.round(u0 / settings.grid) * settings.grid, lo + preset.width / 2), hi - preset.width / 2);
        return { frame: fr, u, width: Math.min(preset.width, hi - lo) };
    };
    const [hoverPreview, setHoverPreview] = useState<ReturnType<typeof openingPreview>>(null);

    // ---------- pointer handling ----------
    /**
     * Click on an object: Shift/Ctrl/Cmd adds it to (or removes it from) the selection; a plain click selects it
     * (keeping a multiple selection it belongs to) and starts dragging all selected objects together.
     */
    const grabObject = (id: string, p: Vec2, e: React.PointerEvent) => {
        if (e.shiftKey || e.ctrlKey || e.metaKey) {
            api().toggleObjectSelection(id);
            return;
        }
        const current = selectedObjectIds(api());
        const group = current.includes(id) ? current : [id];
        if (!current.includes(id)) api().select({ kind: 'object', id });
        else if (current[0] !== id) {
            // make the grabbed one primary, keep the others selected
            useEditor.setState({ selection: { kind: 'object', id }, multi: current.filter(x => x !== id) });
        }
        api().beginGesture();
        if (e.pointerType === 'touch') {
            // long press (without moving): add this object to the selection instead of dragging it
            cancelLongPress();
            longPress.current = {
                x: e.clientX,
                y: e.clientY,
                timer: setTimeout(() => {
                    longPress.current = null;
                    if (drag.current?.kind !== 'object' || drag.current.id !== id) return;
                    drag.current = null;
                    api().endGesture();
                    if (current.includes(id) && current.length > 1) api().toggleObjectSelection(id);
                    else if (!current.includes(id)) api().toggleObjectSelection(id);
                    navigator.vibrate?.(25);
                }, 550),
            };
        }
        drag.current = {
            kind: 'object',
            id,
            start: p,
            origin: [floor.objects[id].x, floor.objects[id].y],
            others: group.filter(x => x !== id).map(x => ({ id: x, origin: [floor.objects[x].x, floor.objects[x].y] as Vec2 })),
        };
    };

    const onPointerDown = (e: React.PointerEvent) => {
        if (e.pointerType === 'touch') {
            touches.current.set(e.pointerId, [e.clientX, e.clientY]);
            if (touches.current.size >= 2) {
                // a second finger: whatever the first one started becomes a zoom/pan of the view
                cancelLongPress();
                if (drag.current && drag.current.kind !== 'pan' && drag.current.kind !== 'placeTouch') api().endGesture();
                const { dist, mid } = pinchState();
                drag.current = { kind: 'pinch', dist, mid, view };
                setPlacePoint(null);
                return;
            }
        }
        const p = toPlan(e);
        (e.target as Element).setPointerCapture?.(e.pointerId);
        svgRef.current!.setPointerCapture(e.pointerId);

        if (e.button === 1 || e.button === 2) {
            drag.current = { kind: 'pan', start: [e.clientX, e.clientY], view, moved: false };
            return;
        }
        if (e.button !== 0) return;

        if (drawing) {
            const s = snap(p, e, { from: drawFrom?.point });
            if (!drawFrom) {
                setDrawFrom({ target: s.target, point: s.point });
            } else {
                const endId = api().addWall(drawFrom.target, s.target, tool === 'area');
                setDrawFrom({ target: { kind: 'node', nodeId: endId }, point: s.point });
            }
            setTyped('');
            return;
        }
        if (tool === 'sketch') {
            const s = snap(p, e, { from: sketch[sketch.length - 1] });
            // back at the start: the outline is closed
            if (sketch.length >= 3 && dist(s.point, sketch[0]) < 10 * mpp) {
                finishSketch(sketch);
                return;
            }
            if (!sketch.length) drag.current = { kind: 'sketchRect', start: s.point, moved: false };
            setSketch(pts => [...pts, s.point]);
            setTyped('');
            return;
        }
        if (tool === 'door' || tool === 'window') {
            const prev = openingPreview(p);
            if (prev) api().addOpening(prev.frame.wall.id, tool, prev.u);
            return;
        }
        if (tool === 'place' && e.pointerType === 'touch') {
            // finger: show where it goes; it is placed when the finger lifts
            setPlacePoint(p);
            drag.current = { kind: 'placeTouch' };
            return;
        }
        if (tool === 'place') {
            const pl = placement(p, e);
            if (pl && placeAsset) {
                const { againstWall: _w, ...pos } = pl;
                void _w;
                api().addObject({ assetId: placeAsset.id, name: placeAsset.name, scale: [1, 1, 1], ...pos });
            }
            return;
        }
        if (tool === 'calibrate') {
            setCalib(c => (c.length >= 2 ? [p] : [...c, p]));
            return;
        }
        if (tool === 'background') {
            if (floor.background) {
                api().beginGesture();
                drag.current = { kind: 'background', start: p, origin: [floor.background.x, floor.background.y] };
                api().select({ kind: 'background' });
            }
            return;
        }

        // select tool
        const node = hitNode(p);
        if (node) {
            api().select({ kind: 'node', id: node });
            api().beginGesture();
            drag.current = { kind: 'node', id: node };
            return;
        }
        // exactly on an object first; the generous margin only after doors, windows and walls
        const obj = hitObject(p, false);
        if (obj) {
            grabObject(obj, p, e);
            return;
        }
        const rf = roofFeatures.find(x => pointInPolygon(p, x.poly));
        if (rf) {
            api().select({ kind: 'roofFeature', id: rf.f.id });
            api().beginGesture();
            drag.current = { kind: 'roofFeature', id: rf.f.id, start: p, origin: [rf.f.x, rf.f.y] };
            return;
        }
        const op = hitOpening(p);
        if (op) {
            api().select({ kind: 'opening', ...op });
            api().beginGesture();
            drag.current = { kind: 'opening', ...op };
            return;
        }
        const wallId = hitWall(p)?.wall.id ?? hitBoundary(p);
        if (wallId) {
            const w = floor.walls[wallId];
            api().select({ kind: 'wall', id: wallId });
            api().beginGesture();
            const origin: Record<string, Vec2> = {};
            for (const id of [w.a, w.b]) origin[id] = [floor.nodes[id].x, floor.nodes[id].y];
            drag.current = { kind: 'wall', id: wallId, start: p, origin };
            return;
        }
        const near = hitObject(p);
        if (near) {
            grabObject(near, p, e);
            return;
        }
        drag.current = { kind: 'pan', start: [e.clientX, e.clientY], view, moved: false };
    };

    const onPointerMove = (e: React.PointerEvent) => {
        if (e.pointerType === 'touch' && touches.current.has(e.pointerId)) touches.current.set(e.pointerId, [e.clientX, e.clientY]);
        if (longPress.current && Math.hypot(e.clientX - longPress.current.x, e.clientY - longPress.current.y) > 8) cancelLongPress();
        const p = toPlan(e);
        const d = drag.current;
        if (d?.kind === 'pinch') {
            if (touches.current.size < 2) return;
            const { dist, mid } = pinchState();
            const r = svgRef.current!.getBoundingClientRect();
            const s = Math.min(800, Math.max(5, d.view.s * (dist / d.dist)));
            // the plan point under the fingers' middle at the start stays under their middle now
            const px = d.view.x + (d.mid[0] - r.left) / d.view.s;
            const py = d.view.y + (d.mid[1] - r.top) / d.view.s;
            setView({ x: px - (mid[0] - r.left) / s, y: py - (mid[1] - r.top) / s, s });
            return;
        }
        if (d?.kind === 'placeTouch') {
            setPlacePoint(p);
            return;
        }
        if (d?.kind === 'pan') {
            const dx = e.clientX - d.start[0];
            const dy = e.clientY - d.start[1];
            if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
            setView({ ...d.view, x: d.view.x - dx / d.view.s, y: d.view.y - dy / d.view.s });
            return;
        }
        if (d?.kind === 'node') {
            const s = snap(p, e, { excludeNodes: new Set([d.id]) });
            setCursor(s);
            api().editFloor(f => ops.moveNode(f, d.id, s.point));
            return;
        }
        if (d?.kind === 'wall') {
            const w = floor.walls[d.id];
            const delta = sub(p, d.start);
            const g = settings.snap && !e.shiftKey ? settings.grid : 0;
            const snapped: Vec2 = g ? [Math.round(delta[0] / g) * g, Math.round(delta[1] / g) * g] : delta;
            if (w) api().editFloor(f => ops.translateWall(f, d.id, snapped, d.origin));
            return;
        }
        if (d?.kind === 'opening') {
            const fr = geometry.frames[d.wallId];
            if (!fr) return;
            const o = fr.wall.openings.find(x => x.id === d.id);
            if (!o) return;
            let u = dot(sub(p, fr.start), fr.dir);
            if (settings.snap && !e.shiftKey) u = Math.round(u / settings.grid) * settings.grid;
            const clamped = clampOpening({ ...o, offset: u }, fr);
            api().updateOpening(d.wallId, d.id, { offset: clamped.offset });
            return;
        }
        if (d?.kind === 'object') {
            const o = floor.objects[d.id];
            const asset = o && findAsset(project, o.assetId);
            if (!o || !asset) return;
            const target = add(d.origin, sub(p, d.start));
            const pl = computePlacement({
                floor,
                asset,
                point: target,
                rotation: o.rotation,
                scale: o.scale,
                elevation: o.elevation,
                grid: settings.grid,
                snap: settings.snap && !e.shiftKey,
            });
            if (!d.others.length) {
                api().updateObject(d.id, { x: pl.x, y: pl.y, rotation: pl.rotation, elevation: pl.elevation });
                return;
            }
            // several objects: all move by the same (snapped) offset and keep their rotation
            const dx = pl.x - d.origin[0];
            const dy = pl.y - d.origin[1];
            api().editFloor(f => {
                f.objects[d.id].x = pl.x;
                f.objects[d.id].y = pl.y;
                for (const other of d.others) {
                    const q = f.objects[other.id];
                    if (q) {
                        q.x = other.origin[0] + dx;
                        q.y = other.origin[1] + dy;
                    }
                }
            });
            return;
        }
        if (d?.kind === 'roofFeature') {
            const g = settings.snap && !e.shiftKey ? settings.grid : 0;
            const r = (v: number) => (g ? Math.round(v / g) * g : v);
            const t = add(d.origin, sub(p, d.start));
            api().updateRoofFeature(d.id, { x: r(t[0]), y: r(t[1]) });
            return;
        }
        if (d?.kind === 'background' && floor.background) {
            const delta = sub(p, d.start);
            api().updateFloor(floor.id, { background: { ...floor.background, x: d.origin[0] + delta[0], y: d.origin[1] + delta[1] } });
            return;
        }

        if (d?.kind === 'sketchRect') {
            const c = snap(p, e);
            if (dist(c.point, d.start) > 12 * mpp) d.moved = true;
            setCursor(c);
            return;
        }
        if (drawing) setCursor(snap(p, e, { from: drawFrom?.point }));
        else if (tool === 'sketch') setCursor(snap(p, e, { from: sketch[sketch.length - 1] }));
        else if (tool === 'door' || tool === 'window') setHoverPreview(openingPreview(p));
        else if (tool === 'place') setPlacePoint(p);
        else if (tool === 'calibrate') setCursor({ point: p, target: { kind: 'point', point: p }, kind: 'free', guides: [] });
        else setCursor(null);
    };

    const onPointerUp = (e: React.PointerEvent) => {
        touches.current.delete(e.pointerId);
        cancelLongPress();
        const d = drag.current;
        if (d?.kind === 'pinch') {
            // the view keeps the zoom until the last finger lifts; nothing else happens
            if (!touches.current.size) drag.current = null;
            return;
        }
        drag.current = null;
        if (!d) return;
        if (d.kind === 'sketchRect') {
            // dragged from the first point: a rectangle (with the grid's snapping)
            if (d.moved) {
                const b = snap(toPlan(e), e).point;
                const a = d.start;
                finishSketch([a, [b[0], a[1]], b, [a[0], b[1]]]);
            }
            return;
        }
        if (d.kind === 'placeTouch') {
            const pl = placement(toPlan(e), e);
            if (pl && placeAsset) {
                const { againstWall: _w, ...pos } = pl;
                void _w;
                api().addObject({ assetId: placeAsset.id, name: placeAsset.name, scale: [1, 1, 1], ...pos });
            }
            setPlacePoint(null);
            return;
        }
        if (d.kind === 'pan') {
            if (!d.moved && e.button === 0 && tool === 'select') {
                const room = hitRoom(toPlan(e));
                api().select(room ? { kind: 'room', anchor: room.meta?.anchor ?? room.centroid } : null);
            }
            if (!d.moved && e.button === 2 && drawing) {
                setDrawFrom(null);
                setTyped('');
            }
            // right click: closes the outline (or drops a started one)
            if (!d.moved && e.button === 2 && tool === 'sketch') {
                if (sketch.length >= 3) finishSketch(sketch);
                else setSketch([]);
            }
            return;
        }
        if (d.kind === 'node') {
            const s = snap(toPlan(e), e, { excludeNodes: new Set([d.id]) });
            api().editFloor(f => {
                if (s.target.kind === 'wall' && f.walls[s.target.wallId]) {
                    const nid = ops.splitWall(f, s.target.wallId, s.point);
                    if (nid !== d.id) ops.mergeNodes(f, d.id, nid);
                } else {
                    const keep = ops.moveNode(f, d.id, s.point, true);
                    if (keep !== d.id) api().select({ kind: 'node', id: keep });
                }
            });
            setCursor(null);
        }
        if (d.kind === 'wall') {
            api().editFloor(f => {
                const w = f.walls[d.id];
                if (!w) return;
                for (const id of [w.a, w.b]) {
                    const n = f.nodes[id];
                    if (n) ops.moveNode(f, id, [n.x, n.y], true);
                }
            });
        }
        api().endGesture();
    };

    const onWheel = (e: React.WheelEvent) => {
        const p = toPlan(e);
        const factor = Math.exp(-e.deltaY * 0.0015);
        const s = Math.min(800, Math.max(5, view.s * factor));
        const r = svgRef.current!.getBoundingClientRect();
        const sx = e.clientX - r.left;
        const sy = e.clientY - r.top;
        setView({ x: p[0] - sx / s, y: p[1] - sy / s, s });
    };

    // ---------- keyboard: finish drawing, typed lengths ----------
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if ((e.target as HTMLElement)?.closest?.('input, textarea, select')) return;
            if (e.key === 'Escape') {
                setDrawFrom(null);
                setTyped('');
                setCalib([]);
                setSketch([]);
                return;
            }
            if (tool === 'sketch' && sketch.length) {
                const last = sketch[sketch.length - 1];
                if (/^[0-9]$/.test(e.key) || ((e.key === ',' || e.key === '.') && !typed.includes(','))) {
                    setTyped(t => t + (e.key === '.' ? ',' : e.key));
                    e.preventDefault();
                } else if (e.key === 'Backspace') {
                    // a typed length first, then the last point
                    if (typed) setTyped(t => t.slice(0, -1));
                    else setSketch(pts => pts.slice(0, -1));
                    e.preventDefault();
                    e.stopPropagation();
                } else if (e.key === 'Enter') {
                    const length = parseFloat(typed.replace(',', '.'));
                    const v = cursor ? sub(cursor.point, last) : ([0, 0] as Vec2);
                    const l = Math.hypot(v[0], v[1]);
                    if (typed && length > 0 && l > 1e-6) setSketch(pts => [...pts, add(last, scale(v, length / l))]);
                    else if (sketch.length >= 3) finishSketch(sketch);
                    setTyped('');
                    e.preventDefault();
                }
                return;
            }
            if (!drawing || !drawFrom) return;
            if (/^[0-9]$/.test(e.key) || ((e.key === ',' || e.key === '.') && !typed.includes(','))) {
                setTyped(t => t + (e.key === '.' ? ',' : e.key));
                e.preventDefault();
            } else if (e.key === 'Backspace' && typed) {
                setTyped(t => t.slice(0, -1));
                e.preventDefault();
                e.stopPropagation();
            } else if (e.key === 'Enter' && typed && cursor) {
                const length = parseFloat(typed.replace(',', '.'));
                const v = sub(cursor.point, drawFrom.point);
                const l = Math.hypot(v[0], v[1]);
                if (length > 0 && l > 1e-6) {
                    const end = add(drawFrom.point, scale(v, length / l));
                    const endId = api().addWall(drawFrom.target, { kind: 'point', point: end }, tool === 'area');
                    setDrawFrom({ target: { kind: 'node', nodeId: endId }, point: end });
                }
                setTyped('');
            }
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [tool, drawFrom, typed, cursor, api, sketch, sketchKind]);

    // ---------- rendering ----------
    const vb = `${view.x} ${view.y} ${size.w / view.s} ${size.h / view.s}`;
    const px = (n: number) => n * mpp;
    const gridMinor = view.s > 120 ? 0.1 : view.s > 30 ? 0.5 : 1;
    const gridMajor = view.s > 30 ? 1 : 5;

    const sel = selection;
    const selectedRoom = sel?.kind === 'room' ? rooms.find(r => pointInPolygon(sel.anchor, r.polygon)) : undefined;
    const selectedWall = sel?.kind === 'wall' ? geometry.frames[sel.id] : undefined;

    const preview =
        drawing && drawFrom && cursor
            ? (() => {
                  let end = cursor.point;
                  const typedLen = parseFloat(typed.replace(',', '.'));
                  const v = sub(end, drawFrom.point);
                  const l = Math.hypot(v[0], v[1]);
                  if (typed && typedLen > 0 && l > 1e-6) end = add(drawFrom.point, scale(v, typedLen / l));
                  return { a: drawFrom.point, b: end, length: dist(drawFrom.point, end) };
              })()
            : null;

    const bg = floor.background;
    const calibMeasured = calib.length === 2 ? dist(calib[0], calib[1]) : 0;

    return (
        <div className="plan-editor">
            <svg
                ref={svgRef}
                className={`plan-svg tool-${tool} ${bg?.visible ? 'has-template' : ''}`}
                viewBox={vb}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={e => {
                    touches.current.delete(e.pointerId);
                    cancelLongPress();
                    if (drag.current && drag.current.kind !== 'pan' && drag.current.kind !== 'pinch' && drag.current.kind !== 'placeTouch') api().endGesture();
                    drag.current = null;
                }}
                onPointerLeave={() => !drag.current && (setCursor(null), setHoverPreview(null), setPlacePoint(null))}
                onWheel={onWheel}
                onDoubleClick={() => {
                    if (drawing) (setDrawFrom(null), setTyped(''));
                    // the double click added its point twice: finishSketch drops repeated points
                    else if (tool === 'sketch' && sketch.length >= 3) finishSketch(sketch);
                }}
                onContextMenu={e => e.preventDefault()}
            >
                <defs>
                    <pattern id="grid-minor" width={gridMinor} height={gridMinor} patternUnits="userSpaceOnUse">
                        <path d={`M ${gridMinor} 0 L 0 0 0 ${gridMinor}`} className="grid-minor" />
                    </pattern>
                    <pattern id="grid-major" width={gridMajor} height={gridMajor} patternUnits="userSpaceOnUse">
                        <rect width={gridMajor} height={gridMajor} fill="url(#grid-minor)" />
                        <path d={`M ${gridMajor} 0 L 0 0 0 ${gridMajor}`} className="grid-major" />
                    </pattern>
                </defs>
                <rect x={view.x} y={view.y} width={size.w / view.s} height={size.h / view.s} fill="url(#grid-major)" />

                {bg?.visible && (
                    <image
                        href={bg.src}
                        x={bg.x}
                        y={bg.y}
                        width={bg.pxWidth * bg.scale}
                        height={bg.pxHeight * bg.scale}
                        opacity={bg.opacity}
                        preserveAspectRatio="none"
                        className={sel?.kind === 'background' ? 'bg-selected' : undefined}
                    />
                )}

                {below &&
                    Object.values(below.frames).map(fr => (
                        <polygon key={fr.wall.id} points={ptsAttr(fr.footprint)} className="wall-below" />
                    ))}

                {rooms.map((r, i) => (
                    <polygon
                        key={i}
                        points={ptsAttr(r.polygon)}
                        className={`room ${r === selectedRoom ? 'selected' : ''}`}
                        style={r.meta?.floorColor ? { fill: r.meta.floorColor } : undefined}
                    />
                ))}

                {boundaries.map(w => {
                    const a = floor.nodes[w.a];
                    const b = floor.nodes[w.b];
                    return (
                        <line
                            key={w.id}
                            x1={a.x}
                            y1={a.y}
                            x2={b.x}
                            y2={b.y}
                            className={`boundary ${sel?.kind === 'wall' && sel.id === w.id ? 'selected' : ''}`}
                        />
                    );
                })}
                {Object.values(geometry.frames).map(fr => (
                    <polygon
                        key={fr.wall.id}
                        points={ptsAttr(fr.footprint)}
                        className={`wall ${fr === selectedWall ? 'selected' : ''}`}
                    />
                ))}
                {geometry.hubs.map(h => (
                    <polygon key={h.nodeId} points={ptsAttr(h.polygon)} className="wall hub" />
                ))}

                {proposals.map(p => (
                    <ProposalShape key={p.id} p={p} />
                ))}

                {Object.values(geometry.frames).flatMap(fr =>
                    fr.wall.openings.map(raw => {
                        const o = clampOpening(raw, fr);
                        const selected = sel?.kind === 'opening' && sel.id === o.id;
                        return <OpeningSymbol key={o.id} frame={fr} u={o.offset} width={o.width} type={o.type} opening={o} selected={selected} mpp={mpp} />;
                    }),
                )}

                {roof && (
                    <g className="roof-plan">
                        <polygon points={ptsAttr(roofOutline(roof))} />
                        {roofCreases(roof).map(([a, b], i) => (
                            <line key={i} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} />
                        ))}
                    </g>
                )}
                {roofFeatures.map(({ f, poly }) => (
                    <g key={f.id} className={`roof-feature ${f.type} ${sel?.kind === 'roofFeature' && sel.id === f.id ? 'selected' : ''}`}>
                        <polygon points={ptsAttr(poly)} />
                        <text x={f.x} y={f.y} fontSize={10 * mpp} textAnchor="middle" dominantBaseline="central">
                            {f.type === 'window' ? 'Dachfenster' : f.type === 'pv' ? `PV · ${pvLayout(f).count} Module` : 'Gaube'}
                        </text>
                    </g>
                ))}

                {openingsHere.map((h, i) => (
                    <g key={`hole${i}`} className="stair-opening">
                        <polygon points={ptsAttr(h)} />
                        <line x1={h[0][0]} y1={h[0][1]} x2={h[2][0]} y2={h[2][1]} />
                        <line x1={h[1][0]} y1={h[1][1]} x2={h[3][0]} y2={h[3][1]} />
                    </g>
                ))}
                {objectsDrawn
                    .filter(({ o }) => isStairId(o.assetId))
                    .map(({ o }) => (
                        <StairSymbol key={`st${o.id}`} o={o} />
                    ))}
                {objectsDrawn.map(({ o, asset }) => (
                    <ObjectSymbol
                        key={o.id}
                        poly={shapeOutline(o) ?? objectFootprint(o, asset)}
                        sketch={isShapeId(o.assetId)}
                        rotation={o.rotation}
                        center={[o.x, o.y]}
                        depth={asset.size[2] * o.scale[2]}
                        label={o.name ?? asset.name}
                        mount={asset.mount}
                        stair={isStairId(o.assetId)}
                        selected={selectedIds.includes(o.id)}
                        mpp={mpp}
                    />
                ))}
                {placeAsset &&
                    placePoint &&
                    (() => {
                        const pl = placement(placePoint, { shiftKey: false });
                        if (!pl) return null;
                        const ghost = { ...pl, scale: [1, 1, 1] as [number, number, number] };
                        return (
                            <ObjectSymbol
                                poly={objectFootprint(ghost, placeAsset)}
                                rotation={pl.rotation}
                                center={[pl.x, pl.y]}
                                depth={placeAsset.size[2]}
                                label={placeAsset.name}
                                mount={placeAsset.mount}
                                selected
                                preview
                                mpp={mpp}
                            />
                        );
                    })()}

                {hoverPreview && (
                    <OpeningSymbol
                        frame={hoverPreview.frame}
                        u={hoverPreview.u}
                        width={hoverPreview.width}
                        type={tool === 'door' ? 'door' : 'window'}
                        selected
                        preview
                        mpp={mpp}
                    />
                )}

                {rooms.map((r, i) => (
                    <g key={i} transform={`translate(${r.centroid[0]} ${r.centroid[1]})`} className="room-label">
                        <text y={-px(4)} fontSize={px(13)} textAnchor="middle">
                            {r.meta?.name ?? 'Raum'}
                        </text>
                        <text y={px(12)} fontSize={px(11)} textAnchor="middle" className="room-area">
                            {r.area.toFixed(2).replace('.', ',')} m²
                        </text>
                    </g>
                ))}

                {selectedWall && <Dimension a={selectedWall.start} b={selectedWall.end} mpp={mpp} offset={selectedWall.wall.thickness / 2 + px(14)} />}

                {(tool === 'select' || drawing) &&
                    Object.values(floor.nodes).map(n => (
                        <circle
                            key={n.id}
                            cx={n.x}
                            cy={n.y}
                            r={px(sel?.kind === 'node' && sel.id === n.id ? 6 : 4)}
                            className={`node ${sel?.kind === 'node' && sel.id === n.id ? 'selected' : ''}`}
                        />
                    ))}

                {preview && (
                    <>
                        <line
                            x1={preview.a[0]}
                            y1={preview.a[1]}
                            x2={preview.b[0]}
                            y2={preview.b[1]}
                            className={tool === 'area' ? 'boundary preview' : 'wall-preview'}
                            strokeWidth={tool === 'area' ? undefined : settings.wallThickness}
                        />
                        <Dimension a={preview.a} b={preview.b} mpp={mpp} offset={settings.wallThickness / 2 + px(14)} label={typed ? `${typed} m` : undefined} />
                    </>
                )}

                {tool === 'sketch' && (() => {
                    const d = drag.current;
                    if (d?.kind === 'sketchRect' && d.moved && cursor) {
                        const a = d.start;
                        const b = cursor.point;
                        const rect: Vec2[] = [a, [b[0], a[1]], b, [a[0], b[1]]];
                        return (
                            <g className="sketch-preview">
                                <polygon points={ptsAttr(rect)} />
                                <Dimension a={a} b={[b[0], a[1]]} mpp={mpp} offset={-px(14)} />
                                <Dimension a={[b[0], a[1]]} b={b} mpp={mpp} offset={-px(14)} />
                            </g>
                        );
                    }
                    if (!sketch.length) return null;
                    const last = sketch[sketch.length - 1];
                    let end = cursor?.point;
                    const typedLen = parseFloat(typed.replace(',', '.'));
                    if (end && typed && typedLen > 0) {
                        const v = sub(end, last);
                        const l = Math.hypot(v[0], v[1]);
                        if (l > 1e-6) end = add(last, scale(v, typedLen / l));
                    }
                    const pts = end ? [...sketch, end] : sketch;
                    const closing = !!end && sketch.length >= 3 && dist(end, sketch[0]) < 10 * mpp;
                    return (
                        <g className="sketch-preview">
                            {pts.length >= 3 && <polygon points={ptsAttr(pts)} className="sketch-fill" />}
                            <polyline points={ptsAttr(pts)} />
                            {sketch.map((q, i) => (
                                <circle key={i} cx={q[0]} cy={q[1]} r={px(i === 0 ? (closing ? 8 : 5) : 3.5)} className={i === 0 ? 'sketch-start' : 'sketch-point'} />
                            ))}
                            {end && <Dimension a={last} b={end} mpp={mpp} offset={px(14)} label={typed ? `${typed} m` : undefined} />}
                        </g>
                    );
                })()}

                {cursor?.guides.map((g, i) => (
                    <line key={i} x1={g[0][0]} y1={g[0][1]} x2={g[1][0]} y2={g[1][1]} className="guide" />
                ))}
                {cursor && tool !== 'calibrate' && (
                    <circle cx={cursor.point[0]} cy={cursor.point[1]} r={px(cursor.kind === 'node' ? 7 : 5)} className={`snap snap-${cursor.kind}`} />
                )}

                {tool === 'calibrate' && calib.length > 0 && (
                    <>
                        <line
                            x1={calib[0][0]}
                            y1={calib[0][1]}
                            x2={(calib[1] ?? cursor?.point ?? calib[0])[0]}
                            y2={(calib[1] ?? cursor?.point ?? calib[0])[1]}
                            className="calib-line"
                        />
                        {calib.map((c, i) => (
                            <circle key={i} cx={c[0]} cy={c[1]} r={px(5)} className="calib-point" />
                        ))}
                    </>
                )}
            </svg>

            <div className="plan-hud">
                <button onClick={() => fitView(floor)} title="Ansicht einpassen">⤢ Einpassen</button>
                <span>{floor.name}</span>
                <span className="north" title={`Norden (${project.style?.northAngle ?? 0}°) – einstellbar unter Gestaltung`}>
                    <svg viewBox="-12 -12 24 24" width="22" height="22" style={{ transform: `rotate(${project.style?.northAngle ?? 0}deg)` }}>
                        <path d="M0 -10 L5 6 L0 3 L-5 6 Z" fill="#c43d3d" />
                        <text y="-1" fontSize="7" textAnchor="middle" fill="#fff" fontWeight="700">N</text>
                    </svg>
                </span>
            </div>
            {proposals.length > 0 && (
                <div className="proposal-bar">
                    <span>
                        {proposals.filter(p => p.enabled).length} von {proposals.length} erkannten Wänden ausgewählt · Klick auf eine Wand schließt sie aus
                    </span>
                    <button className="primary" onClick={applyProposals}>
                        Übernehmen
                    </button>
                    <button onClick={discardProposals}>Verwerfen</button>
                </div>
            )}
            <div className="plan-hint">
                {drawing && (
                    <span className="hint">
                        {drawFrom
                            ? typed
                                ? `Länge: ${typed} m – Enter übernimmt`
                                : 'Klicken: nächster Punkt · Länge tippen + Enter · Doppelklick/Esc/Rechtsklick: beenden · Shift: frei'
                            : tool === 'area'
                              ? 'Bereich: Umriss klicken (z. B. eine Terrasse) – geschlossene Flächen werden zu Bereichen wie Räume'
                              : 'Klicken, um eine Wand zu beginnen'}
                    </span>
                )}
                {tool === 'sketch' && (
                    <span className="hint place-hint">
                        {sketch.length === 0
                            ? 'Skizze: Umriss Punkt für Punkt klicken (z. B. am Grundriss entlang) oder ein Rechteck aufziehen'
                            : typed
                              ? `Länge: ${typed} m – Enter übernimmt`
                              : sketch.length < 3
                                ? 'Nächster Punkt · Länge tippen + Enter · Rücktaste: Punkt zurück · Esc: abbrechen'
                                : 'Startpunkt, Doppelklick, Enter oder Rechtsklick: fertig · Rücktaste: Punkt zurück'}
                        <span className="seg">
                            {(Object.keys(SHAPE_KINDS) as ShapeKind[]).map(k => (
                                <button key={k} className={sketchKind === k ? 'active' : ''} title={SHAPE_KINDS[k].hint} onClick={() => chooseSketchKind(k)}>
                                    {SHAPE_KINDS[k].label}
                                </button>
                            ))}
                        </span>
                    </span>
                )}
                {(tool === 'door' || tool === 'window') && <span className="hint">Auf eine Wand klicken, um {tool === 'door' ? 'eine Tür' : 'ein Fenster'} einzusetzen</span>}
                {tool === 'select' && <span className="hint">Klicken: auswählen · Ziehen: verschieben · Leere Fläche ziehen: Ansicht bewegen · Mausrad: Zoom</span>}
                {tool === 'place' && (
                    <span className="hint place-hint">
                        {placeAsset ? `${placeAsset.name}: tippen/klicken (Finger: ziehen, loslassen platziert) · nahe einer Wand rastet es an` : 'Objekt in der Bibliothek wählen'}
                        <button onClick={() => api().rotateSelection(90)} title="Drehen (R)">
                            ⟳ Drehen
                        </button>
                        <button className="primary" onClick={() => api().setTool('select')} title="Platzieren beenden (Esc)">
                            ✓ Fertig
                        </button>
                    </span>
                )}
                {tool === 'background' && <span className="hint">{bg ? 'Ziehen, um den Grundriss zu verschieben' : 'Zuerst rechts ein Bild laden'}</span>}
                {tool === 'calibrate' && calib.length < 2 && <span className="hint">Zwei Punkte mit bekanntem Abstand im Bild anklicken</span>}
            </div>

            {tool === 'calibrate' && calib.length === 2 && (
                <form
                    className="calib-dialog"
                    onSubmit={e => {
                        e.preventDefault();
                        const real = parseFloat(calibLen.replace(',', '.'));
                        if (!bg || !(real > 0) || calibMeasured <= 0) return;
                        const k = real / calibMeasured;
                        // scale the image around the first calibration point
                        const nx = calib[0][0] - (calib[0][0] - bg.x) * k;
                        const ny = calib[0][1] - (calib[0][1] - bg.y) * k;
                        api().updateFloor(floor.id, { background: { ...bg, scale: bg.scale * k, x: nx, y: ny, calibrated: true } });
                        setCalib([]);
                        setCalibLen('');
                        api().setTool('select');
                    }}
                >
                    <div>Gemessen im Bild: {fmt(calibMeasured)}</div>
                    <label>
                        Tatsächliche Länge (m)
                        <input autoFocus value={calibLen} onChange={e => setCalibLen(e.target.value)} placeholder="z. B. 4,20" />
                    </label>
                    <div className="row">
                        <button type="submit" disabled={!bg}>
                            Übernehmen
                        </button>
                        <button type="button" onClick={() => setCalib([])}>
                            Abbrechen
                        </button>
                    </div>
                    {!bg && <div className="warn">Kein Hintergrundbild geladen.</div>}
                </form>
            )}
        </div>
    );
}

function OpeningSymbol(props: {
    frame: WallFrame;
    u: number;
    width: number;
    type: 'door' | 'window';
    opening?: Pick<Opening, 'leaves' | 'hingeEnd' | 'swingRight'>;
    selected?: boolean;
    preview?: boolean;
    mpp: number;
}) {
    const { frame: fr, u, width, type } = props;
    const t = fr.wall.thickness;
    const c = pointOnWall(fr, u);
    const angle = (Math.atan2(fr.dir[1], fr.dir[0]) * 180) / Math.PI;
    const cls = `opening ${props.selected ? 'selected' : ''} ${props.preview ? 'preview' : ''}`;
    const double = props.opening?.leaves === 2;
    // mirror the symbol for the hinge side (along the wall) and the swing side (across it)
    const sx = props.opening?.hingeEnd ? -1 : 1;
    const sy = props.opening?.swingRight ? -1 : 1;
    /** a door leaf hinged at x = h (local), `l` long, swinging to +y */
    const leaf = (h: number, l: number, dir: 1 | -1, key: string) => (
        <g key={key}>
            <line x1={h} y1={t / 2} x2={h} y2={t / 2 + l} className="opening-line" />
            <path d={`M ${h} ${t / 2 + l} A ${l} ${l} 0 0 ${dir > 0 ? 0 : 1} ${h + dir * l} ${t / 2}`} className="opening-arc" />
        </g>
    );
    return (
        <g transform={`translate(${c[0]} ${c[1]}) rotate(${angle})`} className={cls}>
            <rect x={-width / 2} y={-t / 2} width={width} height={t} className="opening-gap" />
            {type === 'window' ? (
                <>
                    <line x1={-width / 2} y1={-t / 6} x2={width / 2} y2={-t / 6} className="opening-line" />
                    <line x1={-width / 2} y1={t / 6} x2={width / 2} y2={t / 6} className="opening-line" />
                    {double && <line x1={0} y1={-t / 2} x2={0} y2={t / 2} className="opening-line" />}
                </>
            ) : (
                <g transform={`scale(${sx} ${sy})`}>
                    {double
                        ? [leaf(-width / 2, width / 2, 1, 'l'), leaf(width / 2, width / 2, -1, 'r')]
                        : // leaf hinged at the start side, opening towards the wall's left side (+y local)
                          leaf(-width / 2, width, 1, 's')}
                </g>
            )}
        </g>
    );
}

/** Treads of a stair in the plan and the walking line with an arrow pointing upstairs. */
function StairSymbol({ o }: { o: SceneObject }) {
    const treads = useMemo(() => stairTreadOutlines(o.assetId), [o.assetId]);
    const { right, front } = objectAxes(o.rotation);
    const P = ([x, z]: [number, number]): Vec2 => [o.x + right[0] * x + front[0] * z, o.y + right[1] * x + front[1] * z];
    const centres = treads.map(t => P([t.reduce((a, q) => a + q[0], 0) / t.length, t.reduce((a, q) => a + q[1], 0) / t.length]));
    const last = centres[centres.length - 1];
    const prev = centres[centres.length - 2] ?? centres[0];
    const dir = last && prev ? Math.atan2(last[1] - prev[1], last[0] - prev[0]) : 0;
    return (
        <g className="stair-symbol">
            {treads.map((t, i) => (
                <polygon key={i} points={ptsAttr(t.map(P))} />
            ))}
            {centres.length > 1 && <polyline points={centres.map(c => c.join(',')).join(' ')} className="walk-line" />}
            {last && (
                <path
                    className="walk-arrow"
                    d="M 0 0 L -0.18 -0.08 L -0.18 0.08 Z"
                    transform={`translate(${last[0]} ${last[1]}) rotate(${(dir * 180) / Math.PI})`}
                />
            )}
        </g>
    );
}

/** Distance from p to the segment a–b. */
function segmentDistance(p: Vec2, a: Vec2, b: Vec2): number {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy || 1e-12;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

function ObjectSymbol(props: {
    poly: Vec2[];
    center: Vec2;
    rotation: number;
    depth: number;
    label: string;
    mount: string;
    /** a stair: only the outline, its treads are drawn separately */
    stair?: boolean;
    /** a sketched object: its drawn outline, no front marker */
    sketch?: boolean;
    selected?: boolean;
    preview?: boolean;
    mpp: number;
}) {
    const { front } = objectAxes(props.rotation);
    const tip = add(props.center, scale(front, props.depth / 2));
    const cls = `object mount-${props.mount} ${props.stair ? 'stair' : ''} ${props.sketch ? 'sketch' : ''} ${props.selected ? 'selected' : ''} ${props.preview ? 'preview' : ''}`;
    // label only when it fits into the footprint (in screen pixels), or when selected
    const edge = (i: number) => Math.hypot(props.poly[i + 1][0] - props.poly[i][0], props.poly[i + 1][1] - props.poly[i][1]) / props.mpp;
    // a sketch's label sits inside its outline (an L's box centre can be outside it)
    const at = props.sketch ? interiorPoint(props.poly) : props.center;
    const xs = props.poly.map(q => q[0]);
    const ys = props.poly.map(q => q[1]);
    const fits = props.sketch
        ? (Math.max(...xs) - Math.min(...xs)) / props.mpp > props.label.length * 6 + 6 && (Math.max(...ys) - Math.min(...ys)) / props.mpp > 14
        : Math.max(edge(0), edge(1)) > props.label.length * 6 + 6 && Math.min(edge(0), edge(1)) > 14;
    const showLabel = props.selected || (fits && props.mount !== 'ceiling');
    return (
        <g className={cls}>
            <polygon points={ptsAttr(props.poly)} />
            {/* front edge marker */}
            {!props.sketch && <line x1={props.center[0]} y1={props.center[1]} x2={tip[0]} y2={tip[1]} className="object-front" />}
            {showLabel && (
                <text x={at[0]} y={at[1]} fontSize={10 * props.mpp} textAnchor="middle" dominantBaseline="central">
                    {props.label}
                </text>
            )}
        </g>
    );
}

function Dimension({ a, b, mpp, offset, label }: { a: Vec2; b: Vec2; mpp: number; offset: number; label?: string }) {
    const l = dist(a, b);
    if (l < 1e-6) return null;
    const dir: Vec2 = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    const n: Vec2 = [-dir[1], dir[0]];
    const pa = add(a, scale(n, offset));
    const pb = add(b, scale(n, offset));
    const mid = scale(add(pa, pb), 0.5);
    let angle = (Math.atan2(dir[1], dir[0]) * 180) / Math.PI;
    if (angle > 90 || angle < -90) angle += 180;
    return (
        <g className="dimension">
            <line x1={pa[0]} y1={pa[1]} x2={pb[0]} y2={pb[1]} />
            <line x1={a[0]} y1={a[1]} x2={pa[0]} y2={pa[1]} />
            <line x1={b[0]} y1={b[1]} x2={pb[0]} y2={pb[1]} />
            <g transform={`translate(${mid[0]} ${mid[1]}) rotate(${angle})`}>
                <rect x={-34 * mpp} y={-9 * mpp} width={68 * mpp} height={18 * mpp} rx={3 * mpp} className="dim-bg" />
                <text fontSize={12 * mpp} textAnchor="middle" dominantBaseline="central">
                    {label ?? fmt(l)}
                </text>
            </g>
        </g>
    );
}

/** A detected wall waiting to be accepted; clicking it excludes or includes it. */
function ProposalShape({ p }: { p: WallProposal }) {
    const dx = p.b[0] - p.a[0];
    const dy = p.b[1] - p.a[1];
    const L = Math.hypot(dx, dy) || 1;
    const ux = dx / L;
    const uy = dy / L;
    const nx = (-uy * p.thickness) / 2;
    const ny = (ux * p.thickness) / 2;
    const rect = (f: number, t: number, grow = 0) => {
        const gx = (-uy * grow) / 2;
        const gy = (ux * grow) / 2;
        const A = [p.a[0] + ux * f, p.a[1] + uy * f];
        const B = [p.a[0] + ux * t, p.a[1] + uy * t];
        return [
            [A[0] + nx + gx, A[1] + ny + gy],
            [B[0] + nx + gx, B[1] + ny + gy],
            [B[0] - nx - gx, B[1] - ny - gy],
            [A[0] - nx - gx, A[1] - ny - gy],
        ]
            .map(q => q.join(','))
            .join(' ');
    };
    return (
        <g
            className={`proposal ${p.enabled ? '' : 'off'}`}
            onPointerDown={e => {
                e.stopPropagation();
                toggleProposal(p.id);
            }}
        >
            <polygon points={rect(0, L)} />
            {p.enabled && p.openings.map((o, i) => <polygon key={i} className={`proposal-${o.type}`} points={rect(o.from, o.to, 0.06)} />)}
        </g>
    );
}
