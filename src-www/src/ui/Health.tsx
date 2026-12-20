import { Fragment, lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { notifyInstance, statusNotification } from '../model/notifications';
import { bodyPortal } from './bodyPortal';
import { create } from 'zustand';
import { getBackend, setExtraSubscriptions, useConnection } from '../iobroker/connect';
import type { DatapointInfo, InstanceInfo } from '../iobroker/backend';
import {
    applyAcks,
    pruneAcks,
    solvedAcks,
    type HealthAcks,
    DEFAULT_BATTERY_LIMIT, kindDelay, kindEnabled, MAX_DELAY_MIN, SOURCE_PROBLEM, healthProblems, healthSources, planSources, problemMatcher, PROBLEM_GROUPS, sinceText,
    type HealthSource,
    type Problem,
    type ProblemKind,
    hideProblems,
    hiddenLabel,
} from '../model/health';
import { useEditor } from '../model/store';
import { planCovers, planMutes, REPORTING_KINDS } from '../model/systemPlan';
import { usePlan, usePlanLoader } from './planStore';
import { dreameDevice, robotErrorId } from '../model/robot';
import { energySocIds } from '../model/energy';
import type { HealthSettings, Project } from '../model/types';
import { saveProjectChange } from '../storage/projectEdit';

/**
 * System status in the view: a monitor that watches the problem datapoints,
 * the chip at the top right, the problem list and the favourites tile.
 */

interface HealthState {
    /** Loaded from ioBroker (null while loading / not loaded). */
    datapoints: DatapointInfo[] | null;
    instances: InstanceInfo[];
    sources: HealthSource[];
    /** Current problems, acknowledged ones marked (acked). */
    problems: Problem[];
    /** Current problems before acknowledgements. */
    raw: Problem[];
    /** All current problems (acked marked), also those the system plan filter leaves out – for the plan itself. */
    all: Problem[];
    /** "Only what the plan covers": which problems are reported (null: all). */
    planFilter: ((p: Problem) => boolean) | null;
    acks: HealthAcks;
    /** Datapoints with their device (to find the problem of a datapoint). */
    withDevice: { id: string; deviceId?: string }[];
    /** Finds the open (not acknowledged) problem a datapoint belongs to. */
    match: (id: string | undefined) => Problem | undefined;
    open: boolean;
}

export const useHealth = create<HealthState>(() => ({
    datapoints: null,
    instances: [],
    sources: [],
    problems: [],
    raw: [],
    all: [],
    planFilter: null,
    acks: {},
    withDevice: [],
    match: () => undefined,
    open: false,
}));

/** Puts the problems together with the acknowledgements into the store. */
function publish(patch: Partial<Pick<HealthState, 'raw' | 'acks' | 'withDevice' | 'sources' | 'planFilter'>>) {
    const st = { ...useHealth.getState(), ...patch };
    const all = applyAcks(st.raw, st.acks);
    const problems = st.planFilter ? all.filter(st.planFilter) : all;
    useHealth.setState({
        ...patch,
        all,
        problems,
        match: problemMatcher(
            problems.filter(p => !p.acked),
            st.withDevice,
        ),
    });
}

export const openProblems = (ps: Problem[]) => ps.filter(p => !p.acked);

/**
 * Hides problems for good (or shows them again): into the project's ignore list, so
 * no screen reports them any more. In the view the newest stored project is changed.
 */
export async function hideProblemsForGood(problems: Pick<Problem, 'key' | 'title' | 'detail'>[], hide = true) {
    if (hide) {
        const what = problems.length === 1 ? `„${problems[0].title}“` : `${problems.length} Meldungen`;
        if (!confirm(`${what} für immer ausblenden?\n\nDie Meldung erscheint auf keinem Gerät mehr – auch nicht, wenn der Fehler neu auftritt. Zurückholen: Systemstatus → Filter „Ausgeblendet“ oder im Editor unter Gestaltung → Systemstatus.`)) return;
    }
    try {
        await saveProjectChange(p => ({ ...p, style: { ...p.style, health: hideProblems(p.style?.health ?? {}, problems, hide) } }));
    } catch (e) {
        alert(`Konnte nicht gespeichert werden: ${String((e as Error)?.message ?? e)}`);
    }
}

// ---------- acknowledgements: in ioBroker's file storage (shared by all screens), else in the browser ----------

const ACK_FILE = 'health-ack.json';
const ACK_LOCAL = 'vis3d.healthAck';

async function readAcks(): Promise<HealthAcks> {
    const files = getBackend()?.files;
    try {
        const text = files ? await files.readText(ACK_FILE) : localStorage.getItem(ACK_LOCAL);
        const v = text ? JSON.parse(text) : {};
        return v && typeof v === 'object' && !Array.isArray(v) ? pruneAcks(v as HealthAcks) : {};
    } catch {
        return {};
    }
}

async function writeAcks(acks: HealthAcks) {
    const files = getBackend()?.files;
    const text = JSON.stringify(acks);
    try {
        if (files) await files.writeText(ACK_FILE, text);
        else localStorage.setItem(ACK_LOCAL, text);
    } catch {
        /* not stored: holds until the page is reloaded */
    }
}

/** Acknowledges problems (or takes the acknowledgement back). Reads the stored list first, so other screens' changes stay. */
export async function ackProblems(keys: string[], ack = true) {
    const now = Date.now();
    const local = { ...useHealth.getState().acks };
    const problems = useHealth.getState().raw;
    const change = (acks: HealthAcks) => {
        for (const k of keys) {
            if (!ack) delete acks[k];
            else {
                const p = problems.find(x => x.key === k);
                acks[k] = { since: p?.since ?? 0, at: now, ...(p?.sourceId ? { source: p.sourceId } : {}) };
            }
        }
        return acks;
    };
    // show it at once, then merge with what is stored
    publish({ acks: change(local) });
    const merged = change(await readAcks());
    publish({ acks: merged });
    await writeAcks(merged);
}

export const openHealth = (open = true) => useHealth.setState({ open });

const healthSettings = (p: Project): HealthSettings => p.style?.health ?? {};
const NO_SETTINGS: HealthSettings = {};
const NO_KEYS: string[] = [];
export const healthEnabled = (p: Project) => healthSettings(p).enabled !== false;

/** Robots and batteries of the project that are not device batteries. */
function projectOptions(p: Project) {
    const robots: { statusId: string; errorId?: string; title: string; dreame?: boolean }[] = [];
    const exclude: string[] = [];
    exclude.push(...energySocIds(p.style?.energy));
    for (const f of p.floors)
        for (const o of Object.values(f.objects))
            for (const b of o.behaviors ?? []) {
                if (b.type !== 'robot') continue;
                if (b.statusId) robots.push({ statusId: b.statusId, errorId: robotErrorId(b), title: o.name || 'Saugroboter', dreame: !!dreameDevice(b.statusId) });
                if (b.batteryId) exclude.push(b.batteryId);
            }
    return { robots, exclude };
}

// loaded on demand: the plan brings the menu designer's property fields with it
const SystemPlanView = lazy(() => import('./SystemPlan').then(m => ({ default: m.SystemPlanView })));

/** Watches the problem datapoints; mounted once by the app. */
export function HealthMonitor() {
    const backend = useConnection(s => s.backend);
    const project = useEditor(s => s.project);
    const enabled = healthEnabled(project);
    const datapoints = useHealth(s => s.datapoints);
    const instances = useHealth(s => s.instances);

    // "only what the system plan covers": the plan is loaded (and re-read now and then) to filter by it
    const planOnly = enabled && !!healthSettings(project).planOnly;
    // the plan is needed anyway: status datapoints entered at its nodes are reported too
    usePlanLoader(enabled);
    const plan = usePlan(s => s.plan);
    const planLoaded = usePlan(s => s.loaded);
    useEffect(() => {
        // until the plan is loaded everything is reported (nothing gets lost at the start)
        publish({ planFilter: planOnly && planLoaded ? (p: Problem) => planCovers(plan, p) : null });
    }, [planOnly, plan, planLoaded]);

    // load the object lists a moment after the start (the view comes first)
    useEffect(() => {
        if (!backend || !enabled) return;
        let alive = true;
        const t = setTimeout(async () => {
            try {
                const [dps, inst] = await Promise.all([backend.listDatapoints(), backend.listInstances?.().catch(() => []) ?? Promise.resolve([])]);
                if (alive) useHealth.setState({ datapoints: dps, instances: inst });
            } catch {
                /* no object list: no system status */
            }
        }, 3000);
        return () => {
            alive = false;
            clearTimeout(t);
        };
    }, [backend, enabled]);

    // acknowledgements: at the start and now and then (another screen may have acknowledged something)
    useEffect(() => {
        if (!backend || !enabled) return;
        let alive = true;
        const load = () => void readAcks().then(acks => alive && JSON.stringify(acks) !== JSON.stringify(useHealth.getState().acks) && publish({ acks }));
        load();
        const t = setInterval(load, 60000);
        return () => {
            alive = false;
            clearInterval(t);
        };
    }, [backend, enabled]);

    const optionsKey = JSON.stringify(projectOptions(project));
    const planKey = JSON.stringify(
        (plan?.pages ?? []).flatMap(pg => pg.nodes).filter(n => (n.kind === 'device' || n.kind === 'host') && n.stateId).map(n => ({ kind: n.kind, stateId: n.stateId, invert: n.invert, label: n.label, noReport: n.noReport })),
    );
    const sources = useMemo(() => {
        if (!enabled || !datapoints) return [];
        const auto = healthSources(datapoints, instances, JSON.parse(optionsKey));
        return [...auto, ...planSources(JSON.parse(planKey), auto)];
    }, [enabled, datapoints, instances, optionsKey, planKey]);
    const settingsKey = JSON.stringify(healthSettings(project));

    useEffect(() => {
        const settings0 = JSON.parse(settingsKey) as HealthSettings;
        setExtraSubscriptions(sources.filter(s => s.kind === 'plan' || kindEnabled(settings0, SOURCE_PROBLEM[s.kind])).flatMap(s => [s.id, ...(s.extraIds ?? [])]));
        const settings = JSON.parse(settingsKey) as HealthSettings;
        const withDevice = (datapoints ?? []).filter(d => d.deviceId);
        let last = '';
        const compute = () => {
            const raw = healthProblems(sources, useConnection.getState().values, settings);
            const key = JSON.stringify(raw);
            if (key === last) return;
            last = key;
            publish({ sources, raw, withDevice });
            // fixed in the meantime: the acknowledgement is no longer needed
            const solved = solvedAcks(useHealth.getState().acks, raw, useConnection.getState().values);
            if (solved.length) void ackProblems(solved, false);
        };
        compute();
        // values change often: look again at most every 2 s, and regularly for the waiting time
        let queued: ReturnType<typeof setTimeout> | undefined;
        const ids = new Set(sources.map(s => s.id));
        let prev = useConnection.getState().values;
        const off = useConnection.subscribe(st => {
            if (st.values === prev) return;
            const changed = [...ids].some(id => st.values[id] !== prev[id]);
            prev = st.values;
            if (changed && !queued) queued = setTimeout(() => ((queued = undefined), compute()), 2000);
        });
        const timer = setInterval(compute, 15000);
        return () => {
            off();
            clearInterval(timer);
            clearTimeout(queued);
            setExtraSubscriptions([]);
            publish({ raw: [] });
        };
    }, [sources, settingsKey, datapoints]);

    // problems as notifications: each occurrence once (the adapter drops what another screen already sent)
    const notifyOn = enabled && healthSettings(project).notify !== false;
    const notifySolved = !!healthSettings(project).notifySolved;
    useEffect(() => {
        const sendTo = backend?.sendTo?.bind(backend);
        if (!notifyOn || !sendTo) return;
        const sent = new Set<string>();
        let prev: Map<string, Problem> | null = null;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const send = (msg: ReturnType<typeof statusNotification>) => {
            if (sent.has(msg.dedupe)) return;
            sent.add(msg.dedupe);
            const instance = notifyInstance(useEditor.getState().project.style?.notifications);
            void sendTo(instance, 'notify', msg).catch(() => sent.delete(msg.dedupe));
        };
        // looked at once the list has settled (it is rebuilt now and then, empty for a moment)
        const run = () => {
            timer = undefined;
            const st = useHealth.getState();
            if (st.datapoints === null || !st.sources.length) return;
            const plan = usePlan.getState().plan;
            const ignored = new Set(healthSettings(useEditor.getState().project).ignore ?? []);
            const now = new Map(st.all.map(p => [p.key, p]));
            for (const p of st.problems) if (!p.acked && !planMutes(plan, p)) send(statusNotification(p));
            if (prev && notifySolved)
                for (const [k, p] of prev)
                    if (!now.has(k) && !ignored.has(k) && !p.acked && !planMutes(plan, p) && (!st.planFilter || st.planFilter(p))) send(statusNotification(p, true));
            prev = now;
        };
        const off = useHealth.subscribe((s, o) => {
            if (s.all !== o.all && !timer) timer = setTimeout(run, 3000);
        });
        timer = setTimeout(run, 3000);
        return () => {
            off();
            clearTimeout(timer);
        };
    }, [notifyOn, notifySolved, backend]);

    return <HealthDialog />;
}

/** The problem a set of datapoints belongs to (system status on). */
export function useProblemFor(ids: (string | undefined)[]): Problem | undefined {
    const match = useHealth(s => s.match);
    for (const id of ids) {
        const p = match(id);
        if (p) return p;
    }
    return undefined;
}

/** Problems in a room (by its ioBroker room name or its datapoints). */
export function useRoomProblems(name: string | undefined, ids: (string | undefined)[]): Problem[] {
    const problems = useHealth(s => s.problems);
    const match = useHealth(s => s.match);
    return useMemo(() => {
        const n = name?.trim().toLowerCase();
        const out = new Set<Problem>();
        for (const p of problems) if (!p.acked && p.kind !== 'adapter' && n && p.room?.trim().toLowerCase() === n) out.add(p);
        for (const id of ids) {
            const p = match(id);
            if (p) out.add(p);
        }
        return [...out];
    }, [problems, match, name, ids.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
}

const problemIcon = (p: Problem) => PROBLEM_GROUPS.find(g => g.kind === p.kind)?.icon ?? '⚠';
export const problemTooltip = (ps: Problem[]) => ps.map(p => `${problemIcon(p)} ${p.title}: ${p.detail}`).join('\n');

/** Top right: "all fine" or the number of problems; opens the list. */
export function HealthChip() {
    const enabled = useEditor(s => healthEnabled(s.project));
    const loaded = useHealth(s => s.datapoints !== null);
    const all = useHealth(s => s.problems);
    if (!enabled || !loaded) return null;
    const problems = openProblems(all);
    const n = problems.length;
    const acked = all.length - n;
    return (
        <button
            className={`health-chip${n ? ' warn' : ''}`}
            onClick={() => openHealth()}
            title={n ? problemTooltip(problems) : acked ? `${acked} quittierte Meldung${acked === 1 ? '' : 'en'}` : 'Keine technischen Probleme erkannt'}
        >
            {n ? `⚠ ${n} ${n === 1 ? 'Problem' : 'Probleme'}` : '✓ System ok'}
        </button>
    );
}

function HealthDialog() {
    const open = useHealth(s => s.open);
    const [tab, setTab] = useState<'list' | 'plan'>(() => {
        try {
            return localStorage.getItem('vis3d.healthTab') === 'plan' ? 'plan' : 'list';
        } catch {
            return 'list';
        }
    });
    if (!open) return null;
    const choose = (t: 'list' | 'plan') => {
        setTab(t);
        try {
            localStorage.setItem('vis3d.healthTab', t);
        } catch {
            /* for this visit only */
        }
    };
    const plan = tab === 'plan';
    return bodyPortal(
        // the plan is edited by dragging: a drag that ends outside must not close the window
        <div className="modal-backdrop" onClick={plan ? undefined : () => openHealth(false)}>
            <div className={`modal health-dialog${plan ? ' plan-mode' : ''}`} onClick={e => e.stopPropagation()}>
                <header>
                    <h2>🩺 Systemstatus</h2>
                    <div className="health-tabs" role="tablist">
                        <button role="tab" aria-selected={!plan} className={!plan ? 'active' : ''} onClick={() => choose('list')}>
                            Liste
                        </button>
                        <button role="tab" aria-selected={plan} className={plan ? 'active' : ''} onClick={() => choose('plan')} title="Schematische Darstellung des Systems">
                            🗺 Systemplan
                        </button>
                    </div>
                    <span className="spacer" />
                    {!plan && <AckAllButton />}
                    <button onClick={() => openHealth(false)} aria-label="Schließen">
                        ✕
                    </button>
                </header>
                {plan ? (
                    <Suspense fallback={<div className="plan-empty">Lade …</div>}>
                        <SystemPlanView />
                    </Suspense>
                ) : (
                    <HealthList />
                )}
            </div>
        </div>,
    );
}

function AckAllButton() {
    const open = useHealth(s => openProblems(s.problems).map(p => p.key).join('\n'));
    if (!open) return null;
    return (
        <button className="health-ack-all" onClick={() => void ackProblems(open.split('\n'))} title="Alle offenen Meldungen quittieren">
            ✓ Alle quittieren
        </button>
    );
}

type AckFilter = 'all' | 'open' | 'acked' | 'hidden';
const FILTERS: Record<AckFilter, string> = { all: 'Alle', open: 'Offen', acked: 'Quittiert', hidden: 'Ausgeblendet' };
const FILTER_KEY = 'vis3d.healthFilter';
function loadFilter(): AckFilter {
    try {
        const v = localStorage.getItem(FILTER_KEY);
        return v === 'open' || v === 'acked' || v === 'hidden' ? v : 'all';
    } catch {
        return 'all';
    }
}

const FOLDED_KEY = 'vis3d.healthFolded';
function loadFolded(): string[] {
    try {
        const v = JSON.parse(localStorage.getItem(FOLDED_KEY) ?? '[]');
        return Array.isArray(v) ? v : [];
    } catch {
        return [];
    }
}

/** The problems grouped by kind (groups fold away in the full list; remembered on this device). */
export function HealthList({ limit }: { limit?: number }) {
    const all = useHealth(s => s.problems);
    // the tile shows only open problems; the full list puts the acknowledged ones last in each group
    const [filter, setFilterState] = useState<AckFilter>(loadFilter);
    const setFilter = (f: AckFilter) => {
        setFilterState(f);
        try {
            localStorage.setItem(FILTER_KEY, f);
        } catch {
            /* not stored: for this visit only */
        }
    };
    const sorted = [...openProblems(all), ...all.filter(p => p.acked)];
    const problems = limit ? openProblems(all) : filter === 'hidden' ? [] : sorted.filter(p => filter === 'all' || (filter === 'acked') === !!p.acked);
    // the stored object itself (a fresh {} on every call would render without end)
    const settings = useEditor(s => s.project.style?.health) ?? NO_SETTINGS;
    const hidden = settings.ignore ?? NO_KEYS;
    const sources = useHealth(s => s.sources);
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const t = setInterval(() => setNow(Date.now()), 30000);
        return () => clearInterval(t);
    }, []);
    const [folded, setFolded] = useState<string[]>(loadFolded);
    const toggle = (kind: string) => {
        const next = folded.includes(kind) ? folded.filter(k => k !== kind) : [...folded, kind];
        setFolded(next);
        try {
            localStorage.setItem(FOLDED_KEY, JSON.stringify(next));
        } catch {
            /* not stored: folded for this visit only */
        }
    };
    // the tile: only acknowledged ones or none at all – simply "ok"
    if (!problems.length && limit)
        return (
            <div className="health-ok compact">
                <div className="health-ok-mark">✓</div>
                System ok
            </div>
        );
    const count = (f: AckFilter) => (f === 'all' ? all.length : f === 'hidden' ? hidden.length : all.filter(p => (f === 'acked') === !!p.acked).length);
    const filterBar = !limit && (all.length > 0 || hidden.length > 0) && (
        <div className="health-filter" role="group" aria-label="Filter">
            {(Object.keys(FILTERS) as AckFilter[])
                .filter(f => f !== 'hidden' || hidden.length > 0 || filter === 'hidden')
                .map(f => (
                    <button key={f} className={filter === f ? 'active' : ''} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                        {FILTERS[f]} ({count(f)})
                    </button>
                ))}
        </div>
    );
    if (!limit && filter === 'hidden')
        return (
            <div className="health-list">
                {filterBar}
                {hidden.length ? (
                    <>
                        <div className="hint-small">Diese Meldungen erscheinen auf keinem Gerät mehr. „Wieder anzeigen“ meldet sie wieder, sobald der Fehler (noch) besteht.</div>
                        {hidden.map(k => (
                            <div key={k} className="health-item hidden">
                                <span className="health-title">{hiddenLabel(settings, k)}</span>
                                <button className="health-ack" onClick={() => void hideProblemsForGood([{ key: k, title: '', detail: '' }], false)} title="Wieder melden">
                                    ↺ Wieder anzeigen
                                </button>
                            </div>
                        ))}
                    </>
                ) : (
                    <div className="health-empty">Keine ausgeblendeten Meldungen.</div>
                )}
            </div>
        );
    if (!problems.length && filterBar)
        return (
            <div className="health-list">
                {filterBar}
                <div className="health-empty">{filter === 'open' ? 'Keine offenen Meldungen – alles quittiert.' : 'Keine quittierten Meldungen.'}</div>
            </div>
        );
    if (!problems.length)
        return (
            <div className="health-ok">
                <div className="health-ok-mark">✓</div>
                Keine technischen Probleme erkannt.
                <div className="health-note">
                    Überwacht: {sources.filter(s => s.kind === 'alive').length} Adapter, {new Set(sources.filter(s => s.kind !== 'alive' && s.kind !== 'connection').map(s => s.deviceId ?? s.id)).size} Gerätewerte
                </div>
            </div>
        );
    const shown = limit ? problems.slice(0, limit) : problems;
    return (
        <div className="health-list">
            {filterBar}
            {PROBLEM_GROUPS.map(g => {
                const items = shown.filter(p => p.kind === g.kind);
                if (!items.length) return null;
                return (
                    <section key={g.kind}>
                        {!limit && (
                            <h3>
                                <button className="health-group" onClick={() => toggle(g.kind)} aria-expanded={!folded.includes(g.kind)}>
                                    <span className="chev">{folded.includes(g.kind) ? '▸' : '▾'}</span> {g.icon} {g.label} ({groupCount(problems.filter(p => p.kind === g.kind))})
                                </button>
                            </h3>
                        )}
                        {!(!limit && folded.includes(g.kind)) && items.map(p => (
                            <div key={p.key} className={`health-item ${p.kind}${p.acked ? ' acked' : ''}`}>
                                {limit && <span className="health-icon">{g.icon}</span>}
                                <span className="health-title">{p.title}</span>
                                {!limit && (
                                    <button
                                        className="health-ack"
                                        onClick={() => void ackProblems([p.key], !p.acked)}
                                        title={p.acked ? 'Quittierung zurücknehmen' : 'Quittieren: nicht mehr zählen, bis der Fehler neu auftritt'}
                                    >
                                        {p.acked ? '↺ quittiert' : '✓ Quittieren'}
                                    </button>
                                )}
                                {!limit && (
                                    <button className="health-hide" onClick={() => void hideProblemsForGood([p])} title="Für immer ausblenden: diese Meldung nie mehr anzeigen (auf keinem Gerät)" aria-label="Für immer ausblenden">
                                        🚫
                                    </button>
                                )}
                                <span className="health-detail">
                                    {p.detail}
                                    {p.room && ` · ${p.room}`}
                                    {p.since ? ` · ${sinceText(p.since, now)}` : ''}
                                </span>
                                {!limit && p.sourceId && <span className="health-source">{p.sourceId}</span>}
                            </div>
                        ))}
                    </section>
                );
            })}
            {limit && problems.length > limit && <div className="health-more">+ {problems.length - limit} weitere</div>}
        </div>
    );
}

/** "2" or "1 offen · 1 quittiert". */
function groupCount(ps: Problem[]): string {
    const acked = ps.filter(p => p.acked).length;
    if (!acked) return String(ps.length);
    return ps.length === acked ? `${acked} quittiert` : `${ps.length - acked} offen · ${acked} quittiert`;
}

/** Favourites / menu tile: the summary and the first problems; a tap opens the list. */
export function HealthTile({ label, live, rows = 2, cols = 3 }: { label: string; live: boolean; rows?: number; cols?: number }) {
    const enabled = useEditor(s => healthEnabled(s.project));
    const loaded = useHealth(s => s.datapoints !== null);
    const n = useHealth(s => openProblems(s.problems).length);
    return (
        <div
            className={`menu-item mi-health${n && enabled ? ' warn' : ''}${rows === 1 && cols === 1 ? ' small' : ''}`}
            role="button"
            tabIndex={0}
            onClick={() => live && openHealth()}
            onKeyDown={e => live && (e.key === 'Enter' || e.key === ' ') && openHealth()}
            title="Systemstatus öffnen"
        >
            <span className="mi-health-head">
                <span>🩺 {label || 'Systemstatus'}</span>
                <b>{!enabled ? 'aus' : !loaded ? '…' : n ? `⚠ ${n}` : '✓ ok'}</b>
            </span>
            {/* 1×1: only the count */}
            {enabled && loaded && live && (rows > 1 || cols > 1) && <HealthList limit={Math.max(1, rows * 2 - 1)} />}
        </div>
    );
}

const KIND_HINTS: Record<ProblemKind, string> = {
    adapter: 'Adapter gestoppt / ohne Verbindung',
    offline: 'Geräte nicht erreichbar',
    battery: 'Batterie schwach',
    error: 'Gerätefehler (Saugroboter, Unraid)',
};

/** Editor → Stil: switch, kinds, battery threshold, ignored problems. */
function PlanOnlyHint() {
    const plan = usePlan(s => s.plan);
    const loaded = usePlan(s => s.loaded);
    const nodes = (plan?.pages ?? []).flatMap(p => p.nodes).filter(n => REPORTING_KINDS.has(n.kind));
    const reporting = nodes.filter(n => !n.noReport).length;
    return (
        <div className="hint-small">
            Gemeldet werden nur Probleme von Adapter-, Geräte- und Gruppen-Knoten im Systemplan, bei denen „Im Systemstatus melden“ angehakt
            ist. {loaded ? (nodes.length ? `Zurzeit ${reporting} von ${nodes.length} Knoten.` : '⚠ Der Systemplan hat noch keine solchen Knoten – es wird nichts gemeldet.') : ''}
        </div>
    );
}

export function HealthSettingsPanel() {
    const project = useEditor(s => s.project);
    const settings = healthSettings(project);
    const problems = useHealth(s => s.problems);
    const update = (patch: Partial<HealthSettings>) => useEditor.getState().updateStyle({ health: { ...healthSettings(useEditor.getState().project), ...patch } });
    const ignore = settings.ignore ?? [];
    return (
        <div className="health-settings">
            <label className="field check">
                <input type="checkbox" checked={settings.enabled !== false} onChange={e => update({ enabled: e.target.checked })} />
                <span>Technische Probleme anzeigen</span>
            </label>
            <div className="hint-small">Erkennt gestoppte Adapter, nicht erreichbare Geräte, schwache Batterien und Gerätefehler (z. B. Saugroboter). Ist der Device-Watcher-Adapter installiert, werden seine Listen verwendet.</div>
            {settings.enabled !== false && (
                <>
                    <label className="field check">
                        <input type="checkbox" checked={settings.notify !== false} onChange={e => update({ notify: e.target.checked ? undefined : false })} />
                        <span>Neue Probleme als Benachrichtigung (🔔)</span>
                    </label>
                    {settings.notify !== false && (
                        <label className="field check">
                            <input type="checkbox" checked={!!settings.notifySolved} onChange={e => update({ notifySolved: e.target.checked || undefined })} />
                            <span>Auch melden, wenn ein Problem behoben ist</span>
                        </label>
                    )}
                    <div className="hint-small">
                        Jedes Problem einmal, auch wenn mehrere Bildschirme offen sind. Für ein einzelnes Gerät, einen Adapter oder eine Gruppe abschalten: im Systemplan den
                        Knoten wählen und „Benachrichtigen“ ausschalten. Alle Benachrichtigungen lassen sich in der Glocke abschalten.
                    </div>
                    <h4 className="sub-head">Melden</h4>
                    {PROBLEM_GROUPS.map(g => (
                        <Fragment key={g.kind}>
                        <label className="field check">
                            <input
                                type="checkbox"
                                checked={kindEnabled(settings, g.kind)}
                                onChange={e => {
                                    const cur = PROBLEM_GROUPS.map(x => x.kind).filter(k => kindEnabled(settings, k));
                                    const next = e.target.checked ? [...cur, g.kind] : cur.filter(k => k !== g.kind);
                                    update({ kinds: next.length === PROBLEM_GROUPS.length ? undefined : next });
                                }}
                            />
                            <span>
                                {g.icon} {KIND_HINTS[g.kind]}
                            </span>
                        </label>
                        {kindEnabled(settings, g.kind) && g.kind === 'battery' && (
                            <label className="health-delay">
                                <span>unter</span>
                                <input
                                    type="number"
                                    min={1}
                                    max={90}
                                    value={settings.battery ?? DEFAULT_BATTERY_LIMIT}
                                    onChange={e => update({ battery: Math.max(1, Math.min(90, Number(e.target.value) || DEFAULT_BATTERY_LIMIT)) })}
                                />
                                <span>%</span>
                            </label>
                        )}
                        {kindEnabled(settings, g.kind) && (
                            <label className="health-delay">
                                <span title="Erst melden, wenn das Problem so lange besteht">⏱ nach</span>
                                    <input
                                        type="number"
                                        min={0}
                                        max={MAX_DELAY_MIN}
                                        step={1}
                                        value={kindDelay(settings, g.kind) / 60000}
                                        onChange={e => {
                                            const v = Number(e.target.value);
                                            if (!Number.isFinite(v)) return;
                                            update({ delay: { ...settings.delay, [g.kind]: Math.max(0, Math.min(MAX_DELAY_MIN, Math.round(v))) } });
                                        }}
                                    />
                                <span>Min.</span>
                            </label>
                        )}
                        </Fragment>
                    ))}
                    <div className="hint-small">Ein Problem wird erst gemeldet, wenn es so lange ununterbrochen besteht (0 = sofort).</div>
                    <label className="field check">
                        <input type="checkbox" checked={!!settings.planOnly} onChange={e => update({ planOnly: e.target.checked || undefined })} />
                        <span>🗺 Nur melden, was im Systemplan eingerichtet ist</span>
                    </label>
                    {settings.planOnly && <PlanOnlyHint />}
                    {problems.length > 0 && <h4 className="sub-head">Aktuelle Probleme</h4>}
                    {problems.length > 0 && <div className="hint-small">Haken entfernen, um ein Problem nicht mehr zu melden.</div>}
                    {problems.map(p => (
                        <label key={p.key} className="field check health-ignore">
                            <input type="checkbox" checked onChange={() => update(hideProblems(healthSettings(useEditor.getState().project), [p]))} />
                            <span>
                                {p.title} <span className="muted">– {p.detail}</span>
                            </span>
                        </label>
                    ))}
                    {ignore.length > 0 && <h4 className="sub-head">Ausgeblendet</h4>}
                    {ignore.map(k => (
                        <label key={k} className="field check health-ignore">
                            <input type="checkbox" checked={false} onChange={() => update(hideProblems(healthSettings(useEditor.getState().project), [{ key: k, title: '', detail: '' }], false))} />
                            <span className="muted">{hiddenLabel(settings, k)}</span>
                        </label>
                    ))}
                </>
            )}
        </div>
    );
}
