import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber';
import { OrbitControls, TransformControls } from '@react-three/drei';
import * as THREE from 'three';
import type { CadDoc, CadPrimitive, CadShape } from './types';
import { useTheme } from '../ui/theme';
import { AiPanel } from './AiPanel';
import { TransformBox, isBoxDragging } from '../view3d/TransformBox';
import { startPlaneDrag } from '../view3d/planeDrag';
import {
    HOLE_MATERIAL,
    baseGeometry,
    cloneShape,
    docToObject,
    dropToFloor,
    groupShapes,
    mirrorShapes,
    type MirrorAxis,
    newShape,
    recolorShape,
    rotateShapes,
    scaleShapes,
    selectionBox,
    setShapeMatrix,
    shapeBox,
    shapeColors,
    shapeLabel,
    ungroupShape,
} from './csg';
import type { AssetCategory, AssetMeta, Mount } from '../model/types';
import { CATEGORY_LABELS, MOUNT_LABELS } from '../ui/Library';
import { ColorField } from '../ui/Style';
import { exportGLB, prepareModel, renderThumbnail } from '../assets/importer';
import { invalidateAsset, putAssetData } from '../assets/assetStore';
import { useEditor } from '../model/store';
import { uid } from '../model/ops';

const PART_COLORS = ['#c49a6c', '#8b5e3c', '#e8e2d6', '#f5f3ee', '#3f4247', '#7d8a99', '#b23a3a', '#5f8a43', '#d9c27e', '#9aa3ad'];

interface PaletteItem {
    label: string;
    kind: CadPrimitive;
    size: [number, number, number];
    hole?: boolean;
    rotation?: [number, number, number];
}

const PALETTE: { title: string; items: PaletteItem[] }[] = [
    {
        title: 'Körper',
        items: [
            { label: 'Quader', kind: 'box', size: [0.4, 0.4, 0.4] },
            { label: 'Platte', kind: 'box', size: [1.0, 0.02, 0.6] },
            { label: 'Brett', kind: 'box', size: [0.6, 0.3, 0.02] },
            { label: 'Kantholz', kind: 'box', size: [0.05, 0.7, 0.05] },
            { label: 'Zylinder', kind: 'cylinder', size: [0.4, 0.4, 0.4] },
            { label: 'Rundstab', kind: 'cylinder', size: [0.04, 0.7, 0.04] },
            { label: 'Kugel', kind: 'sphere', size: [0.3, 0.3, 0.3] },
            { label: 'Kegel', kind: 'cone', size: [0.4, 0.4, 0.4] },
            { label: 'Keil', kind: 'wedge', size: [0.4, 0.4, 0.4] },
            { label: 'Halbzylinder', kind: 'halfCylinder', size: [0.4, 0.2, 0.4] },
        ],
    },
    {
        title: 'Bohrungen',
        items: [
            { label: 'Bohrung rund', kind: 'cylinder', size: [0.1, 0.4, 0.1], hole: true },
            { label: 'Bohrung eckig', kind: 'box', size: [0.2, 0.4, 0.2], hole: true },
            { label: 'Ausschnitt', kind: 'box', size: [0.5, 0.3, 0.5], hole: true },
            { label: 'Rundung', kind: 'halfCylinder', size: [0.2, 0.1, 0.6], hole: true },
        ],
    },
];

/** As in StackCAD: 'none' = select and resize with the box, 'translate' = arrows, 'rotate' = rings, 'free' = drag. */
type Mode = 'none' | 'translate' | 'rotate' | 'free';

export interface CadEditorProps {
    /** Asset to edit (with its CAD document), or undefined for a new piece. */
    asset?: AssetMeta;
    /** Open with the AI panel (create from a description). */
    ai?: boolean;
    onClose: () => void;
}

export function CadEditor({ asset, onClose, ai }: CadEditorProps) {
    const [aiOpen, setAiOpen] = useState(!!ai);
    const [doc, setDocState] = useState<CadDoc>(() => (asset?.cad ? structuredClone(asset.cad) : { version: 1, shapes: [] }));
    const [selected, setSelected] = useState<string[]>([]);
    const [mode, setModeState] = useState<Mode>('none');
    // the active mode clicked again switches it off (back to the box)
    const setMode = (m: Mode) => setModeState(cur => (cur === m ? 'none' : m));
    const proportional = useEditor(st => st.settings.proportional);
    const three = useRef<ThreeAccess | null>(null);
    const hitShape = useRef(false);
    const [band, setBand] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
    const bandEnded = useRef(0);
    const viewRef = useRef<HTMLDivElement>(null);
    const [name, setName] = useState(asset?.name ?? 'Eigenes Möbel');
    const [category, setCategory] = useState<AssetCategory>(asset?.category ?? 'furniture');
    const [mount, setMount] = useState<Mount>(asset?.mount ?? 'floor');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const history = useRef<{ past: CadDoc[]; future: CadDoc[] }>({ past: [], future: [] });
    const [, bump] = useState(0);
    const dirty = useRef(false);

    /** Changes the document as one undo step. */
    const setDoc = useCallback((next: CadDoc | ((d: CadDoc) => CadDoc)) => {
        setDocState(prev => {
            const value = typeof next === 'function' ? next(prev) : next;
            if (value !== prev) {
                history.current.past.push(prev);
                if (history.current.past.length > 100) history.current.past.shift();
                history.current.future = [];
                dirty.current = true;
                bump(n => n + 1);
            }
            return value;
        });
    }, []);
    const undo = useCallback(() => {
        const prev = history.current.past.pop();
        if (!prev) return;
        setDocState(cur => {
            history.current.future.push(cur);
            return prev;
        });
        bump(n => n + 1);
    }, []);
    const redo = useCallback(() => {
        const next = history.current.future.pop();
        if (!next) return;
        setDocState(cur => {
            history.current.past.push(cur);
            return next;
        });
        bump(n => n + 1);
    }, []);

    /** A drag (box handle, free move) changes the document live; the state before it is one undo step. */
    const liveStart = useRef<CadDoc | null>(null);
    const beginLive = () => {
        setDocState(cur => {
            liveStart.current = cur;
            return cur;
        });
    };
    const endLive = () => {
        setDocState(cur => {
            const before = liveStart.current;
            liveStart.current = null;
            if (before && before !== cur) {
                history.current.past.push(before);
                history.current.future = [];
                dirty.current = true;
                bump(n => n + 1);
            }
            return cur;
        });
    };
    const liveShape = (id: string, patch: Partial<CadShape>) => setDocState(d => ({ ...d, shapes: d.shapes.map(s => (s.id === id ? { ...s, ...patch } : s)) }));

    const sel = doc.shapes.filter(s => selected.includes(s.id));
    const single = sel.length === 1 ? sel[0] : null;

    const updateShape = (id: string, patch: Partial<CadShape> | ((s: CadShape) => CadShape)) =>
        setDoc(d => ({ ...d, shapes: d.shapes.map(s => (s.id === id ? (typeof patch === 'function' ? patch(s) : { ...s, ...patch }) : s)) }));

    // ---------- commands ----------
    const add = (item: PaletteItem) => {
        // place new parts next to what is there, on the work plane
        const box = new THREE.Box3();
        doc.shapes.forEach(s => box.union(shapeBox(s)));
        const x = box.isEmpty() ? 0 : box.max.x + item.size[0] / 2 + 0.1;
        const s = newShape(item.kind, item.size, {
            hole: !!item.hole,
            color: PART_COLORS[doc.shapes.filter(x => !x.hole).length % PART_COLORS.length],
            position: [Math.round(x * 100) / 100, item.size[1] / 2, 0],
            rotation: item.rotation ?? [0, 0, 0],
        });
        setDoc(d => ({ ...d, shapes: [...d.shapes, s] }));
        setSelected([s.id]);
    };
    const remove = () => {
        if (!sel.length) return;
        setDoc(d => ({ ...d, shapes: d.shapes.filter(s => !selected.includes(s.id)) }));
        setSelected([]);
    };
    const duplicate = () => {
        if (!sel.length) return;
        const copies = sel.map(s => {
            const c = cloneShape(s);
            c.position = [s.position[0] + 0.1, s.position[1], s.position[2] + 0.1];
            return c;
        });
        setDoc(d => ({ ...d, shapes: [...d.shapes, ...copies] }));
        setSelected(copies.map(c => c.id));
    };
    const group = () => {
        if (sel.length < 2) return;
        const g = groupShapes(sel);
        setDoc(d => ({ ...d, shapes: [...d.shapes.filter(s => !selected.includes(s.id)), g] }));
        setSelected([g.id]);
    };
    const ungroup = () => {
        const groups = sel.filter(s => s.kind === 'group');
        if (!groups.length) return;
        const parts = groups.flatMap(ungroupShape);
        setDoc(d => ({ ...d, shapes: [...d.shapes.filter(s => !groups.some(g => g.id === s.id)), ...parts] }));
        setSelected(parts.map(p => p.id));
    };
    const mirror = (axis: MirrorAxis) => {
        if (!sel.length) return;
        const mirrored = mirrorShapes(sel, axis);
        setDoc(d => ({ ...d, shapes: d.shapes.map(s => mirrored.find(m => m.id === s.id) ?? s) }));
    };
    const dropSelection = () => {
        if (!sel.length) return;
        setDoc(d => ({ ...d, shapes: d.shapes.map(s => (selected.includes(s.id) ? dropToFloor(s) : s)) }));
    };
    const toggleHidden = (ids: string[], hidden: boolean) => {
        setDoc(d => ({ ...d, shapes: d.shapes.map(s => (ids.includes(s.id) ? { ...s, hidden: hidden || undefined } : s)) }));
        if (hidden) setSelected(cur => cur.filter(x => !ids.includes(x)));
    };
    /** Free move: the selected parts follow the pointer over the work plane (1 cm grid, Shift: free). */
    const startFree = (id: string, clientX: number, clientY: number) => {
        const t = three.current;
        const shape = doc.shapes.find(s => s.id === id);
        if (!t || !shape) return;
        const ids = selected.includes(id) ? selected : [id];
        if (!selected.includes(id)) setSelected([id]);
        const origins = doc.shapes.filter(s => ids.includes(s.id)).map(s => ({ id: s.id, p: s.position }));
        beginLive();
        // the camera must not turn along (touch: one finger turns the view)
        if (t.controls) t.controls.enabled = false;
        startPlaneDrag({
            camera: t.camera,
            dom: t.dom,
            level: shape.position[1],
            clientX,
            clientY,
            onMove: (dx, dz, ev) => {
                const g = ev.shiftKey ? 0 : 0.01;
                const r = (v: number) => (g ? Math.round(v / g) * g : v);
                const o0 = origins.find(o => o.id === id)!;
                const sx = r(o0.p[0] + dx) - o0.p[0];
                const sz = r(o0.p[2] + dz) - o0.p[2];
                setDocState(d => ({
                    ...d,
                    shapes: d.shapes.map(s => {
                        const o = origins.find(x => x.id === s.id);
                        return o ? { ...s, position: [o.p[0] + sx, o.p[1], o.p[2] + sz] as [number, number, number] } : s;
                    }),
                }));
            },
            onEnd: () => {
                if (t.controls) t.controls.enabled = true;
                endLive();
            },
        });
    };
    /** Selection frame: dragging with the left button on empty space selects what lies inside (Shift: adds). */
    const startBand = (e: React.PointerEvent) => {
        const t = three.current;
        if (!t || e.button !== 0 || e.pointerType === 'touch') return;
        const rect = t.dom.getBoundingClientRect();
        const x0 = e.clientX - rect.left;
        const y0 = e.clientY - rect.top;
        const additive = e.shiftKey;
        let cur = { x0, y0, x1: x0, y1: y0 };
        const move = (ev: PointerEvent) => {
            cur = { x0, y0, x1: ev.clientX - rect.left, y1: ev.clientY - rect.top };
            setBand(cur);
        };
        const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            setBand(null);
            const [minX, maxX] = [Math.min(cur.x0, cur.x1), Math.max(cur.x0, cur.x1)];
            const [minY, maxY] = [Math.min(cur.y0, cur.y1), Math.max(cur.y0, cur.y1)];
            if (maxX - minX < 5 && maxY - minY < 5) return;
            bandEnded.current = performance.now();
            const inside = docRef.current.shapes
                .filter(s => !s.hidden)
                .filter(s => {
                    const b = shapeBox(s);
                    for (let i = 0; i < 8; i++) {
                        const v = new THREE.Vector3(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).project(t.camera);
                        if (v.z > 1) continue;
                        const sx = ((v.x + 1) / 2) * rect.width;
                        const sy = ((1 - v.y) / 2) * rect.height;
                        if (sx >= minX && sx <= maxX && sy >= minY && sy <= maxY) return true;
                    }
                    return false;
                })
                .map(s => s.id);
            setSelected(prev => (additive ? [...new Set([...prev, ...inside])] : inside));
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
    };
    const docRef = useRef(doc);
    docRef.current = doc;

    const toggleHole = () => sel.forEach(s => updateShape(s.id, { hole: !s.hole }));

    // ---------- keyboard ----------
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if ((e.target as HTMLElement)?.closest?.('input, textarea, select')) return;
            const mod = e.ctrlKey || e.metaKey;
            const k = e.key.toLowerCase();
            let handled = true;
            if (mod && k === 'z') e.shiftKey ? redo() : undo();
            else if (mod && k === 'y') redo();
            else if (mod && k === 'g') e.shiftKey ? ungroup() : group();
            else if (mod && k === 'd') duplicate();
            else if (!mod && k === 'm') mirror(e.shiftKey ? 'z' : 'x');
            else if (mod && k === 'a') setSelected(doc.shapes.map(s => s.id));
            else if (!mod && (e.key === 'Delete' || e.key === 'Backspace')) remove();
            else if (!mod && k === 'h') toggleHole();
            else if (!mod && k === 't') setMode('translate');
            else if (!mod && k === 'r') setMode('rotate');
            else if (!mod && k === 'f') setMode('free');
            else if (!mod && k === 'b') setModeState('none');
            else if (!mod && k === 'd') dropSelection();
            else if (e.key === 'Escape') setSelected([]);
            else handled = false;
            if (handled) {
                e.preventDefault();
                e.stopPropagation();
            }
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    });

    // ---------- saving ----------
    const save = async () => {
        setError(null);
        const obj = docToObject(doc);
        if (!obj) {
            setError('Es gibt noch keinen Körper – nur Bohrungen lassen sich nicht speichern.');
            return;
        }
        setBusy(true);
        try {
            const prepared = prepareModel(obj, { unit: 'm', zUp: false, rotateY: 0, scale: 1 });
            const id = asset?.id ?? uid('a');
            const data = await exportGLB(prepared.object);
            await putAssetData(id, data);
            const meta: AssetMeta = {
                id,
                name: name.trim() || 'Eigenes Möbel',
                category,
                mount,
                size: [prepared.size.x, prepared.size.y, prepared.size.z],
                thumbnail: renderThumbnail(prepared.object),
                bytes: data.byteLength,
                cad: doc,
            };
            const st = useEditor.getState();
            st.addAsset(meta);
            invalidateAsset(id);
            if (!asset) st.startPlacing(id);
            dirty.current = false;
            onClose();
        } catch (e) {
            setError(`Speichern fehlgeschlagen: ${String((e as Error)?.message ?? e)}`);
        } finally {
            setBusy(false);
        }
    };
    const cancel = () => {
        if (dirty.current && !confirm('Änderungen verwerfen?')) return;
        onClose();
    };

    const total = useMemo(() => {
        const box = new THREE.Box3();
        doc.shapes.filter(s => !s.hole).forEach(s => box.union(shapeBox(s)));
        return box.isEmpty() ? null : box.getSize(new THREE.Vector3());
    }, [doc]);

    return (
        <div className="modal-backdrop cad-backdrop">
            <div className="modal cad-editor">
                <header className="cad-toolbar">
                    <h2>Möbel bauen</h2>
                    <div className="group">
                        <button onClick={undo} disabled={!history.current.past.length} title="Rückgängig (Strg+Z)">
                            ↶
                        </button>
                        <button onClick={redo} disabled={!history.current.future.length} title="Wiederholen (Strg+Y)">
                            ↷
                        </button>
                    </div>
                    <div className="group" title="Ohne aktiven Modus: markieren und an der Box ziehen">
                        {(['translate', 'rotate', 'free'] as Mode[]).map(m => (
                            <button
                                key={m}
                                className={mode === m ? 'active' : ''}
                                onClick={() => setMode(m)}
                                title={{ translate: 'Verschieben mit Achsen-Pfeilen (T) – nochmals klicken: aus', rotate: 'Drehen mit Dreh-Ringen (R) – nochmals klicken: aus', free: 'Frei verschieben durch Ziehen am Teil (F) – nochmals klicken: aus', none: '' }[m]}
                            >
                                {{ translate: '↔ Pos', rotate: '⟳ Rot', free: '✋ Frei', none: '' }[m]}
                            </button>
                        ))}
                        <button className={proportional ? 'active' : ''} onClick={() => useEditor.getState().updateSettings({ proportional: !proportional })} title="Proportional skalieren: alle Richtungen gleichmäßig (an/aus)">
                            ⤢ Prop.
                        </button>
                    </div>
                    <div className="group">
                        <button onClick={() => setSelected(doc.shapes.map(s => s.id))} disabled={!doc.shapes.length} title="Alles auswählen (Strg+A)">
                            Alle
                        </button>
                        <button onClick={group} disabled={sel.length < 2} title="Gruppieren (Strg+G) – Körper werden vereint, Bohrungen ausgeschnitten">
                            ⊞ Gruppieren
                        </button>
                        <button onClick={ungroup} disabled={!sel.some(s => s.kind === 'group')} title="Gruppierung lösen (Strg+Umschalt+G)">
                            ⊟ Lösen
                        </button>
                        <button onClick={() => mirror('x')} disabled={!sel.length} title="Spiegeln links/rechts (M)">
                            ⇋ Spiegeln
                        </button>
                        <button onClick={() => mirror('z')} disabled={!sel.length} title="Spiegeln vorne/hinten (Umschalt+M)">
                            ⇵
                        </button>
                        <button onClick={dropSelection} disabled={!sel.length} title="Auf den Boden absetzen (D)">
                            ⏬
                        </button>
                        <button onClick={duplicate} disabled={!sel.length} title="Duplizieren (Strg+D)">
                            ⧉
                        </button>
                        <button onClick={remove} disabled={!sel.length} className="danger" title="Löschen (Entf)">
                            🗑
                        </button>
                    </div>
                    <div className="group">
                        <button className={aiOpen ? 'active' : ''} onClick={() => setAiOpen(v => !v)} title="Objekt per KI (ChatGPT oder Gemini) aus einer Beschreibung erzeugen oder ändern">
                            ✨ KI
                        </button>
                    </div>
                    <div className="spacer" />
                    <button onClick={cancel} disabled={busy}>
                        Abbrechen
                    </button>
                    <button className="primary" onClick={save} disabled={busy || !doc.shapes.length}>
                        {busy ? 'Speichere …' : asset ? 'Speichern' : 'In Bibliothek speichern'}
                    </button>
                </header>
                {error && <div className="error">{error}</div>}
                <div className="cad-body">
                    <aside className="cad-palette">
                        {PALETTE.map(sec => (
                            <div key={sec.title}>
                                <h3>{sec.title}</h3>
                                <div className="cad-palette-grid">
                                    {sec.items.map(it => (
                                        <button key={it.label} className={`cad-tool ${it.hole ? 'hole' : ''}`} onClick={() => add(it)}>
                                            <ShapeIcon kind={it.kind} hole={!!it.hole} />
                                            <span>{it.label}</span>
                                        </button>
                                    ))}
                                </div>
                            </div>
                        ))}
                        <div className="hint-small">
                            <b>Linke Maustaste:</b> markieren (Umschalt: mehrere), auf leerer Fläche ziehen = Auswahlrahmen, an der Box ziehen = Größe.
                            <b> Rechte Maustaste:</b> Ansicht drehen, <b>Mitte:</b> verschieben, <b>Rad:</b> zoomen. Mehrere Teile <b>gruppieren</b>: Körper
                            werden vereint, Bohrungen herausgeschnitten. Raster 1 cm.
                        </div>
                    </aside>
                    <div
                        className="cad-view"
                        ref={viewRef}
                        onContextMenu={e => e.preventDefault()}
                        onPointerDown={e => {
                            // the canvas handlers (parts, box) ran first: only empty space starts a selection frame
                            const onPart = hitShape.current;
                            hitShape.current = false;
                            if (!onPart && !isBoxDragging() && (e.target as HTMLElement).tagName === 'CANVAS') startBand(e);
                        }}
                    >
                        {aiOpen && (
                            <AiPanel
                                doc={doc}
                                onClose={() => setAiOpen(false)}
                                onResult={(next, design) => {
                                    setDoc(next);
                                    setSelected([]);
                                    // a new piece takes the AI's name and kind; an edited one keeps its own
                                    if (!asset) {
                                        setName(design.name);
                                        setCategory(design.category);
                                        setMount(design.mount);
                                    }
                                }}
                            />
                        )}
                        {band && (
                            <div
                                className="select-band"
                                style={{ left: Math.min(band.x0, band.x1), top: Math.min(band.y0, band.y1), width: Math.abs(band.x1 - band.x0), height: Math.abs(band.y1 - band.y0) }}
                            />
                        )}
                        <Canvas
                            shadows
                            camera={{ position: [1.6, 1.3, 2.0], fov: 40, near: 0.01, far: 100 }}
                            onPointerMissed={() => performance.now() - bandEnded.current > 80 && setSelected([])}
                        >
                            <GrabThree target={three} />
                            <ThemedBackground light="#eef1f5" dark="#1a1d23" />
                            <hemisphereLight args={['#ffffff', '#a59d8e', 1.6]} />
                            <directionalLight position={[3, 6, 4]} intensity={1.5} castShadow shadow-mapSize={[1024, 1024]} />
                            <Workplane />
                            {doc.shapes
                                .filter(s => !s.hidden)
                                .map(s => (
                                    <ShapeMesh
                                        key={s.id}
                                        shape={s}
                                        selected={selected.includes(s.id)}
                                        single={single?.id === s.id}
                                        mode={mode}
                                        onSelect={(e: ThreeEvent<MouseEvent>) => {
                                            e.stopPropagation();
                                            setSelected(cur => (e.shiftKey ? (cur.includes(s.id) ? cur.filter(x => x !== s.id) : [...cur, s.id]) : mode === 'free' && cur.includes(s.id) ? cur : [s.id]));
                                        }}
                                        onPointerDown={(e: ThreeEvent<PointerEvent>) => {
                                            hitShape.current = true;
                                            if (mode !== 'free' || e.button !== 0 || e.shiftKey) return;
                                            e.stopPropagation();
                                            startFree(s.id, e.nativeEvent.clientX, e.nativeEvent.clientY);
                                        }}
                                        onTransformEnd={m => updateShape(s.id, cur => setShapeMatrix(cur, m))}
                                    />
                                ))}
                            {sel.length > 1 && sel.every(x => !x.hidden) && (mode === 'none' || mode === 'free') && (
                                <SelectionBox
                                    shapes={sel}
                                    proportional={proportional}
                                    onStart={beginLive}
                                    onChange={changed => setDocState(d => ({ ...d, shapes: d.shapes.map(x => changed.find(c => c.id === x.id) ?? x) }))}
                                    onEnd={endLive}
                                />
                            )}
                            {single && !single.hidden && (mode === 'none' || mode === 'free') && (
                                <ShapeBox shape={single} proportional={proportional} onStart={beginLive} onChange={patch => liveShape(single.id, patch)} onEnd={endLive} />
                            )}
                            <OrbitControls
                                makeDefault
                                target={[0, 0.3, 0]}
                                maxPolarAngle={Math.PI / 2 - 0.02}
                                mouseButtons={{ LEFT: undefined, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE }}
                            />
                        </Canvas>
                        <div className="cad-status">
                            {total ? `Gesamt: ${cm(total.x)} × ${cm(total.y)} × ${cm(total.z)} cm (B × H × T)` : 'Leere Arbeitsfläche – links eine Form wählen'}
                        </div>
                    </div>
                    <aside className="cad-props">
                        <label className="field">
                            <span>Name</span>
                            <input value={name} onChange={e => setName(e.target.value)} />
                        </label>
                        <label className="field">
                            <span>Kategorie</span>
                            <select value={category} onChange={e => setCategory(e.target.value as AssetCategory)}>
                                {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                                    <option key={k} value={k}>
                                        {v}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <label className="field">
                            <span>Befestigung</span>
                            <select value={mount} onChange={e => setMount(e.target.value as Mount)}>
                                {Object.entries(MOUNT_LABELS).map(([k, v]) => (
                                    <option key={k} value={k}>
                                        {v}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <hr />
                        {single ? (
                            <ShapeProps shape={single} onChange={(patch, step = true) => (step ? updateShape(single.id, patch) : setDocState(d => ({ ...d, shapes: d.shapes.map(s => (s.id === single.id ? { ...s, ...patch } : s)) })))} />
                        ) : sel.length > 1 ? (
                            <SelectionProps
                                shapes={sel}
                                onChange={changed => setDoc(d => ({ ...d, shapes: d.shapes.map(x => changed.find(c => c.id === x.id) ?? x) }))}
                                onGroup={group}
                            />
                        ) : (
                            <div className="hint-small">Nichts ausgewählt.</div>
                        )}
                        <PartList
                            shapes={doc.shapes}
                            selected={selected}
                            onSelect={(id, add) => setSelected(cur => (add ? (cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id]) : [id]))}
                            onHide={toggleHidden}
                        />
                    </aside>
                </div>
            </div>
        </div>
    );
}

const cm = (m: number) => (Math.round(m * 1000) / 10).toLocaleString('de-DE');

function ThemedBackground({ light, dark }: { light: string; dark: string }) {
    const isDark = useTheme(s => s.dark);
    return <color attach="background" args={[isDark ? dark : light]} />;
}

function Workplane() {
    const dark = useTheme(s => s.dark);
    return (
        <group key={dark ? 'd' : 'l'}>
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.001, 0]} receiveShadow>
                <planeGeometry args={[6, 6]} />
                <meshStandardMaterial color={dark ? '#262a31' : '#f8f9fb'} roughness={1} />
            </mesh>
            {/* 10 cm grid with 1 m lines */}
            <gridHelper args={[6, 60, dark ? '#3a404b' : '#c9ced6', dark ? '#2e333c' : '#e1e4e9']} position={[0, 0, 0]} />
            <gridHelper args={[6, 6, dark ? '#5a6372' : '#9aa3b0', dark ? '#5a6372' : '#9aa3b0']} position={[0, 0.0005, 0]} />
        </group>
    );
}

function ShapeMesh(props: {
    shape: CadShape;
    selected: boolean;
    single: boolean;
    mode: Mode;
    onSelect: (e: ThreeEvent<MouseEvent>) => void;
    onPointerDown: (e: ThreeEvent<PointerEvent>) => void;
    onTransformEnd: (m: THREE.Matrix4) => void;
}) {
    const { shape: s } = props;
    const [mesh, setMesh] = useState<THREE.Mesh | null>(null);
    const base = useMemo(() => baseGeometry(s), [s]);
    const D2R = Math.PI / 180;
    const scale = s.kind === 'group' ? s.size.map((v, i) => v / ((s.baseSize ?? s.size)[i] || 1)) : s.size;
    const material = s.hole ? HOLE_MATERIAL : base?.materials.length === 1 ? base.materials[0] : base?.materials;
    const edges = useMemo(() => (base && props.selected ? new THREE.EdgesGeometry(base.geometry, 30) : null), [base, props.selected]);
    useEffect(() => () => edges?.dispose(), [edges]);
    if (!base) return null;
    return (
        <>
            <mesh
                ref={setMesh}
                geometry={base.geometry}
                material={material}
                position={s.position}
                rotation={[s.rotation[0] * D2R, s.rotation[1] * D2R, s.rotation[2] * D2R]}
                scale={scale as [number, number, number]}
                castShadow={!s.hole}
                receiveShadow
                onClick={props.onSelect}
                onPointerDown={props.onPointerDown}
            >
                {edges && (
                    <lineSegments geometry={edges} raycast={() => null}>
                        <lineBasicMaterial color={s.hole ? '#c43d3d' : '#3b74e8'} />
                    </lineSegments>
                )}
            </mesh>
            {props.single && mesh && (props.mode === 'translate' || props.mode === 'rotate') && (
                <TransformControls
                    object={mesh}
                    mode={props.mode}
                    size={0.7}
                    translationSnap={0.01}
                    rotationSnap={Math.PI / 12}
                    onMouseUp={() => {
                        mesh.updateMatrix();
                        props.onTransformEnd(mesh.matrix.clone());
                    }}
                />
            )}
        </>
    );
}

/** Gives the editor access to the camera and canvas (for free moving and the selection frame). */
function GrabThree({ target }: { target: React.MutableRefObject<ThreeAccess | null> }) {
    const camera = useThree(s => s.camera);
    const gl = useThree(s => s.gl);
    const controls = useThree(s => s.controls) as unknown as { enabled: boolean } | null;
    target.current = { camera, dom: gl.domElement, controls };
    return null;
}

interface ThreeAccess {
    camera: THREE.Camera;
    dom: HTMLCanvasElement;
    controls: { enabled: boolean } | null;
}

/** The transformation box on the selected part: unit primitives scaled by their size, groups by size / base size. */
function ShapeBox(props: { shape: CadShape; proportional: boolean; onStart: () => void; onChange: (patch: Partial<CadShape>) => void; onEnd: () => void }) {
    const s = props.shape;
    const base = s.kind === 'group' ? (s.baseSize ?? s.size) : ([1, 1, 1] as [number, number, number]);
    const quaternion = useMemo(
        () => new THREE.Quaternion().setFromEuler(new THREE.Euler(...(s.rotation.map(a => (a * Math.PI) / 180) as [number, number, number]))),
        [s.rotation],
    );
    const scale = s.size.map((v, i) => v / (base[i] || 1)) as [number, number, number];
    return (
        <TransformBox
            position={s.position}
            quaternion={quaternion}
            scale={scale}
            min={[-base[0] / 2, -base[1] / 2, -base[2] / 2]}
            max={[base[0] / 2, base[1] / 2, base[2] / 2]}
            grid={0.01}
            proportional={props.proportional}
            onStart={props.onStart}
            onChange={t => {
                const r = (v: number) => Math.round(v * 1e6) / 1e6;
                props.onChange({
                    position: t.position.map(r) as [number, number, number],
                    size: t.scale.map((v, i) => r(v * base[i])) as [number, number, number],
                });
            }}
            onEnd={props.onEnd}
        />
    );
}

/** Colour of a group or a selection: shows the common colour; picking one colours all solid parts. */
function GroupColor({ shapes, onChange }: { shapes: CadShape[]; onChange: (color: string) => void }) {
    const colors = shapeColors(shapes);
    if (!colors.length) return null;
    return (
        <>
            <ColorField label={colors.length > 1 ? `Farbe (${colors.length} verschiedene)` : 'Farbe'} value={colors.length === 1 ? colors[0] : undefined} fallback={colors[0]} swatches={PART_COLORS} onChange={c => c && onChange(c)} />
            {colors.length > 1 && <div className="hint-small">Eine Farbe wählen färbt alle Teile gleich.</div>}
        </>
    );
}

/** Box handles around several parts: they scale and move together, like one object. */
function SelectionBox(props: { shapes: CadShape[]; proportional: boolean; onStart: () => void; onChange: (shapes: CadShape[]) => void; onEnd: () => void }) {
    const box = selectionBox(props.shapes);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    // while dragging, the box keeps the size it started with; the drag's scale applies to the parts as they were
    const drag = useRef<{ shapes: CadShape[]; center: THREE.Vector3; size: THREE.Vector3; k: [number, number, number]; pos: THREE.Vector3 } | null>(null);
    const [, rerender] = useState(0);
    const d = drag.current;
    const base = d ? d.size : size;
    const half = [base.x / 2, base.y / 2, base.z / 2] as [number, number, number];
    const identity = useMemo(() => new THREE.Quaternion(), []);
    return (
        <TransformBox
            position={(d ? d.pos : center).toArray() as [number, number, number]}
            quaternion={identity}
            scale={d ? d.k : [1, 1, 1]}
            min={[-half[0], -half[1], -half[2]]}
            max={half}
            grid={0.01}
            proportional={props.proportional}
            onStart={() => {
                drag.current = { shapes: props.shapes, center, size, k: [1, 1, 1], pos: center.clone() };
                props.onStart();
            }}
            onChange={t => {
                const g = drag.current;
                if (!g) return;
                g.k = t.scale.map(v => Math.max(0.01, v)) as [number, number, number];
                g.pos = new THREE.Vector3(...t.position);
                props.onChange(scaleShapes(g.shapes, g.center, g.pos, g.k));
                rerender(n => n + 1);
            }}
            onEnd={() => {
                drag.current = null;
                rerender(n => n + 1);
                props.onEnd();
            }}
        />
    );
}

/** Several parts selected: size, position, turn and colour of the whole, as if they were one object. */
function SelectionProps({ shapes, onChange, onGroup }: { shapes: CadShape[]; onChange: (shapes: CadShape[]) => void; onGroup: () => void }) {
    const box = selectionBox(shapes);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const [turn, setTurn] = useState(90);
    const num = (label: string, value: number, set: (v: number) => void, unit: string, step = 1) => (
        <label className="field compact">
            <span>{label}</span>
            <span className="input-unit">
                <input
                    type="number"
                    step={step}
                    value={Math.round(value * 10) / 10}
                    onChange={e => {
                        const v = parseFloat(e.target.value);
                        if (Number.isFinite(v)) set(v);
                    }}
                />
                <em>{unit}</em>
            </span>
        </label>
    );
    /** New size on one axis; the bottom stays where it is, the rest around the centre. */
    const resize = (axis: 0 | 1 | 2, cmValue: number) => {
        const v = Math.max(0.1, cmValue) / 100;
        const cur = size.getComponent(axis);
        if (cur <= 0) return;
        const k: [number, number, number] = [1, 1, 1];
        k[axis] = v / cur;
        const to = center.clone();
        if (axis === 1) to.y = box.min.y + v / 2;
        onChange(scaleShapes(shapes, center, to, k));
    };
    const move = (axis: 0 | 1 | 2, delta: number) => {
        const to = center.clone();
        to.setComponent(axis, to.getComponent(axis) + delta);
        onChange(scaleShapes(shapes, center, to, [1, 1, 1]));
    };
    const allHoles = shapes.every(s => s.hole);
    const noHoles = shapes.every(s => !s.hole);
    return (
        <>
            <h3>{shapes.length} Teile ausgewählt</h3>
            <div className="hint-small">Wird wie ein einzelnes Objekt bearbeitet – Maße und Position beziehen sich auf den gemeinsamen Umriss.</div>
            <div className="row">
                <button className={noHoles ? 'active' : ''} onClick={() => onChange(shapes.map(s => ({ ...s, hole: false })))}>
                    Körper
                </button>
                <button className={allHoles ? 'active' : ''} onClick={() => onChange(shapes.map(s => ({ ...s, hole: true })))} title="H">
                    Bohrung
                </button>
            </div>
            {!allHoles && <GroupColor shapes={shapes} onChange={c => onChange(shapes.map(s => recolorShape(s, c)))} />}
            <h3>Größe</h3>
            {num('Breite', size.x * 100, v => resize(0, v), 'cm')}
            {num('Höhe', size.y * 100, v => resize(1, v), 'cm')}
            {num('Tiefe', size.z * 100, v => resize(2, v), 'cm')}
            <h3>Position</h3>
            {num('X (links/rechts)', center.x * 100, v => move(0, v / 100 - center.x), 'cm')}
            {num('Über Boden', box.min.y * 100, v => move(1, v / 100 - box.min.y), 'cm')}
            {num('Z (vorne/hinten)', center.z * 100, v => move(2, v / 100 - center.z), 'cm')}
            <button onClick={() => move(1, -box.min.y)}>Auf Arbeitsfläche legen</button>
            <h3>Drehung</h3>
            <div className="row">
                <button onClick={() => onChange(rotateShapes(shapes, center, turn))} title="Gegen den Uhrzeigersinn (von oben)">
                    ↺
                </button>
                <span className="input-unit">
                    <input type="number" step={15} value={turn} style={{ width: 60 }} onChange={e => setTurn(Number(e.target.value) || 0)} />
                    <em>°</em>
                </span>
                <button onClick={() => onChange(rotateShapes(shapes, center, -turn))} title="Im Uhrzeigersinn (von oben)">
                    ↻
                </button>
            </div>
            <button onClick={onGroup}>⊞ Gruppieren</button>
        </>
    );
}

/** All parts, with an eye to hide them while working (StackCAD's object list). */
function PartList(props: { shapes: CadShape[]; selected: string[]; onSelect: (id: string, add: boolean) => void; onHide: (ids: string[], hidden: boolean) => void }) {
    if (!props.shapes.length) return null;
    const anyVisible = props.shapes.some(s => !s.hidden);
    return (
        <div className="part-list">
            <h3>
                Teile ({props.shapes.length})
                <button className="small link" onClick={() => props.onHide(props.shapes.map(s => s.id), anyVisible)} title="Alle aus- bzw. einblenden">
                    {anyVisible ? 'alle ausblenden' : 'alle einblenden'}
                </button>
            </h3>
            {props.shapes.map(s => (
                <div key={s.id} className={`part-row ${props.selected.includes(s.id) ? 'selected' : ''} ${s.hidden ? 'hidden' : ''}`}>
                    <button className="eye" onClick={() => props.onHide([s.id], !s.hidden)} title={s.hidden ? 'Einblenden' : 'Ausblenden'}>
                        {s.hidden ? '◌' : '👁'}
                    </button>
                    <span className="swatch-dot" style={{ background: s.hole ? 'transparent' : s.color, borderStyle: s.hole ? 'dashed' : 'solid' }} />
                    <button className="part-name" onClick={e => !s.hidden && props.onSelect(s.id, e.shiftKey)}>
                        {shapeLabel(s)}
                    </button>
                </div>
            ))}
            <div className="hint-small">Ausblenden ist nur eine Arbeitshilfe – gespeichert werden alle Teile.</div>
        </div>
    );
}

function ShapeProps({ shape: s, onChange }: { shape: CadShape; onChange: (patch: Partial<CadShape>, step?: boolean) => void }) {
    const num = (label: string, value: number, set: (v: number) => void, unit: string, step = 1) => (
        <label className="field compact">
            <span>{label}</span>
            <span className="input-unit">
                <input
                    type="number"
                    step={step}
                    value={Math.round(value * 10) / 10}
                    onChange={e => {
                        const v = parseFloat(e.target.value);
                        if (Number.isFinite(v)) set(v);
                    }}
                />
                <em>{unit}</em>
            </span>
        </label>
    );
    const vec = (v: [number, number, number], i: number, x: number): [number, number, number] => {
        const c = [...v] as [number, number, number];
        c[i] = x;
        return c;
    };
    const box = shapeBox(s);
    return (
        <>
            <h3>{shapeLabel(s)}</h3>
            <label className="field">
                <span>Bezeichnung</span>
                <input value={s.name ?? ''} placeholder={shapeLabel(s)} onChange={e => onChange({ name: e.target.value || undefined })} />
            </label>
            <div className="row">
                <button className={!s.hole ? 'active' : ''} onClick={() => onChange({ hole: false })}>
                    Körper
                </button>
                <button className={s.hole ? 'active' : ''} onClick={() => onChange({ hole: true })} title="H">
                    Bohrung
                </button>
            </div>
            {!s.hole && s.kind !== 'group' && <ColorField label="Farbe" value={s.color} fallback={s.color} swatches={PART_COLORS} onChange={c => c && onChange({ color: c })} />}
            {s.kind === 'group' && !s.hole && <GroupColor shapes={[s]} onChange={c => onChange(recolorShape(s, c))} />}
            <h3>Größe</h3>
            {num('Breite', s.size[0] * 100, v => onChange({ size: vec(s.size, 0, Math.max(0.001, v / 100)) }), 'cm')}
            {num('Höhe', s.size[1] * 100, v => onChange({ size: vec(s.size, 1, Math.max(0.001, v / 100)) }), 'cm')}
            {num('Tiefe', s.size[2] * 100, v => onChange({ size: vec(s.size, 2, Math.max(0.001, v / 100)) }), 'cm')}
            <h3>Position</h3>
            {num('X (links/rechts)', s.position[0] * 100, v => onChange({ position: vec(s.position, 0, v / 100) }), 'cm')}
            {num('Über Boden', box.min.y * 100, v => onChange({ position: vec(s.position, 1, s.position[1] + v / 100 - box.min.y) }), 'cm')}
            {num('Z (vorne/hinten)', s.position[2] * 100, v => onChange({ position: vec(s.position, 2, v / 100) }), 'cm')}
            <button onClick={() => onChange(dropToFloor(s))}>Auf Arbeitsfläche legen</button>
            <h3>Drehung</h3>
            {(['X', 'Y', 'Z'] as const).map((a, i) => num(a, s.rotation[i], v => onChange({ rotation: vec(s.rotation, i, v) }), '°', 15))}
        </>
    );
}

/** Tiny icons for the palette. */
function ShapeIcon({ kind, hole }: { kind: CadPrimitive; hole: boolean }) {
    const fill = hole ? 'none' : '#c49a6c';
    const stroke = hole ? '#6b7280' : '#8b5e3c';
    const dash = hole ? '3 2' : undefined;
    const common = { fill, stroke, strokeWidth: 1.5, strokeDasharray: dash };
    switch (kind) {
        case 'box':
            return (
                <svg viewBox="0 0 32 32">
                    <path d="M6 11 L16 6 L26 11 L26 23 L16 28 L6 23 Z M6 11 L16 16 L26 11 M16 16 L16 28" {...common} />
                </svg>
            );
        case 'cylinder':
            return (
                <svg viewBox="0 0 32 32">
                    <path d="M7 9 C7 5 25 5 25 9 L25 23 C25 27 7 27 7 23 Z M7 9 C7 13 25 13 25 9" {...common} />
                </svg>
            );
        case 'sphere':
            return (
                <svg viewBox="0 0 32 32">
                    <circle cx="16" cy="16" r="10" {...common} />
                </svg>
            );
        case 'cone':
            return (
                <svg viewBox="0 0 32 32">
                    <path d="M16 5 L26 24 C26 28 6 28 6 24 Z" {...common} />
                </svg>
            );
        case 'wedge':
            return (
                <svg viewBox="0 0 32 32">
                    <path d="M6 24 L6 10 L18 6 L26 20 L26 24 Z M6 10 L26 24" {...common} />
                </svg>
            );
        case 'halfCylinder':
            return (
                <svg viewBox="0 0 32 32">
                    <path d="M5 22 C5 8 27 8 27 22 Z" {...common} />
                </svg>
            );
    }
}
