import { EmojiInput } from './EmojiPicker';
import { gunzip, isGzip } from '../assets/gzip';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { setExtraSubscriptions, useConnection } from '../iobroker/connect';
import { deleteNode, readHistory, reloadPlan, restoreVersion, setPlan, updateNode, updatePage, usePlan, usePlanLoader, type PlanVersion, type Selection } from './planStore';
import { menuItemIds } from '../model/behaviors';
import { PROBLEM_GROUPS } from '../model/health';
import {
    ALL_ADAPTERS,
    devicesUnder,
    linkRoute,
    emptyPage,
    freeSpot,
    linkStatus,
    newLinkId,
    newNode,
    NODE_KINDS,
    pageBounds,
    pageStates,
    PLAN_CELL,
    widgetCells,
    widgetNodeSize,
    problemDeviceId,
    uncoveredProblems,
    reportsProblems,
    unraidWidgetInstance,
    suggestPage,
    type NodeState,
    type PlanContext,
    type PlanNode,
    type PlanNodeKind,
    type PlanPage,
    type SystemPlan,
    adminInstanceUrl,
    planLinkUrl,
    type LinkRoute,
    type LinkSide,
    type PlanLink,
    parsePlan,
} from '../model/systemPlan';
import type { MenuItem } from '../model/types';
import { StateIdField } from './Datapoints';
import { useEditor } from '../model/store';
import { ackProblems, hideProblemsForGood, openProblems, useHealth } from './Health';
import { ItemProps } from './MenuDesigner';
import { MENU_CELL, MenuItemView, useItemVisible } from './ObjectMenu';
import { MENU_KINDS } from './MenuDesigner';

/**
 * The system plan in the system status window: pages with hosts, adapters,
 * devices, device groups and widgets, connected by lines. It can be edited
 * right in the view; it is stored as its own file in ioBroker's file storage
 * (else in the browser), so all screens show the same plan without touching
 * the project.
 */


function usePlanContext(): PlanContext {
    // the plan shows every problem, also those not reported ("only what the plan covers")
    const all = useHealth(s => s.all);
    const sources = useHealth(s => s.sources);
    const instances = useHealth(s => s.instances);
    const values = useConnection(s => s.values);
    const connected = useConnection(s => s.connected);
    const problems = useMemo(() => openProblems(all), [all]);
    return { problems, sources, instances, values, connected };
}

const STATUS_TEXT: Record<string, string> = { ok: 'ok', warn: 'Warnung', error: 'Störung', unknown: 'unbekannt', blocked: 'abhängig', none: '' };

export function SystemPlanView() {
    usePlanLoader();
    const plan = usePlan(s => s.plan);
    const loaded = usePlan(s => s.loaded);
    const readError = usePlan(s => s.readError);
    const pageId = usePlan(s => s.pageId);
    const editing = usePlan(s => s.editing);
    const selected = usePlan(s => s.selected);
    const ctx = usePlanContext();
    // with "only what the plan covers" the problems outside the plan are left out on purpose: no notice
    const planOnly = useEditor(s => !!s.project.style?.health?.planOnly);
    const page = plan?.pages.find(p => p.id === pageId) ?? plan?.pages[0] ?? null;
    const states = useMemo(() => (page ? pageStates(page, ctx) : {}), [page, ctx.problems, ctx.sources, ctx.instances, ctx.values, ctx.connected]); // eslint-disable-line react-hooks/exhaustive-deps
    // the plan's own datapoints (widgets, reachability) are watched while it is open
    const planIds = useMemo(
        () => [...new Set((plan?.pages ?? []).flatMap(p => p.nodes.flatMap(n => [n.stateId ?? '', ...(n.item ? menuItemIds(n.item) : [])])).filter(Boolean))].sort().join('\n'),
        [plan],
    );
    useEffect(() => {
        setExtraSubscriptions(planIds ? planIds.split('\n') : [], 'plan');
        return () => setExtraSubscriptions([], 'plan');
    }, [planIds]);

    if (!loaded)
        return (
            <div className="plan-empty">
                {readError ? (
                    <>
                        <div className="plan-empty-mark">⏳</div>
                        <p>Der Systemplan kann gerade nicht gelesen werden.</p>
                        <p className="muted">vis-3d versucht es alle paar Sekunden erneut (z. B. während der Adapter neu startet). Der gespeicherte Plan bleibt dabei unverändert.</p>
                    </>
                ) : (
                    'Lade Systemplan …'
                )}
            </div>
        );

    const addPage = (suggest: boolean) => {
        const n = (plan?.pages.length ?? 0) + 1;
        const p = suggest ? suggestPage(ctx, n === 1 ? 'System' : `Seite ${n}`) : emptyPage(n === 1 ? 'System' : `Seite ${n}`);
        setPlan(pl => ({ ...pl, pages: [...pl.pages, p] }));
        usePlan.setState({ pageId: p.id, selected: null, editing: !suggest || usePlan.getState().editing });
    };

    if (!plan?.pages.length)
        return (
            <div className="plan-empty">
                <div className="plan-empty-mark">🗺</div>
                <p>Noch kein Systemplan angelegt.</p>
                <p className="muted">Der Vorschlag setzt ioBroker, alle Adapter und je Adapter mit Geräten die Instanz und ihre Gerätegruppe ein – danach lässt sich alles verschieben, verbinden und ergänzen.</p>
                <div className="row">
                    <button className="primary" onClick={() => addPage(true)}>
                        ✨ Vorschlag erzeugen
                    </button>
                    <button onClick={() => addPage(false)}>Leere Seite</button>
                </div>
                <div className="row">
                    <VersionPicker />
                    <PlanFromFile />
                </div>
            </div>
        );

    return (
        <div className={`plan-view${editing ? ' editing' : ''}`}>
            <div className="plan-toolbar">
                <div className="plan-tabs" role="tablist">
                    {plan.pages.map(p => (
                        <button
                            key={p.id}
                            role="tab"
                            aria-selected={p.id === page?.id}
                            className={p.id === page?.id ? 'active' : ''}
                            onClick={() => usePlan.setState({ pageId: p.id, selected: null })}
                        >
                            {p.title}
                        </button>
                    ))}
                    {editing && (
                        <button onClick={() => addPage(false)} title="Neue Seite">
                            ＋ Seite
                        </button>
                    )}
                </div>
                <span className="spacer" />
                {editing && page && <EditTools page={page} ctx={ctx} />}
                {editing && <VersionPicker />}
                {editing && <PlanFromFile compact />}
                <button
                    className={editing ? 'primary' : ''}
                    onClick={async () => {
                        // the newest stored plan first: another screen may have changed it
                        if (!editing) await reloadPlan();
                        usePlan.setState({ editing: !editing, selected: null });
                    }}
                >
                    {editing ? '✓ Fertig' : '✎ Bearbeiten'}
                </button>
            </div>
            {page && !planOnly && <UncoveredBar plan={plan} page={page} problems={ctx.problems} />}
            <div className="plan-body">
                {page && <PlanCanvas page={page} states={states} editing={editing} selected={selected} />}
                {editing && page && selected && <PlanProps page={page} selected={selected} ctx={ctx} />}
                {!editing && page && selected?.type === 'node' && <NodeDetails node={page.nodes.find(n => n.id === selected.id)} state={states[selected.id]} />}
            </div>
        </div>
    );
}

/**
 * Problems no node of the plan shows: named above the plan, with a button
 * that adds a device node for each (on the shown page).
 */
function UncoveredBar({ plan, page, problems }: { plan: SystemPlan; page: PlanPage; problems: PlanContext['problems'] }) {
    const list = uncoveredProblems(plan, problems);
    if (!list.length) return null;
    const add = () => {
        const seen = new Set<string>();
        const start = freeSpot(page);
        const w = NODE_KINDS.device.w;
        const nodes: PlanNode[] = [];
        for (const p of list) {
            const deviceId = p.kind === 'adapter' ? undefined : problemDeviceId(p);
            const at = { x: 1 + (nodes.length % 5) * (w + 2), y: start.y + Math.floor(nodes.length / 5) * (NODE_KINDS.device.h + 2) };
            if (p.kind === 'adapter') {
                const instance = p.key.split(':')[1];
                if (seen.has(instance)) continue;
                seen.add(instance);
                nodes.push(newNode('adapter', at, { instance, label: p.title }));
            } else if (deviceId && !seen.has(deviceId)) {
                seen.add(deviceId);
                nodes.push(newNode('device', at, { deviceId, label: p.title }));
            }
        }
        if (!nodes.length) return;
        updatePage(page.id, pg => ({ ...pg, nodes: [...pg.nodes, ...nodes] }));
    };
    // Device-Watcher entries name a device but no datapoint: they cannot become a node
    const addable = list.some(p => p.kind === 'adapter' || problemDeviceId(p));
    const names = list.map(p => p.title);
    return (
        <div className="plan-uncovered">
            <span>
                ⚠ {list.length} {list.length === 1 ? 'Problem gehört' : 'Probleme gehören'} zu keinem Knoten im Plan:{' '}
                <b>{names.slice(0, 4).join(', ')}</b>
                {names.length > 4 ? ` und ${names.length - 4} weitere` : ''}
            </span>
            {addable && (
                <button onClick={add} title="Für jedes einen Geräte- bzw. Adapter-Knoten unten auf dieser Seite anlegen">
                    ＋ Als Knoten hinzufügen
                </button>
            )}
        </div>
    );
}

function EditTools({ page, ctx }: { page: PlanPage; ctx: PlanContext }) {
    const add = (kind: PlanNodeKind) => {
        const extra: Partial<PlanNode> =
            kind === 'widget'
                ? { item: { id: newLinkId(), kind: 'value', label: 'Wert', x: 0, y: 0, w: 1, h: 1 } }
                : kind === 'adapter'
                  ? { instance: ALL_ADAPTERS, label: 'Alle Adapter' }
                  : kind === 'label'
                    ? { label: 'Beschriftung' }
                    : { label: NODE_KINDS[kind].label };
        const n = newNode(kind, freeSpot(page), extra);
        updatePage(page.id, p => ({ ...p, nodes: [...p.nodes, n] }));
        usePlan.setState({ selected: { type: 'node', id: n.id } });
    };
    return (
        <div className="plan-tools">
            <input
                className="plan-title"
                value={page.title}
                aria-label="Seitenname"
                onChange={e => updatePage(page.id, p => ({ ...p, title: e.target.value }))}
            />
            <select value="" onChange={e => e.target.value && add(e.target.value as PlanNodeKind)} aria-label="Knoten hinzufügen">
                <option value="">＋ Hinzufügen …</option>
                {(Object.keys(NODE_KINDS) as PlanNodeKind[]).map(k => (
                    <option key={k} value={k}>
                        {NODE_KINDS[k].icon} {NODE_KINDS[k].label}
                    </option>
                ))}
            </select>
            <button
                onClick={() => {
                    if (page.nodes.length && !confirm(`Die Seite „${page.title}“ durch den Vorschlag ersetzen?`)) return;
                    const s = suggestPage(ctx, page.title);
                    updatePage(page.id, p => ({ ...p, nodes: s.nodes, links: s.links }));
                }}
                title="Seite neu aus den erkannten Adaptern und Geräten füllen"
            >
                ✨ Vorschlag
            </button>
            <button
                className="danger"
                onClick={() => {
                    if (!confirm(`Seite „${page.title}“ löschen?`)) return;
                    setPlan(pl => ({ ...pl, pages: pl.pages.filter(p => p.id !== page.id) }));
                    usePlan.setState({ pageId: null, selected: null });
                }}
                title="Diese Seite löschen"
            >
                🗑
            </button>
        </div>
    );
}

type Drag =
    | { mode: 'move' | 'size'; id: string; px: number; py: number; start: PlanNode; moved: boolean }
    | { mode: 'link'; from: string; x: number; y: number }
    | { mode: 'bend'; ids: string[]; axis: 'x' | 'y' };

function PlanCanvas({ page, states, editing, selected }: { page: PlanPage; states: Record<string, NodeState>; editing: boolean; selected: Selection }) {
    const wrap = useRef<HTMLDivElement>(null);
    const [avail, setAvail] = useState(800);
    const [drag, setDrag] = useState<Drag | null>(null);
    useEffect(() => {
        const el = wrap.current;
        if (!el) return;
        // the width without the scroll bar's room (reserved with scrollbar-gutter, so it does not change when the bar comes and goes)
        const measure = () => setAvail(w => (Math.abs(w - el.clientWidth) > 1 ? el.clientWidth : w));
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        measure();
        return () => ro.disconnect();
    }, []);
    const bounds = pageBounds(page);
    const contentW = (bounds.w + 1) * PLAN_CELL;
    // the view fits the page into the window; editing works at full size
    const scale = editing ? 1 : Math.min(1, Math.max(0.4, (avail - 16) / Math.max(contentW, 1)));
    const width = Math.max(contentW + (editing ? 12 * PLAN_CELL : 0), editing ? avail : 0);
    const height = (bounds.h + (editing ? 8 : 1)) * PLAN_CELL;
    const byId = new Map(page.nodes.map(n => [n.id, n]));
    const box = (n: PlanNode) => ({ x: n.x * PLAN_CELL, y: n.y * PLAN_CELL, w: n.w * PLAN_CELL, h: n.h * PLAN_CELL });
    const center = (n: PlanNode) => ({ x: (n.x + n.w / 2) * PLAN_CELL, y: (n.y + n.h / 2) * PLAN_CELL });

    const toCanvas = (e: { clientX: number; clientY: number }) => {
        const r = wrap.current!.querySelector('.plan-canvas')!.getBoundingClientRect();
        return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
    };

    const startNode = (e: ReactPointerEvent, n: PlanNode, mode: 'move' | 'size') => {
        if (!editing) return;
        e.stopPropagation();
        e.preventDefault();
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        usePlan.setState({ selected: { type: 'node', id: n.id } });
        setDrag({ mode, id: n.id, px: e.clientX, py: e.clientY, start: n, moved: false });
    };
    const startLink = (e: ReactPointerEvent, n: PlanNode) => {
        e.stopPropagation();
        e.preventDefault();
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        const p = toCanvas(e);
        setDrag({ mode: 'link', from: n.id, x: p.x, y: p.y });
    };
    const onMove = (e: ReactPointerEvent) => {
        if (!drag) return;
        if (drag.mode === 'bend') {
            // the bent part of a line: on half cells
            const p = toCanvas(e);
            const bend = Math.round(((drag.axis === 'x' ? p.x : p.y) / PLAN_CELL) * 2) / 2;
            updatePage(page.id, pg => ({ ...pg, links: pg.links.map(x => (drag.ids.includes(x.id) && x.bend !== bend ? { ...x, bend } : x)) }));
            return;
        }
        if (drag.mode === 'link') {
            const p = toCanvas(e);
            setDrag({ ...drag, x: p.x, y: p.y });
            return;
        }
        const dx = Math.round((e.clientX - drag.px) / scale / PLAN_CELL);
        const dy = Math.round((e.clientY - drag.py) / scale / PLAN_CELL);
        if (!dx && !dy && !drag.moved) return;
        const s = drag.start;
        if (drag.mode === 'move') updateNode(page.id, s.id, { x: Math.max(0, s.x + dx), y: Math.max(0, s.y + dy) });
        else updateNode(page.id, s.id, { w: Math.max(3, s.w + dx), h: Math.max(2, s.h + dy) });
        if (!drag.moved) setDrag({ ...drag, moved: true });
    };
    const onUp = (e: ReactPointerEvent) => {
        if (drag?.mode === 'link') {
            const target = (document.elementsFromPoint(e.clientX, e.clientY) as HTMLElement[]).map(el => el.closest?.('[data-node-id]')).find(Boolean) as HTMLElement | undefined;
            const to = target?.dataset.nodeId;
            if (to && to !== drag.from && !page.links.some(l => l.from === drag.from && l.to === to)) {
                const link = { id: newLinkId(), from: drag.from, to };
                updatePage(page.id, p => ({ ...p, links: [...p.links, link] }));
                usePlan.setState({ selected: { type: 'link', id: link.id } });
            }
        }
        setDrag(null);
    };

    const fromNode = drag?.mode === 'link' ? byId.get(drag.from) : undefined;

    return (
        <div className="plan-scroll" ref={wrap} onPointerDown={() => usePlan.setState({ selected: null })}>
            <div className="plan-sizer" style={{ width: width * scale, height: height * scale }}>
                <div
                    className="plan-canvas"
                    style={{ width, height, transform: `scale(${scale})`, backgroundSize: editing ? `${PLAN_CELL}px ${PLAN_CELL}px` : undefined }}
                    onPointerMove={onMove}
                    onPointerUp={onUp}
                    onPointerCancel={() => setDrag(null)}
                >
                    <svg className="plan-links" width={width} height={height}>
                        <defs>
                            {['ok', 'warn', 'broken', 'blocked'].map(s => (
                                <marker key={s} id={`plan-arrow-${s}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                                    <path d="M0,0 L10,5 L0,10 z" className={`plan-arrow ${s}`} />
                                </marker>
                            ))}
                        </defs>
                        {page.links.map(l => {
                            const a = byId.get(l.from);
                            const b = byId.get(l.to);
                            if (!a || !b) return null;
                            const shape = linkRoute(box(a), box(b), PLAN_CELL, l);
                            const points = shape.points.map(p => `${p.x},${p.y}`).join(' ');
                            const st = linkStatus(l, states);
                            const sel = selected?.type === 'link' && selected.id === l.id;
                            return (
                                <g key={l.id} className={`plan-link ${st}${sel ? ' selected' : ''}`}>
                                    <polyline points={points} markerEnd={`url(#plan-arrow-${st})`} />
                                    {editing && (
                                        <polyline
                                            className="plan-link-hit"
                                            points={points}
                                            onPointerDown={e => {
                                                e.stopPropagation();
                                                usePlan.setState({ selected: { type: 'link', id: l.id } });
                                            }}
                                        />
                                    )}
                                </g>
                            );
                        })}
                        {/* the selected line's handle on top of all lines (they can share a trunk) */}
                        {editing &&
                            selected?.type === 'link' &&
                            (() => {
                                const l = page.links.find(x => x.id === selected.id);
                                const a = l && byId.get(l.from);
                                const b = l && byId.get(l.to);
                                if (!l || !a || !b) return null;
                                const shape = linkRoute(box(a), box(b), PLAN_CELL, l);
                                if (!shape.bend) return null;
                                const bend = shape.bend;
                                return (
                                    <circle
                                        className={`plan-bend ${bend.axis}`}
                                        cx={bend.handle.x}
                                        cy={bend.handle.y}
                                        r={7}
                                        onPointerDown={e => {
                                            e.stopPropagation();
                                            e.preventDefault();
                                            (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
                                            // a tree's trunk: the lines of the same node sharing it move along
                                            const tree = (x: PlanLink) => !x.route && !x.fromSide && !x.toSide;
                                            const ids = tree(l)
                                                ? page.links
                                                      .filter(x => x.from === l.from && tree(x))
                                                      .filter(x => {
                                                          const xb = byId.get(x.to);
                                                          const sh = xb && linkRoute(box(a), box(xb), PLAN_CELL, x);
                                                          return !!sh?.bend && sh.bend.axis === bend.axis && Math.abs(sh.bend.value - bend.value) < 0.5;
                                                      })
                                                      .map(x => x.id)
                                                : [l.id];
                                            setDrag({ mode: 'bend', ids: ids.includes(l.id) ? ids : [l.id], axis: bend.axis });
                                        }}
                                    >
                                        <title>Knick verschieben</title>
                                    </circle>
                                );
                            })()}
                        {fromNode && drag?.mode === 'link' && (
                            <line className="plan-link-draft" x1={center(fromNode).x} y1={center(fromNode).y} x2={drag.x} y2={drag.y} />
                        )}
                    </svg>
                    {page.nodes.map(n => (
                        <PlanNodeView
                            key={n.id}
                            node={n}
                            state={states[n.id]}
                            editing={editing}
                            selected={selected?.type === 'node' && selected.id === n.id}
                            onMoveStart={e => startNode(e, n, 'move')}
                            onSizeStart={e => startNode(e, n, 'size')}
                            onLinkStart={e => startLink(e, n)}
                        />
                    ))}
                </div>
            </div>
        </div>
    );
}

/** A widget node; hidden in the view while its visibility datapoint says so (dimmed while editing). */
function WidgetNode({
    n,
    editing,
    cls,
    style,
    select,
    children,
}: {
    n: PlanNode;
    editing: boolean;
    cls: string;
    style: CSSProperties;
    select: (e: ReactPointerEvent) => void;
    children: ReactNode;
}) {
    const visible = useItemVisible(n.item);
    // the widget as large as the node: a tall node shows the thermostat's ring, a wide one more of a tile
    const cells = widgetCells(n, MENU_CELL);
    const item = useMemo(() => (n.item ? { ...n.item, w: cells.w, h: cells.h } : undefined), [n.item, cells.w, cells.h]);
    if (!visible && !editing) return null;
    return (
        <div
            className={`${cls}${visible ? '' : ' hidden-by-state'}`}
            style={style}
            data-node-id={n.id}
            onPointerDown={editing ? select : e => e.stopPropagation()}
            title={visible ? undefined : 'Zurzeit ausgeblendet (Sichtbarkeits-Datenpunkt)'}
        >
            {item ? <MenuItemView item={item} live={!editing} /> : null}
            {editing && <div className="plan-node-cover" />}
            <NodeLink node={n} editing={editing} />
            {children}
        </div>
    );
}

/** Opens a node's link in a new tab (not while editing the plan). */
function NodeLink({ node: n, editing }: { node: PlanNode; editing: boolean }) {
    const url = planLinkUrl(n.url);
    if (!url) return null;
    return (
        <a
            className="plan-node-link"
            href={editing ? undefined : url}
            target="_blank"
            rel="noopener noreferrer"
            title={editing ? `Link: ${url}` : `Öffnen: ${url}`}
            onPointerDown={e => !editing && e.stopPropagation()}
            onClick={e => editing && e.preventDefault()}
        >
            🔗
        </a>
    );
}

function PlanNodeView({
    node: n,
    state,
    editing,
    selected,
    onMoveStart,
    onSizeStart,
    onLinkStart,
}: {
    node: PlanNode;
    state: NodeState | undefined;
    editing: boolean;
    selected: boolean;
    onMoveStart: (e: ReactPointerEvent) => void;
    onSizeStart: (e: ReactPointerEvent) => void;
    onLinkStart: (e: ReactPointerEvent) => void;
}) {
    const st = state?.status ?? 'none';
    const style = { left: n.x * PLAN_CELL, top: n.y * PLAN_CELL, width: n.w * PLAN_CELL, height: n.h * PLAN_CELL };
    const planOnly = useEditor(s => !!s.project.style?.health?.planOnly);
    const cls = `plan-node kind-${n.kind} st-${st}${selected ? ' selected' : ''}`;
    const select = (e: ReactPointerEvent) => {
        e.stopPropagation();
        if (editing) onMoveStart(e);
        else if (n.kind !== 'widget' && n.kind !== 'label') usePlan.setState({ selected: { type: 'node', id: n.id } });
    };
    const handles = editing && (
        <>
            <span className="plan-handle size" onPointerDown={onSizeStart} title="Größe ändern" />
            <span className="plan-handle link" onPointerDown={onLinkStart} title="Zu einem anderen Knoten ziehen, um zu verbinden" />
        </>
    );
    if (n.kind === 'widget')
        return (
            <WidgetNode n={n} editing={editing} cls={cls} style={style} select={select}>
                {handles}
            </WidgetNode>
        );
    if (n.kind === 'label')
        return (
            <div className={cls} style={style} data-node-id={n.id} onPointerDown={select}>
                <span className="plan-label-text">
                    {n.icon && `${n.icon} `}
                    {n.label}
                </span>
                <NodeLink node={n} editing={editing} />
                {handles}
            </div>
        );
    return (
        <div
            className={cls}
            style={style}
            data-node-id={n.id}
            onPointerDown={select}
            title={state?.cause ? `Hängt an „${state.cause}“, das gestört ist` : STATUS_TEXT[st]}
        >
            <span className="plan-node-head">
                <span className="plan-dot" aria-label={STATUS_TEXT[st]} />
                {n.icon && <span className="plan-node-icon">{n.icon}</span>}
                <span className="plan-node-label">{n.label || NODE_KINDS[n.kind].label}</span>
                {state && state.problems.length > 0 && <span className="plan-node-count">⚠ {state.problems.length}</span>}
                {n.noReport && planOnly && (
                    <span className="plan-node-mute" title="Wird im Systemstatus nicht gemeldet">
                        🔕
                    </span>
                )}
                <NodeLink node={n} editing={editing} />
            </span>
            <span className="plan-node-text">{st === 'blocked' ? `über ${state!.cause} · ${state!.text}` : state?.text}</span>
            {handles}
        </div>
    );
}

/** View mode: what a tapped node reports. */
function NodeDetails({ node, state }: { node: PlanNode | undefined; state: NodeState | undefined }) {
    if (!node || !state) return null;
    return (
        <aside className="plan-side" onPointerDown={e => e.stopPropagation()}>
            <header>
                <b>
                    {node.icon} {node.label || NODE_KINDS[node.kind].label}
                </b>
                <button onClick={() => usePlan.setState({ selected: null })} aria-label="Schließen">
                    ✕
                </button>
            </header>
            <div className={`plan-side-status st-${state.status}`}>
                <span className="plan-dot" /> {STATUS_TEXT[state.status]} · {state.text}
            </div>
            {state.cause && <div className="hint-small">Hängt an „{state.cause}“, das gestört ist – vermutlich liegt die Ursache dort.</div>}
            {planLinkUrl(node.url) && (
                <a className="plan-side-link button" href={planLinkUrl(node.url)!} target="_blank" rel="noopener noreferrer">
                    🔗 {linkLabel(node.url)} öffnen
                </a>
            )}
            {state.problems.length > 0 && (
                <>
                    {state.problems.length > 1 && (
                        <button onClick={() => void ackProblems(state.problems.map(p => p.key))}>✓ Alle {state.problems.length} quittieren</button>
                    )}
                    <div className="plan-side-list">
                        {state.problems.map(p => (
                            <div key={p.key} className={`health-item ${p.kind}`}>
                                <span className="health-title">
                                    {PROBLEM_GROUPS.find(g => g.kind === p.kind)?.icon} {p.title}
                                </span>
                                <button className="health-ack" onClick={() => void ackProblems([p.key])}>
                                    ✓ Quittieren
                                </button>
                                <button className="health-hide" onClick={() => void hideProblemsForGood([p])} title="Für immer ausblenden: diese Meldung nie mehr anzeigen (auf keinem Gerät)" aria-label="Für immer ausblenden">
                                    🚫
                                </button>
                                <span className="health-detail">
                                    {p.detail}
                                    {p.room && ` · ${p.room}`}
                                </span>
                            </div>
                        ))}
                    </div>
                </>
            )}
        </aside>
    );
}

const SIDES: { value: LinkSide | ''; label: string }[] = [
    { value: '', label: 'automatisch' },
    { value: 'top', label: 'oben' },
    { value: 'bottom', label: 'unten' },
    { value: 'left', label: 'links' },
    { value: 'right', label: 'rechts' },
];

/** How a line runs: automatic, angled or straight; the sides it leaves and enters; its bend. */
function LinkLineFields({ page, link: l }: { page: PlanPage; link: PlanLink }) {
    const set = (patch: Partial<PlanLink>) =>
        updatePage(page.id, p => ({
            ...p,
            links: p.links.map(x => {
                if (x.id !== l.id) return x;
                const next = { ...x, ...patch };
                for (const k of Object.keys(patch) as (keyof PlanLink)[]) if (next[k] === undefined || next[k] === '') delete next[k];
                return next;
            }),
        }));
    return (
        <>
            <label className="field">
                <span>Linienführung</span>
                <select value={l.route ?? 'auto'} onChange={e => set({ route: e.target.value === 'auto' ? undefined : (e.target.value as LinkRoute), bend: undefined })}>
                    <option value="auto">Automatisch</option>
                    <option value="angled">Abgewinkelt</option>
                    <option value="straight">Gerade</option>
                </select>
            </label>
            <label className="field">
                <span>Anschluss Start</span>
                <select value={l.fromSide ?? ''} onChange={e => set({ fromSide: (e.target.value || undefined) as LinkSide | undefined, bend: undefined })}>
                    {SIDES.map(o => (
                        <option key={o.value} value={o.value}>
                            {o.label}
                        </option>
                    ))}
                </select>
            </label>
            <label className="field">
                <span>Anschluss Ziel</span>
                <select value={l.toSide ?? ''} onChange={e => set({ toSide: (e.target.value || undefined) as LinkSide | undefined, bend: undefined })}>
                    {SIDES.map(o => (
                        <option key={o.value} value={o.value}>
                            {o.label}
                        </option>
                    ))}
                </select>
            </label>
            <div className="hint-small">
                Den Knick einer Linie am runden Griff verschieben (bei ausgewählter Verbindung). Automatisch: Knoten, die eingerückt unter oder rechts neben dem
                Ausgangsknoten stehen, hängen wie ein Baum an einem gemeinsamen Strang.
            </div>
            {(l.bend !== undefined || l.route || l.fromSide || l.toSide) && (
                <div className="row">
                    {l.bend !== undefined && <button onClick={() => set({ bend: undefined })}>Knick zurücksetzen</button>}
                    <button onClick={() => set({ route: undefined, fromSide: undefined, toSide: undefined, bend: undefined })}>Alles automatisch</button>
                </div>
            )}
        </>
    );
}

const fmtTime = (ts: number) =>
    new Date(ts).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });

/** A plan from a file: system-plan.json (e.g. from an ioBroker backup) or a vis-3d export. */
function PlanFromFile({ compact = false }: { compact?: boolean }) {
    const pick = () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,.gz,application/json,application/gzip';
        input.onchange = async () => {
            const file = input.files?.[0];
            if (!file) return;
            try {
                const buf = await file.arrayBuffer();
                const text = new TextDecoder().decode(isGzip(buf) ? await gunzip(buf) : buf);
                // the plan itself, or a project export with the plan in it
                const plan = parsePlan(text) ?? parsePlan(JSON.stringify((JSON.parse(text) as { systemPlan?: unknown }).systemPlan ?? null));
                if (!plan?.pages.length) return alert('In der Datei steht kein Systemplan.');
                const pages = plan.pages.map(p => `${p.title} (${p.nodes.length} Knoten)`).join(', ');
                if (!confirm(`Systemplan aus „${file.name}“ übernehmen?\n\nSeiten: ${pages}\n\nDer jetzige Plan wird ersetzt und vorher gesichert („Frühere Stände“).`)) return;
                await restoreVersion({ ts: Date.now(), reason: 'Import', plan });
            } catch (e) {
                alert(`Datei nicht lesbar: ${String((e as Error).message ?? e)}`);
            }
        };
        input.click();
    };
    return (
        <button onClick={pick} title="Systemplan aus einer Datei übernehmen: system-plan.json (z. B. aus einem ioBroker-Backup) oder ein vis-3d-Export">
            📂{compact ? '' : ' Aus Datei …'}
        </button>
    );
}

/** Earlier versions of the plan (kept automatically), one of them back. */
function VersionPicker() {
    const [list, setList] = useState<PlanVersion[] | null>(null);
    useEffect(() => {
        void readHistory().then(setList);
    }, []);
    if (!list?.length) return null;
    return (
        <select
            className="plan-versions"
            value=""
            title="Frühere Stände des Systemplans (automatisch gesichert: alle paar Stunden und immer, bevor eine Seite verschwindet)"
            onFocus={() => void readHistory().then(setList)}
            onChange={async e => {
                const v = list[Number(e.target.value)];
                if (!v) return;
                const pages = v.plan.pages.map(p => p.title).join(', ');
                if (!confirm(`Den Systemplan auf den Stand vom ${fmtTime(v.ts)} zurücksetzen?\n\nSeiten: ${pages}\n\nDer jetzige Stand wird vorher gesichert und lässt sich genauso zurückholen.`)) return;
                await restoreVersion(v);
                setList(await readHistory());
            }}
        >
            <option value="">🕘 Frühere Stände …</option>
            {list.map((v, k) => (
                <option key={v.ts} value={k}>
                    {fmtTime(v.ts)} · {v.plan.pages.length} {v.plan.pages.length === 1 ? 'Seite' : 'Seiten'} ({v.plan.pages.map(p => p.title).join(', ')}) – {v.reason}
                </option>
            ))}
        </select>
    );
}

/** Edit mode: properties of the selected node or line. */
function PlanProps({ page, selected, ctx }: { page: PlanPage; selected: NonNullable<Selection>; ctx: PlanContext }) {
    const datapoints = useHealth(s => s.datapoints);
    if (selected.type === 'link') {
        const l = page.links.find(x => x.id === selected.id);
        if (!l) return null;
        const name = (id: string) => {
            const n = page.nodes.find(x => x.id === id);
            return n ? n.label || NODE_KINDS[n.kind].label : '?';
        };
        return (
            <aside className="plan-side" onPointerDown={e => e.stopPropagation()}>
                <header>
                    <b>Verbindung</b>
                </header>
                <div className="hint-small">
                    „{name(l.from)}“ → „{name(l.to)}“. Fällt der erste aus, wird der zweite grau dargestellt (die Ursache liegt dann beim ersten).
                </div>
                <LinkLineFields page={page} link={l} />
                <div className="row">
                    <button onClick={() => updatePage(page.id, p => ({ ...p, links: p.links.map(x => (x.id === l.id ? { ...x, from: x.to, to: x.from } : x)) }))}>
                        ⇄ Richtung umkehren
                    </button>
                    <button
                        className="danger"
                        onClick={() => {
                            updatePage(page.id, p => ({ ...p, links: p.links.filter(x => x.id !== l.id) }));
                            usePlan.setState({ selected: null });
                        }}
                    >
                        Löschen
                    </button>
                </div>
            </aside>
        );
    }
    const n = page.nodes.find(x => x.id === selected.id);
    if (!n) return null;
    const set = (patch: Partial<PlanNode>) => updateNode(page.id, n.id, patch);
    const duplicate = () => {
        const copy = { ...structuredClone(n), id: newNode(n.kind, { x: 0, y: 0 }).id, x: n.x + 1, y: n.y + n.h + 1 };
        updatePage(page.id, p => ({ ...p, nodes: [...p.nodes, copy] }));
        usePlan.setState({ selected: { type: 'node', id: copy.id } });
    };
    if (n.kind === 'widget' && n.item) {
        return (
            <aside className="plan-side" onPointerDown={e => e.stopPropagation()}>
                <header>
                    <b>Widget</b>
                </header>
                <div className="hint-small">
                    Wird wie ein {widgetCells(n, MENU_CELL).w}×{widgetCells(n, MENU_CELL).h}-Widget im Menü gezeigt – die Größe folgt dem Knoten (Ecke ziehen).
                </div>
                <LinkField node={n} onChange={set} />
                {reportsProblems(n) && (
                    <>
                        <div className="hint-small">
                            Das Unraid-Widget steht im Plan für seinen Server: Probleme von {unraidWidgetInstance(n)} (Array, Platten, Paritätsprüfung, Warnungen,
                            Verbindung, Adapter) gehören zu diesem Knoten – er wird gelb bzw. rot, was an ihm hängt grau.
                        </div>
                        <ReportField node={n} onChange={set} />
                        <NotifyField node={n} onChange={set} />
                    </>
                )}
                <ItemProps
                    item={n.item}
                    onChange={(patch: Partial<MenuItem>) => {
                        // another kind: the node takes that widget's usual size (as when it is added to a menu)
                        const k = patch.kind && patch.kind !== n.item!.kind ? MENU_KINDS[patch.kind] : null;
                        set({ item: { ...n.item!, ...patch }, ...(k ? widgetNodeSize(Math.min(k.w, 4), Math.min(k.h, 4), MENU_CELL) : {}) });
                    }}
                    onDelete={() => deleteNode(page.id, n.id)}
                    onDuplicate={duplicate}
                />
            </aside>
        );
    }
    return (
        <aside className="plan-side" onPointerDown={e => e.stopPropagation()}>
            <header>
                <b>
                    {NODE_KINDS[n.kind].icon} {NODE_KINDS[n.kind].label}
                </b>
            </header>
            <label className="field compact">
                <span>Beschriftung</span>
                <input value={n.label ?? ''} onChange={e => set({ label: e.target.value })} />
            </label>
            <label className="field compact">
                <span>Symbol</span>
                <EmojiInput value={n.icon} suggest={['🖥️', '💻', '📡', '🛜', '🔌', '📶', '🗄️', '☁️', '🏠', '💡', '📷', '🔊', '🤖', '⚙️']} onChange={icon => set({ icon })} />
            </label>
            {n.kind === 'host' && (
                <>
                    <StateIdField label="Erreichbar (leer = Verbindung zu ioBroker)" value={n.stateId} roleHint="indicator.reachable" onChange={stateId => set({ stateId: stateId || undefined })} />
                    <label className="field check">
                        <input type="checkbox" checked={!!n.invert} onChange={e => set({ invert: e.target.checked || undefined })} />
                        <span>Wert „wahr“ bedeutet Störung</span>
                    </label>
                    <div className="hint-small">Z. B. ping-Adapter (`ping.0.…`), die Verbindung eines Gateways oder `system.host.….alive`.</div>
                </>
            )}
            {n.kind === 'adapter' && <AdapterField node={n} ctx={ctx} onChange={set} />}
            {n.kind === 'group' && <GroupField node={n} ctx={ctx} onChange={set} />}
            {n.kind === 'device' && <DeviceField node={n} ctx={ctx} datapoints={datapoints} onChange={set} />}
            <LinkField node={n} onChange={set} />
            {reportsProblems(n) && <ReportField node={n} onChange={set} />}
            {(reportsProblems(n) || (n.kind === 'host' && n.stateId)) && <NotifyField node={n} onChange={set} />}
            <div className="row">
                <button onClick={duplicate}>Duplizieren</button>
                <button className="danger" onClick={() => deleteNode(page.id, n.id)}>
                    Löschen
                </button>
            </div>
            <div className="hint-small">Ziehen verschiebt, die Ecke unten rechts ändert die Größe, der Punkt rechts zieht eine Verbindung zu einem anderen Knoten.</div>
        </aside>
    );
}

/** "web interface" for a link to an address, the host otherwise. */
function linkLabel(raw: string | undefined): string {
    const url = planLinkUrl(raw);
    if (!url) return 'Link';
    try {
        return new URL(url).host;
    } catch {
        return 'Link';
    }
}

/** A link opened from the node (web interface of a device, the adapter's admin page …). */
function LinkField({ node: n, onChange }: { node: PlanNode; onChange: (p: Partial<PlanNode>) => void }) {
    const bad = !!n.url?.trim() && !planLinkUrl(n.url);
    return (
        <>
            <label className="field compact">
                <span>Link</span>
                <input value={n.url ?? ''} placeholder="z. B. http://192.168.1.20" onChange={e => onChange({ url: e.target.value || undefined })} />
            </label>
            {n.kind === 'adapter' && n.instance && n.instance !== ALL_ADAPTERS && !n.url && (
                <button className="plan-link-suggest" onClick={() => onChange({ url: adminInstanceUrl(n.instance!) })} title="Die Einstellungen der Instanz im ioBroker-Admin (Port 8081)">
                    ⚙️ Admin-Seite der Instanz eintragen
                </button>
            )}
            <div className={bad ? 'warn' : 'hint-small'}>
                {bad ? 'Keine gültige Web-Adresse (http/https).' : 'In der Ansicht öffnet 🔗 am Knoten den Link in einem neuen Tab – z. B. das Webinterface eines Geräts.'}
            </div>
        </>
    );
}

/** "Report in the system status": counts with "only what the plan covers". */
function ReportField({ node: n, onChange }: { node: PlanNode; onChange: (p: Partial<PlanNode>) => void }) {
    const planOnly = useEditor(s => !!s.project.style?.health?.planOnly);
    return (
        <>
            <label className="field check">
                <input type="checkbox" checked={!n.noReport} onChange={e => onChange({ noReport: e.target.checked ? undefined : true })} />
                <span>Im Systemstatus melden</span>
            </label>
            <div className="hint-small">
                {planOnly
                    ? 'Probleme dieses Knotens erscheinen in der Liste, am Statusknopf und als ⚠ in 3D. Ohne Haken zeigt nur der Plan sie an.'
                    : 'Wirkt, wenn unter Stil → Systemstatus „Nur melden, was im Systemplan eingerichtet ist“ an ist.'}
            </div>
        </>
    );
}

/** "Notify": problems of this node become notifications (default on). */
function NotifyField({ node: n, onChange }: { node: PlanNode; onChange: (p: Partial<PlanNode>) => void }) {
    const on = useEditor(s => s.project.style?.health?.notify !== false);
    return (
        <>
            <label className="field check">
                <input type="checkbox" checked={!n.noNotify} onChange={e => onChange({ noNotify: e.target.checked ? undefined : true })} />
                <span>Benachrichtigen 🔔</span>
            </label>
            <div className="hint-small">
                {on
                    ? 'Neue Probleme dieses Knotens kommen als Benachrichtigung. Ohne Haken erscheinen sie nur im Systemstatus.'
                    : 'Wirkt, wenn unter Stil → Systemstatus „Neue Probleme als Benachrichtigung“ an ist.'}
            </div>
        </>
    );
}

function AdapterField({ node: n, ctx, onChange }: { node: PlanNode; ctx: PlanContext; onChange: (p: Partial<PlanNode>) => void }) {
    const list = [...ctx.instances].sort((a, b) => a.id.localeCompare(b.id));
    return (
        <label className="field compact">
            <span>Instanz</span>
            <select
                value={n.instance ?? ALL_ADAPTERS}
                onChange={e => {
                    const v = e.target.value;
                    const inst = list.find(i => i.id === v);
                    onChange({ instance: v, label: v === ALL_ADAPTERS ? 'Alle Adapter' : inst?.name || v });
                }}
            >
                <option value={ALL_ADAPTERS}>Alle Adapter (Gesamtstatus)</option>
                {list.map(i => (
                    <option key={i.id} value={i.id}>
                        {i.id} – {i.name}
                        {!i.enabled ? ' (aus)' : i.mode !== 'daemon' ? ` (${i.mode})` : ''}
                    </option>
                ))}
            </select>
        </label>
    );
}

function GroupField({ node: n, ctx, onChange }: { node: PlanNode; ctx: PlanContext; onChange: (p: Partial<PlanNode>) => void }) {
    const options = ctx.instances
        .map(i => ({ id: i.id, name: i.name, count: devicesUnder(ctx.sources, i.id).size }))
        .filter(o => o.count > 0)
        .sort((a, b) => a.id.localeCompare(b.id));
    return (
        <>
            <label className="field compact">
                <span>Geräte von</span>
                <select
                    value={options.some(o => o.id === n.prefix) ? n.prefix : ''}
                    onChange={e => {
                        const o = options.find(x => x.id === e.target.value);
                        if (o) onChange({ prefix: o.id, label: `Geräte ${o.name || o.id}` });
                    }}
                >
                    <option value="">eigener Bereich …</option>
                    {options.map(o => (
                        <option key={o.id} value={o.id}>
                            {o.id} – {o.name} ({o.count} Geräte)
                        </option>
                    ))}
                </select>
            </label>
            <label className="field compact">
                <span>ID-Bereich</span>
                <input value={n.prefix ?? ''} placeholder="z. B. hm-rpc.1 oder zigbee.0" onChange={e => onChange({ prefix: e.target.value.trim() || undefined })} />
            </label>
            <div className="hint-small">Alle Geräte, deren Datenpunkte mit diesem Bereich beginnen (mit Erreichbarkeits- oder Batterie-Datenpunkt).</div>
        </>
    );
}

function DeviceField({
    node: n,
    ctx,
    datapoints,
    onChange,
}: {
    node: PlanNode;
    ctx: PlanContext;
    datapoints: { id: string; deviceId?: string; device?: string; rooms: string[] }[] | null;
    onChange: (p: Partial<PlanNode>) => void;
}) {
    const [q, setQ] = useState('');
    // the devices the system status watches (they have a reachability or battery datapoint)
    const devices = useMemo(() => {
        const names = new Map<string, { name: string; room?: string }>();
        for (const d of datapoints ?? []) if (d.deviceId && !names.has(d.deviceId)) names.set(d.deviceId, { name: d.device || d.deviceId, room: d.rooms[0] });
        const out = new Map<string, { id: string; name: string; room?: string }>();
        for (const s of ctx.sources) {
            if (!s.deviceId || out.has(s.deviceId)) continue;
            const info = names.get(s.deviceId);
            out.set(s.deviceId, { id: s.deviceId, name: info?.name ?? s.title, room: info?.room ?? s.room });
        }
        return [...out.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'));
    }, [datapoints, ctx.sources]);
    const needle = q.trim().toLowerCase();
    const shown = (needle ? devices.filter(d => `${d.name} ${d.id} ${d.room ?? ''}`.toLowerCase().includes(needle)) : devices).slice(0, 200);
    return (
        <>
            <label className="field compact">
                <span>Suchen</span>
                <input value={q} placeholder="Name, Raum oder ID" onChange={e => setQ(e.target.value)} />
            </label>
            <select
                className="plan-device-list"
                size={Math.min(8, Math.max(3, shown.length))}
                value={n.deviceId ?? ''}
                onChange={e => {
                    const d = devices.find(x => x.id === e.target.value);
                    if (d) onChange({ deviceId: d.id, label: d.name });
                }}
            >
                {shown.map(d => (
                    <option key={d.id} value={d.id}>
                        {d.name}
                        {d.room ? ` · ${d.room}` : ''}
                    </option>
                ))}
            </select>
            {!devices.length && <div className="hint-small">Keine Geräte mit Erreichbarkeits- oder Batterie-Datenpunkt gefunden.</div>}
            <label className="field compact">
                <span>Geräte-ID</span>
                <input value={n.deviceId ?? ''} placeholder="z. B. zigbee.0.00158d0001a2b3c4" onChange={e => onChange({ deviceId: e.target.value.trim() || undefined })} />
            </label>
            <StateIdField label="Status-Datenpunkt (beliebig, optional)" value={n.stateId} roleHint="indicator.reachable" onChange={stateId => onChange({ stateId: stateId || undefined })} />
            {n.stateId && (
                <label className="field check">
                    <input type="checkbox" checked={!!n.invert} onChange={e => onChange({ invert: e.target.checked || undefined })} />
                    <span>Wert „wahr“ bedeutet Störung</span>
                </label>
            )}
            <div className="hint-small">
                Gerät aus der Liste: seine Meldungen aus dem Systemstatus (offline, Batterie, Fehler). Zusätzlich oder stattdessen ein beliebiger
                Datenpunkt wie beim Host, z. B. ping, „online“ oder „connected“ eines Geräts: „wahr“ = in Ordnung (umkehrbar).
            </div>
        </>
    );
}
