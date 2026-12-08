import { Fragment, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { setExtraSubscriptions, useConnection } from '../iobroker/connect';
import type { DatapointInfo, InstanceInfo } from '../iobroker/backend';
import { DEFAULT_BATTERY_LIMIT, kindDelay, kindEnabled, MAX_DELAY_MIN, SOURCE_PROBLEM, healthProblems, healthSources, problemMatcher, PROBLEM_GROUPS, sinceText, type HealthSource, type Problem, type ProblemKind } from '../model/health';
import { useEditor } from '../model/store';
import { dreameDevice } from '../model/robot';
import type { HealthSettings, Project } from '../model/types';

/**
 * System status in the view: a monitor that watches the problem datapoints,
 * the chip at the top right, the problem list and the favourites tile.
 */

interface HealthState {
    /** Loaded from ioBroker (null while loading / not loaded). */
    datapoints: DatapointInfo[] | null;
    instances: InstanceInfo[];
    sources: HealthSource[];
    problems: Problem[];
    /** Finds the problem a datapoint belongs to. */
    match: (id: string | undefined) => Problem | undefined;
    open: boolean;
}

export const useHealth = create<HealthState>(() => ({ datapoints: null, instances: [], sources: [], problems: [], match: () => undefined, open: false }));

export const openHealth = (open = true) => useHealth.setState({ open });

const healthSettings = (p: Project): HealthSettings => p.style?.health ?? {};
export const healthEnabled = (p: Project) => healthSettings(p).enabled !== false;

/** Robots and batteries of the project that are not device batteries. */
function projectOptions(p: Project) {
    const robots: { statusId: string; title: string; dreame?: boolean }[] = [];
    const exclude: string[] = [];
    if (p.style?.energy?.batterySoc) exclude.push(p.style.energy.batterySoc);
    for (const f of p.floors)
        for (const o of Object.values(f.objects))
            for (const b of o.behaviors ?? []) {
                if (b.type !== 'robot') continue;
                if (b.statusId) robots.push({ statusId: b.statusId, title: o.name || 'Saugroboter', dreame: !!dreameDevice(b.statusId) });
                if (b.batteryId) exclude.push(b.batteryId);
            }
    return { robots, exclude };
}

/** Watches the problem datapoints; mounted once by the app. */
export function HealthMonitor() {
    const backend = useConnection(s => s.backend);
    const project = useEditor(s => s.project);
    const enabled = healthEnabled(project);
    const datapoints = useHealth(s => s.datapoints);
    const instances = useHealth(s => s.instances);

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

    const optionsKey = JSON.stringify(projectOptions(project));
    const sources = useMemo(
        () => (enabled && datapoints ? healthSources(datapoints, instances, JSON.parse(optionsKey)) : []),
        [enabled, datapoints, instances, optionsKey],
    );
    const settingsKey = JSON.stringify(healthSettings(project));

    useEffect(() => {
        const settings0 = JSON.parse(settingsKey) as HealthSettings;
        setExtraSubscriptions(sources.filter(s => kindEnabled(settings0, SOURCE_PROBLEM[s.kind])).map(s => s.id));
        const settings = JSON.parse(settingsKey) as HealthSettings;
        const withDevice = (datapoints ?? []).filter(d => d.deviceId);
        let last = '';
        const compute = () => {
            const problems = healthProblems(sources, useConnection.getState().values, settings);
            const key = JSON.stringify(problems);
            if (key === last) return;
            last = key;
            useHealth.setState({ sources, problems, match: problemMatcher(problems, withDevice) });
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
            useHealth.setState({ problems: [], match: () => undefined });
        };
    }, [sources, settingsKey, datapoints]);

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
        for (const p of problems) if (p.kind !== 'adapter' && n && p.room?.trim().toLowerCase() === n) out.add(p);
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
    const problems = useHealth(s => s.problems);
    if (!enabled || !loaded) return null;
    const n = problems.length;
    return (
        <>
            <button className={`health-chip${n ? ' warn' : ''}`} onClick={() => openHealth()} title={n ? problemTooltip(problems) : 'Keine technischen Probleme erkannt'}>
                {n ? `⚠ ${n} ${n === 1 ? 'Problem' : 'Probleme'}` : '✓ System ok'}
            </button>
        </>
    );
}

function HealthDialog() {
    const open = useHealth(s => s.open);
    if (!open) return null;
    return createPortal(
        <div className="modal-backdrop" onClick={() => openHealth(false)}>
            <div className="modal health-dialog" onClick={e => e.stopPropagation()}>
                <header>
                    <h2>🩺 Systemstatus</h2>
                    <button onClick={() => openHealth(false)} aria-label="Schließen">
                        ✕
                    </button>
                </header>
                <HealthList />
            </div>
        </div>,
        document.body,
    );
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
    const problems = useHealth(s => s.problems);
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
            {PROBLEM_GROUPS.map(g => {
                const items = shown.filter(p => p.kind === g.kind);
                if (!items.length) return null;
                return (
                    <section key={g.kind}>
                        {!limit && (
                            <h3>
                                <button className="health-group" onClick={() => toggle(g.kind)} aria-expanded={!folded.includes(g.kind)}>
                                    <span className="chev">{folded.includes(g.kind) ? '▸' : '▾'}</span> {g.icon} {g.label} ({problems.filter(p => p.kind === g.kind).length})
                                </button>
                            </h3>
                        )}
                        {!(!limit && folded.includes(g.kind)) && items.map(p => (
                            <div key={p.key} className={`health-item ${p.kind}`}>
                                {limit && <span className="health-icon">{g.icon}</span>}
                                <span className="health-title">{p.title}</span>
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

/** Favourites / menu tile: the summary and the first problems; a tap opens the list. */
export function HealthTile({ label, live, rows = 2 }: { label: string; live: boolean; rows?: number }) {
    const enabled = useEditor(s => healthEnabled(s.project));
    const loaded = useHealth(s => s.datapoints !== null);
    const n = useHealth(s => s.problems.length);
    return (
        <div
            className={`menu-item mi-health${n && enabled ? ' warn' : ''}`}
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
            {enabled && loaded && live && <HealthList limit={Math.max(1, rows * 2 - 1)} />}
        </div>
    );
}

const KIND_HINTS: Record<ProblemKind, string> = {
    adapter: 'Adapter gestoppt / ohne Verbindung',
    offline: 'Geräte nicht erreichbar',
    battery: 'Batterie schwach',
    error: 'Gerätefehler (Saugroboter)',
};

/** Editor → Stil: switch, kinds, battery threshold, ignored problems. */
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
                    {problems.length > 0 && <h4 className="sub-head">Aktuelle Probleme</h4>}
                    {problems.length > 0 && <div className="hint-small">Haken entfernen, um ein Problem nicht mehr zu melden.</div>}
                    {problems.map(p => (
                        <label key={p.key} className="field check health-ignore">
                            <input type="checkbox" checked onChange={() => update({ ignore: [...ignore, p.key] })} />
                            <span>
                                {p.title} <span className="muted">– {p.detail}</span>
                            </span>
                        </label>
                    ))}
                    {ignore.length > 0 && <h4 className="sub-head">Ausgeblendet</h4>}
                    {ignore.map(k => (
                        <label key={k} className="field check health-ignore">
                            <input type="checkbox" checked={false} onChange={() => update({ ignore: ignore.filter(x => x !== k) })} />
                            <span className="muted">{k.replace(/^(\w+):/, (_, kind: string) => `${PROBLEM_GROUPS.find(g => g.kind === kind)?.label ?? (kind === 'connection' ? 'Verbindung' : kind)}: `)}</span>
                        </label>
                    ))}
                </>
            )}
        </div>
    );
}
