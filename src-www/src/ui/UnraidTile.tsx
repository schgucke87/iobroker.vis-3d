/**
 * Menu element "Unraid": a server of the ioBroker.unraid adapter – CPU,
 * memory and array load, the disks (temperature, sleeping), the parity check
 * and the Docker containers / VMs, which can be started and stopped. A tap
 * opens the details.
 */
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import type { MenuItem } from '../model/types';
import type { Backend, StateValue } from '../iobroker/backend';
import { setExtraSubscriptions, setStateValue, useConnection } from '../iobroker/connect';
import {
    arrayStateText,
    diskName,
    diskStatusHealth,
    diskStatusText,
    diskTempLevel,
    formatGb,
    num,
    parityNow,
    RUN_TEXT,
    runState,
    unraidInstances,
    unraidProblems,
    unraidReadIds,
    unraidServer,
    uptimeText,
    type RunState,
    type UnraidCommand,
    type UnraidContainer,
    type UnraidDisk,
    type UnraidServer,
    type UnraidVm,
} from '../model/unraid';

export const DEFAULT_UNRAID = 'unraid.0';
const RETRY_MS = 30_000;

/**
 * The ids of the unraid adapter's datapoints, shared by all tiles. Looked up
 * again after the connection came back and – while there are none (adapter
 * not yet running, containers not yet created) – every half minute.
 */
const useUnraidIds = create<{ backend: Backend | null; ids: string[] | null; at: number; busy: boolean }>(() => ({ backend: null, ids: null, at: 0, busy: false }));

function refresh(backend: Backend, force = false) {
    const st = useUnraidIds.getState();
    if (st.busy && st.backend === backend) return;
    if (!force && st.backend === backend && st.ids !== null && (st.ids.length > 0 || Date.now() - st.at < RETRY_MS)) return;
    useUnraidIds.setState({ backend, busy: true, ...(st.backend !== backend ? { ids: null } : {}) });
    backend
        .listDatapoints()
        .then(l => l.map(d => d.id).filter(id => /^unraid\.\d+\./.test(id)))
        .catch(() => useUnraidIds.getState().ids ?? [])
        .then(ids => useUnraidIds.getState().backend === backend && useUnraidIds.setState({ ids, at: Date.now(), busy: false }));
}

/** All datapoint ids of unraid instances (null while loading). */
export function useUnraidDatapoints(): string[] | null {
    const backend = useConnection(s => s.backend);
    const connected = useConnection(s => s.connected);
    const ids = useUnraidIds(s => (s.backend === backend ? s.ids : null));
    useEffect(() => {
        if (!backend || !connected) return;
        refresh(backend, useUnraidIds.getState().backend === backend && Date.now() - useUnraidIds.getState().at > 5000);
        const t = setInterval(() => refresh(backend), RETRY_MS);
        return () => clearInterval(t);
    }, [backend, connected]);
    return ids;
}

/** The server of the tile and its values (subscribed while shown). */
function useServer(instance: string) {
    const ids = useUnraidDatapoints();
    const server = useMemo(() => (ids ? unraidServer(ids, instance) : null), [ids, instance]);
    const key = useId();
    const read = useMemo(() => (server ? unraidReadIds(server) : []), [server]);
    useEffect(() => {
        if (!read.length) return;
        setExtraSubscriptions(read, `unraid:${key}`);
        return () => setExtraSubscriptions([], `unraid:${key}`);
    }, [read, key]);
    const values = useConnection(s => s.values);
    const get = (path: string): StateValue | undefined => values[`${instance}.${path}`]?.val;
    const at = (id: string): StateValue | undefined => values[id]?.val;
    return { server, loading: ids === null, get, at };
}

type Server = ReturnType<typeof useServer>;

function pct(v: number | undefined) {
    return v === undefined ? '–' : `${Math.round(v)} %`;
}

function level(v: number | undefined, warn = 80, bad = 92) {
    return v === undefined ? '' : v >= bad ? ' bad' : v >= warn ? ' warn' : '';
}

function Bar({ label, value, text, warn, bad }: { label: string; value: number | undefined; text?: string; warn?: number; bad?: number }) {
    const w = value === undefined ? 0 : Math.max(0, Math.min(100, value));
    return (
        <div className={`unraid-bar${level(value, warn, bad)}`}>
            <span className="unraid-bar-label">{label}</span>
            <span className="unraid-bar-track">
                <span style={{ width: `${w}%` }} />
            </span>
            <span className="unraid-bar-value">{text ?? pct(value)}</span>
        </div>
    );
}

function problemsOf(s: Server) {
    if (!s.server) return [];
    const vals: Record<string, StateValue | undefined> = {};
    for (const id of unraidReadIds(s.server)) vals[id] = s.at(id);
    return unraidProblems(s.server, vals, '');
}

function counts(s: Server, list: { base: string }[]) {
    const run = list.filter(c => runState(s.at(`${c.base}.state`)) === 'running').length;
    return { run, all: list.length };
}

function updates(s: Server) {
    const fromCount = num(s.get('docker.updates.availableCount'));
    if (fromCount !== undefined) return fromCount;
    return s.server?.containers.filter(c => s.at(`${c.base}.isUpdateAvailable`) === true).length ?? 0;
}

// ---------------------------------------------------------------- tile

export function UnraidTile({ item: i, live }: { item: MenuItem; live: boolean }) {
    const instance = i.unraidInstance || DEFAULT_UNRAID;
    const s = useServer(instance);
    const [open, setOpen] = useState(false);
    const name = (typeof s.get('server.name') === 'string' && (s.get('server.name') as string)) || i.label || 'Unraid';
    const cpu = num(s.get('metrics.cpu.percentTotal'));
    const mem = num(s.get('metrics.memory.percentTotal'));
    const arr = num(s.get('array.capacity.percentUsed'));
    const problems = problemsOf(s);
    const status = s.get('server.status');
    const offline = typeof status === 'string' && status.toLowerCase() !== 'online';
    const small = i.w === 1 && i.h === 1;
    const wide = i.w >= 3 && i.h >= 2;
    const tall = i.w >= 3 && i.h >= 3;
    const parity = parityNow(s.get);
    const docker = s.server ? counts(s, s.server.containers) : null;
    const vms = s.server ? counts(s, s.server.vms) : null;
    const upd = updates(s);
    const found = !!s.server && s.server.has.size > 0;
    const dot = !found ? 'off' : offline ? 'bad' : problems.length ? 'warn' : 'ok';

    const openIt = () => live && found && setOpen(true);
    return (
        <>
            <div
                className={`menu-item mi-unraid${small ? ' small' : ''}${i.h === 1 ? ' flat' : ''}`}
                role="button"
                tabIndex={0}
                onClick={openIt}
                onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && openIt()}
                title={found ? `${name} – Details öffnen` : undefined}
            >
                <span className="mi-unraid-head">
                    <span className={`unraid-dot ${dot}`} />
                    <span className="mi-unraid-name">
                        {i.icon || '🖥️'} {name}
                    </span>
                    {found && !small && problems.length > 0 && <b className="unraid-warn">⚠ {problems.length}</b>}
                </span>
                {!found ? (
                    <span className="mi-unraid-empty">{s.loading ? '…' : `Keine Daten von ${instance}`}</span>
                ) : small ? (
                    <span className="mi-unraid-big">
                        {pct(cpu)}
                        <small>CPU</small>
                    </span>
                ) : (
                    <>
                        <div className="unraid-bars">
                            <Bar label="CPU" value={cpu} />
                            <Bar label="RAM" value={mem} />
                            {(i.h > 1 || i.w > 2) && <Bar label="Array" value={arr} warn={85} bad={95} />}
                        </div>
                        {wide && s.server && <DiskStrip s={s} disks={s.server.disks} />}
                        {wide && (
                            <div className="mi-unraid-facts">
                                {parity && <span title="Paritätsprüfung">🛡 {parity.paused ? 'pausiert' : pct(parity.progress)}</span>}
                                {docker && docker.all > 0 && (
                                    <span title="Docker-Container (laufend / alle)">
                                        🐳 {docker.run}/{docker.all}
                                    </span>
                                )}
                                {vms && vms.all > 0 && (
                                    <span title="VMs (laufend / alle)">
                                        💻 {vms.run}/{vms.all}
                                    </span>
                                )}
                                {upd > 0 && <span title="Container-Updates verfügbar">⬆ {upd}</span>}
                            </div>
                        )}
                        {tall && s.server && s.server.containers.length > 0 && (
                            <div className="mi-unraid-list" onClick={e => e.stopPropagation()}>
                                {s.server.containers.slice(0, Math.max(2, (i.h - 2) * 3)).map(c => (
                                    <GuestRow key={c.base} s={s} g={c} compact readOnly={!live || !!i.unraidReadOnly} />
                                ))}
                            </div>
                        )}
                    </>
                )}
            </div>
            {open && s.server && <UnraidDialog s={s} name={name} readOnly={!!i.unraidReadOnly} onClose={() => setOpen(false)} />}
        </>
    );
}

function DiskStrip({ s, disks }: { s: Server; disks: UnraidDisk[] }) {
    const shown = disks.filter(d => diskStatusHealth(s.at(`${d.base}.status`)) !== 'missing');
    if (!shown.length) return null;
    return (
        <div className="unraid-disks">
            {shown.map(d => {
                const temp = num(s.at(`${d.base}.temp`));
                const sleeping = s.at(`${d.base}.isSpinning`) === false;
                const h = diskStatusHealth(s.at(`${d.base}.status`));
                const t = diskTempLevel(temp, num(s.at(`${d.base}.warning`)), num(s.at(`${d.base}.critical`)));
                const name = diskName(d, s.at(`${d.base}.name`));
                const cls = h === 'bad' ? 'bad' : t === 'hot' ? 'bad' : t === 'warn' || h === 'warn' ? 'warn' : '';
                return (
                    <span key={d.base} className={`unraid-disk ${d.kind} ${cls}`} title={`${name}: ${diskStatusText(s.at(`${d.base}.status`))}${temp ? `, ${Math.round(temp)} °C` : ''}${sleeping ? ', schläft' : ''}`}>
                        <span className="unraid-disk-name">{shortDisk(name)}</span>
                        <span className="unraid-disk-temp">{sleeping || !temp ? '💤' : `${Math.round(temp)}°`}</span>
                    </span>
                );
            })}
        </div>
    );
}

/** "disk1" → "D1", "parity" → "P", "cache" → "C" */
function shortDisk(name: string) {
    const m = /^(disk|parity|cache)\s*(\d*)$/i.exec(name);
    if (!m) return name.length > 4 ? name.slice(0, 4) : name;
    return m[1][0].toUpperCase() + (m[2] || '');
}

// ---------------------------------------------------------------- containers / VMs

const RUN_ICON: Record<RunState, string> = { running: '●', paused: '❚❚', stopped: '○', unknown: '?' };

/** A button that asks once more before it acts (stopping something by accident hurts). */
function ConfirmButton({ label, ask, onGo, className, title, disabled }: { label: ReactNode; ask: string; onGo: () => void; className?: string; title?: string; disabled?: boolean }) {
    const [armed, setArmed] = useState(false);
    useEffect(() => {
        if (!armed) return;
        const t = setTimeout(() => setArmed(false), 3500);
        return () => clearTimeout(t);
    }, [armed]);
    return (
        <button
            className={`${className ?? ''}${armed ? ' armed' : ''}`}
            title={title}
            disabled={disabled}
            onClick={e => {
                e.stopPropagation();
                if (armed) {
                    setArmed(false);
                    onGo();
                } else setArmed(true);
            }}
        >
            {armed ? ask : label}
        </button>
    );
}

/** Waits for the state to change after a command (or a while), so the buttons show it is underway. */
function usePending(state: StateValue | undefined) {
    const [pending, setPending] = useState<StateValue | undefined | null>(null);
    useEffect(() => {
        if (pending === null) return;
        if (state !== pending) {
            setPending(null);
            return;
        }
        const t = setTimeout(() => setPending(null), 30_000);
        return () => clearTimeout(t);
    }, [state, pending]);
    return { busy: pending !== null, start: () => setPending(state ?? '') };
}

function GuestRow({ s, g, compact, readOnly, vm }: { s: Server; g: UnraidContainer | UnraidVm; compact?: boolean; readOnly: boolean; vm?: boolean }) {
    const stateV = s.at(`${g.base}.state`);
    const st = runState(stateV);
    const name = (typeof s.at(`${g.base}.name`) === 'string' && (s.at(`${g.base}.name`) as string)) || g.key;
    const update = !vm && s.at(`${g.base}.isUpdateAvailable`) === true;
    const status = !vm ? s.at(`${g.base}.status`) : undefined;
    const pend = usePending(stateV);
    const run = (cmd: UnraidCommand) => {
        const id = g.commands[cmd];
        if (!id) return;
        pend.start();
        void setStateValue(id, true);
    };
    const can = (cmd: UnraidCommand) => !readOnly && !!g.commands[cmd];
    const what = vm ? 'VM' : 'Container';
    return (
        <div className={`unraid-guest ${st}${pend.busy ? ' busy' : ''}`}>
            <span className="unraid-guest-state" title={RUN_TEXT[st]}>
                {RUN_ICON[st]}
            </span>
            <span className="unraid-guest-name">
                <span>{name}</span>
                {!compact && <small>{pend.busy ? 'wird ausgeführt …' : typeof status === 'string' && status ? status : RUN_TEXT[st]}</small>}
            </span>
            {update && (compact || st !== 'running' || !can('update')) && (
                <span className="unraid-update" title="Update verfügbar">
                    ⬆
                </span>
            )}
            <span className="unraid-guest-actions">
                {st === 'paused' && can('resume') && (
                    <button onClick={e => (e.stopPropagation(), run('resume'))} disabled={pend.busy} title="Fortsetzen">
                        ▶
                    </button>
                )}
                {st === 'stopped' && can('start') && (
                    <button onClick={e => (e.stopPropagation(), run('start'))} disabled={pend.busy} title={`${what} starten`}>
                        ▶
                    </button>
                )}
                {st === 'running' && !compact && (can('restart') || can('reboot')) && (
                    <ConfirmButton label="↻" ask="Neu starten?" title={`${what} neu starten`} disabled={pend.busy} onGo={() => run(can('restart') ? 'restart' : 'reboot')} />
                )}
                {st === 'running' && !compact && update && can('update') && (
                    <ConfirmButton label="⬆" ask="Aktualisieren?" className="update" title="Update verfügbar – Container aktualisieren" disabled={pend.busy} onGo={() => run('update')} />
                )}
                {(st === 'running' || st === 'paused') && can('stop') && (
                    <ConfirmButton label="■" ask="Stoppen?" className="stop" title={`${what} stoppen`} disabled={pend.busy} onGo={() => run('stop')} />
                )}
            </span>
        </div>
    );
}

// ---------------------------------------------------------------- dialog

type Tab = 'overview' | 'disks' | 'docker' | 'vms';
const TAB_KEY = 'vis3d.unraidTab';

function loadTab(): Tab {
    try {
        const t = localStorage.getItem(TAB_KEY);
        return t === 'disks' || t === 'docker' || t === 'vms' ? t : 'overview';
    } catch {
        return 'overview';
    }
}

function UnraidDialog({ s, name, readOnly, onClose }: { s: Server; name: string; readOnly: boolean; onClose: () => void }) {
    const server = s.server as UnraidServer;
    const [tab, setTabState] = useState<Tab>(loadTab);
    const setTab = (t: Tab) => {
        setTabState(t);
        try {
            localStorage.setItem(TAB_KEY, t);
        } catch {
            /* this visit only */
        }
    };
    useEffect(() => {
        const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
        window.addEventListener('keydown', key);
        return () => window.removeEventListener('keydown', key);
    }, [onClose]);
    const tabs: [Tab, string, boolean][] = [
        ['overview', 'Übersicht', true],
        ['disks', `Platten (${server.disks.length})`, server.disks.length > 0],
        ['docker', `Docker (${server.containers.length})`, server.containers.length > 0],
        ['vms', `VMs (${server.vms.length})`, server.vms.length > 0],
    ];
    const shown = tabs.find(t => t[0] === tab)?.[2] ? tab : 'overview';
    const url = s.get('server.localurl');
    const href = typeof url === 'string' && /^https?:\/\//i.test(url) ? url : undefined;
    return createPortal(
        <div className="modal-backdrop" onClick={onClose}>
            <div className="modal unraid-dialog" onClick={e => e.stopPropagation()}>
                <header>
                    <h2>🖥️ {name}</h2>
                    {href && (
                        <a className="unraid-link" href={href} target="_blank" rel="noreferrer noopener" title="Weboberfläche von Unraid öffnen">
                            🔗 Web-UI
                        </a>
                    )}
                    <span className="spacer" />
                    <button onClick={onClose} aria-label="Schließen">
                        ✕
                    </button>
                </header>
                <div className="unraid-tabs" role="tablist">
                    {tabs
                        .filter(t => t[2])
                        .map(([t, label]) => (
                            <button key={t} role="tab" aria-selected={shown === t} className={shown === t ? 'active' : ''} onClick={() => setTab(t)}>
                                {label}
                            </button>
                        ))}
                </div>
                <div className="unraid-body">
                    {shown === 'overview' && <Overview s={s} />}
                    {shown === 'disks' && <DiskTable s={s} />}
                    {shown === 'docker' && <GuestList s={s} list={server.containers} readOnly={readOnly} />}
                    {shown === 'vms' && <GuestList s={s} list={server.vms} readOnly={readOnly} vm />}
                </div>
            </div>
        </div>,
        document.body,
    );
}

function Overview({ s }: { s: Server }) {
    const problems = problemsOf(s);
    const arr = arrayStateText(s.get('array.state'));
    const parity = parityNow(s.get);
    const memUsed = num(s.get('metrics.memory.usedGb'));
    const memTotal = num(s.get('metrics.memory.totalGb'));
    const up = uptimeText(s.get('info.os.bootTime'));
    const release = s.get('info.os.release');
    const ip = s.get('server.lanip');
    const pErr = num(s.get('array.parityCheck.errors'));
    const last = s.get('array.parityCheck.lastDate');
    const unread = { alert: num(s.get('notifications.unread.alert')) ?? 0, warning: num(s.get('notifications.unread.warning')) ?? 0, total: num(s.get('notifications.unread.total')) ?? 0 };
    const docker = counts(s, s.server!.containers);
    const vms = counts(s, s.server!.vms);
    return (
        <>
            {problems.length > 0 && (
                <ul className="unraid-problems">
                    {problems.map(p => (
                        <li key={p.key}>
                            ⚠ <b>{p.title.replace(/^Unraid:\s*/, '')}</b> {p.detail}
                        </li>
                    ))}
                </ul>
            )}
            <div className="unraid-bars big">
                <Bar label="CPU" value={num(s.get('metrics.cpu.percentTotal'))} />
                <Bar label="RAM" value={num(s.get('metrics.memory.percentTotal'))} text={memUsed !== undefined && memTotal ? `${pct(num(s.get('metrics.memory.percentTotal')))} · ${memUsed.toFixed(1).replace('.', ',')} / ${Math.round(memTotal)} GB` : undefined} />
                <Bar
                    label="Array"
                    value={num(s.get('array.capacity.percentUsed'))}
                    warn={85}
                    bad={95}
                    text={`${pct(num(s.get('array.capacity.percentUsed')))} · ${formatGb(num(s.get('array.capacity.freeGb')))} frei`}
                />
            </div>
            <dl className="unraid-facts">
                <dt>Array</dt>
                <dd className={arr.ok ? '' : 'bad'}>
                    {arr.text}
                    {num(s.get('array.capacity.totalGb')) ? ` · ${formatGb(num(s.get('array.capacity.usedGb')))} von ${formatGb(num(s.get('array.capacity.totalGb')))} belegt` : ''}
                </dd>
                <dt>Parität</dt>
                <dd className={pErr ? 'bad' : ''}>
                    {parity ? `Prüfung ${parity.paused ? 'pausiert' : 'läuft'}${parity.progress !== undefined ? ` (${pct(parity.progress)})` : ''}` : 'keine Prüfung aktiv'}
                    {pErr ? ` · ${pErr} Fehler` : ''}
                    {!parity && typeof last === 'string' && last ? ` · zuletzt ${formatDate(last)}` : ''}
                </dd>
                {docker.all > 0 && (
                    <>
                        <dt>Docker</dt>
                        <dd>
                            {docker.run} von {docker.all} laufen{updates(s) ? ` · ${updates(s)} Update${updates(s) === 1 ? '' : 's'} verfügbar` : ''}
                        </dd>
                    </>
                )}
                {vms.all > 0 && (
                    <>
                        <dt>VMs</dt>
                        <dd>
                            {vms.run} von {vms.all} laufen
                        </dd>
                    </>
                )}
                {unread.total > 0 && (
                    <>
                        <dt>Meldungen</dt>
                        <dd className={unread.alert ? 'bad' : unread.warning ? 'warn' : ''}>
                            {unread.total} ungelesen{unread.alert ? ` · ${unread.alert} Alarm` : ''}
                            {unread.warning ? ` · ${unread.warning} Warnung${unread.warning === 1 ? '' : 'en'}` : ''}
                        </dd>
                    </>
                )}
                {up && (
                    <>
                        <dt>Laufzeit</dt>
                        <dd>{up}</dd>
                    </>
                )}
                {(typeof release === 'string' || typeof ip === 'string') && (
                    <>
                        <dt>System</dt>
                        <dd>{[typeof release === 'string' && release ? `Unraid ${release}` : '', typeof ip === 'string' ? ip : ''].filter(Boolean).join(' · ')}</dd>
                    </>
                )}
            </dl>
        </>
    );
}

function formatDate(v: string) {
    const t = Date.parse(v);
    return Number.isFinite(t) ? new Date(t).toLocaleDateString('de-DE') : v;
}

function DiskTable({ s }: { s: Server }) {
    return (
        <div className="unraid-disk-table">
            {s.server!.disks.map(d => {
                const at = (f: string) => s.at(`${d.base}.${f}`);
                const status = at('status');
                const h = diskStatusHealth(status);
                const temp = num(at('temp'));
                const t = diskTempLevel(temp, num(at('warning')), num(at('critical')));
                const sleeping = at('isSpinning') === false;
                const used = num(at('fsUsedPercent'));
                const size = num(at('sizeGb')) ?? num(at('fsSizeGb'));
                const errors = num(at('numErrors')) ?? 0;
                const dev = at('device');
                return (
                    <div key={d.base} className={`unraid-disk-row ${h}`}>
                        <span className="unraid-disk-kind">{d.kind === 'parity' ? '🛡' : d.kind === 'cache' ? '⚡' : '💽'}</span>
                        <span className="unraid-disk-title">
                            <b>{diskName(d, at('name'))}</b>
                            <small>
                                {[typeof dev === 'string' ? dev : '', size ? formatGb(size) : '', h !== 'ok' ? diskStatusText(status) : ''].filter(Boolean).join(' · ')}
                                {errors > 0 && <span className="bad"> · {errors} Fehler</span>}
                            </small>
                        </span>
                        <span className={`unraid-disk-t ${t}`}>{h === 'missing' ? '' : sleeping || !temp ? '💤' : `${Math.round(temp)} °C`}</span>
                        {used !== undefined ? (
                            <span className={`unraid-bar-track mini${level(used, 85, 95)}`} title={`${pct(used)} belegt`}>
                                <span style={{ width: `${Math.min(100, used)}%` }} />
                            </span>
                        ) : (
                            <span />
                        )}
                    </div>
                );
            })}
        </div>
    );
}

function GuestList({ s, list, readOnly, vm }: { s: Server; list: (UnraidContainer | UnraidVm)[]; readOnly: boolean; vm?: boolean }) {
    const updateAll = s.server!.has.has('docker.commands.updateAll') ? `${s.server!.instance}.docker.commands.updateAll` : '';
    const n = vm ? 0 : updates(s);
    return (
        <div className="unraid-guests">
            {!vm && !readOnly && updateAll && n > 0 && (
                <div className="unraid-guests-head">
                    <span>
                        ⬆ {n} Update{n === 1 ? '' : 's'} verfügbar
                    </span>
                    <ConfirmButton label="Alle aktualisieren" ask="Wirklich alle?" onGo={() => void setStateValue(updateAll, true)} />
                </div>
            )}
            {list.map(g => (
                <GuestRow key={g.base} s={s} g={g} readOnly={readOnly} vm={vm} />
            ))}
        </div>
    );
}

// ---------------------------------------------------------------- designer

export function UnraidItemProps({ item: i, onChange }: { item: MenuItem; onChange: (p: Partial<MenuItem>) => void }) {
    const ids = useUnraidDatapoints();
    const found = ids ? unraidInstances(ids) : [];
    const cur = i.unraidInstance || DEFAULT_UNRAID;
    const options = found.includes(cur) ? found : [cur, ...found];
    return (
        <>
            <label className="field compact">
                <span>Instanz</span>
                <select value={cur} onChange={e => onChange({ unraidInstance: e.target.value === DEFAULT_UNRAID ? undefined : e.target.value })}>
                    {options.map(o => (
                        <option key={o} value={o}>
                            {o}
                            {ids && !found.includes(o) ? ' (keine Daten)' : ''}
                        </option>
                    ))}
                </select>
            </label>
            <label className="field check">
                <input type="checkbox" checked={!!i.unraidReadOnly} onChange={e => onChange({ unraidReadOnly: e.target.checked || undefined })} />
                Nur anzeigen (Container und VMs nicht starten/stoppen)
            </label>
            <div className="hint-small">
                Zeigt einen Unraid-Server des Adapters „unraid“: 1×1 CPU-Last, 2×1 CPU/RAM, ab 3×2 zusätzlich Array, Platten (Temperatur, 💤 = schläft),
                Paritätsprüfung, laufende Container/VMs und Updates, ab 3×3 die Container mit Start/Stopp. Ein Tipp öffnet die Details. Im Adapter müssen die
                Bereiche (Platten, Docker, VMs) aktiviert sein. Probleme (Platten-Fehler, zu heiß, Array nicht gestartet, Paritätsfehler) erscheinen im
                Systemstatus.
            </div>
        </>
    );
}
