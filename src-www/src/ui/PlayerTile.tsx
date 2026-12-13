/**
 * Menu element "Musik": a player of the squeezeboxrpc adapter with its cover
 * (also blurred as the background), title, progress, play/pause/skip,
 * shuffle/repeat, power, volume and – when tall enough – the presets.
 */
import { useEffect, useId, useState, type CSSProperties } from 'react';
import { create } from 'zustand';
import type { MenuItem } from '../model/types';
import type { Backend } from '../iobroker/backend';
import { setExtraSubscriptions, setStateValue, useConnection, useStateValue } from '../iobroker/connect';
import { MusicBrowser, type MusicTab } from './MusicBrowser';
import { BigPlayer, useBigOpen } from './BigPlayer';
import { findPlayers, formatTrackTime, nextCycle, num, playerIds, playerReadIds, playMode } from '../model/player';

type Player = { base: string; name: string };

/**
 * The players of the squeezeboxrpc adapter, shared by all tiles. Looked up
 * again after the connection to ioBroker came back and – while none was found
 * (adapter not yet running) – every half minute, so a tile comes to life by
 * itself.
 */
const usePlayerList = create<{ backend: Backend | null; list: Player[] | null; at: number; busy: boolean }>(() => ({ backend: null, list: null, at: 0, busy: false }));
export const PLAYER_RETRY_MS = 30_000;

function refreshPlayers(backend: Backend, force = false) {
    const st = usePlayerList.getState();
    if (st.busy && st.backend === backend) return;
    if (!force && st.backend === backend && st.list !== null && (st.list.length > 0 || Date.now() - st.at < PLAYER_RETRY_MS)) return;
    usePlayerList.setState({ backend, busy: true, ...(st.backend !== backend ? { list: null } : {}) });
    backend
        .listDatapoints()
        .then(l => findPlayers(l.map(d => d.id)))
        .catch(() => usePlayerList.getState().list ?? [])
        .then(list => usePlayerList.getState().backend === backend && usePlayerList.setState({ list, at: Date.now(), busy: false }));
}

export function usePlayers(enabled = true): Player[] | null {
    const backend = useConnection(s => s.backend);
    const connected = useConnection(s => s.connected);
    const list = usePlayerList(s => (s.backend === backend ? s.list : null));
    useEffect(() => {
        if (!enabled || !backend || !connected) return;
        // (again) connected: look them up afresh, then keep looking while there are none
        refreshPlayers(backend, usePlayerList.getState().backend === backend && Date.now() - usePlayerList.getState().at > 5000);
        const t = setInterval(() => refreshPlayers(backend), PLAYER_RETRY_MS);
        return () => clearInterval(t);
    }, [backend, connected, enabled]);
    return enabled ? list : null;
}

const PICK_KEY = 'vis3d.player.';
function storedPick(itemId: string): string | null {
    try {
        return localStorage.getItem(PICK_KEY + itemId);
    } catch {
        return null;
    }
}

/**
 * The player a tile shows: the configured one, or – for a generic tile
 * (`playerPick`) – the one chosen on this device (kept per widget), else the
 * configured start player, else the first one found. A chosen player is
 * subscribed here, as the project's subscriptions only know `playerId`.
 */
function useTilePlayer(i: MenuItem) {
    const players = usePlayers(!!i.playerPick);
    const [picked, setPicked] = useState<string | null>(() => (i.playerPick ? storedPick(i.id) : null));
    const key = useId();
    let base = i.playerId ?? '';
    if (i.playerPick && players) {
        const valid = (b: string | null | undefined) => !!b && players.some(p => p.base === b);
        base = valid(picked) ? picked! : valid(i.playerId) ? i.playerId! : (players[0]?.base ?? base);
    }
    const subscribe = i.playerPick && base !== i.playerId ? base : '';
    useEffect(() => {
        if (!subscribe) return;
        setExtraSubscriptions(playerReadIds(subscribe), `player:${key}`);
        return () => setExtraSubscriptions([], `player:${key}`);
    }, [subscribe, key]);
    const pick = (b: string) => {
        setPicked(b);
        try {
            localStorage.setItem(PICK_KEY + i.id, b);
        } catch {
            /* private mode: only for this session */
        }
    };
    const name = players?.find(p => p.base === base)?.name;
    return { base, players: i.playerPick ? players : null, pick, name };
}

/** The player's name as a native select (works well on touch screens). */
function PlayerPicker({ players, base, label, onPick, compact }: { players: Player[]; base: string; label: string; onPick: (b: string) => void; compact?: boolean }) {
    return (
        <label className={`mp-pick ${compact ? 'compact' : ''}`} title="Player wählen" onClick={e => e.stopPropagation()}>
            {!compact && <span>{label}</span>}
            <span className="mp-pick-caret">▾</span>
            <select value={base} onChange={e => onPick(e.target.value)} aria-label="Player wählen">
                {players.map(p => (
                    <option key={p.base} value={p.base}>
                        {p.name}
                    </option>
                ))}
            </select>
        </label>
    );
}

/** Elapsed seconds, counted on between the adapter's reports while playing. */
function useElapsed(id: string, stateId: string, playing: boolean, duration: number): number {
    const info = useConnection(s => s.values[id]);
    // counting starts at the later of the last time report and the last play/pause change
    const since = useConnection(s => Math.max(s.values[id]?.ts ?? 0, s.values[stateId]?.ts ?? 0));
    const [, tick] = useState(0);
    useEffect(() => {
        if (!playing) return;
        const t = setInterval(() => tick(n => n + 1), 1000);
        return () => clearInterval(t);
    }, [playing]);
    const base = num(info?.val, 0);
    if (!playing || !info) return base;
    const sec = base + Math.max(0, Date.now() - since) / 1000;
    return duration > 0 ? Math.min(duration, sec) : sec;
}

export function PlayerTile({ item: i, live }: { item: MenuItem; live: boolean }) {
    const { base, players, pick, name } = useTilePlayer(i);
    const label = (i.playerPick && name) || i.label;
    const picker = players && players.length > 1 ? players : null;
    const p = playerIds(base || 'x');
    const mode = playMode(useStateValue(base ? p.state : undefined));
    const title = useStateValue(base ? p.title : undefined);
    const artist = useStateValue(base ? p.artist : undefined);
    const album = useStateValue(base ? p.album : undefined);
    const radio = useStateValue(base ? p.radio : undefined);
    const artwork = useStateValue(base ? p.artwork : undefined);
    const volume = num(useStateValue(base ? p.volume : undefined), 0);
    const powerV = useStateValue(base ? p.power : undefined);
    const duration = num(useStateValue(base ? p.duration : undefined), 0);
    const shuffle = num(useStateValue(base ? p.shuffle : undefined), 0);
    const repeat = num(useStateValue(base ? p.repeat : undefined), 0);
    const connected = useStateValue(base ? p.connected : undefined);
    const playing = mode === 'play';
    const elapsed = useElapsed(p.time, p.state, playing, duration);
    const [vol, setVol] = useState<number | null>(null);
    const [coverOk, setCoverOk] = useState(true);
    const [browse, setBrowse] = useState<MusicTab | null>(null);
    // the large player window: a tap on the tile (not on a control) or ⤢
    const [bigOpen, setBigOpen, onTap] = useBigOpen();
    const cover = typeof artwork === 'string' && artwork.trim() ? artwork : '';
    useEffect(() => setCoverOk(true), [cover]);

    const off = powerV !== undefined && num(powerV, 1) === 0;
    const offline = connected !== undefined && num(connected, 1) === 0;
    const ioOk = useConnection(s => s.connected);
    const hasState = useConnection(s => !!base && s.values[p.state] !== undefined);
    // a player whose datapoints stay silent is not there (adapter stopped, player renamed)
    const [late, setLate] = useState(false);
    useEffect(() => {
        setLate(false);
        if (!base || hasState) return;
        const t = setTimeout(() => setLate(true), 4000);
        return () => clearTimeout(t);
    }, [base, hasState]);
    const write = (id: string, v: string | number | boolean) => live && !offline && hasState && ioOk && setStateValue(id, v);
    const small = i.h < 2;
    const big = i.h >= 3;
    const presets = Math.max(0, Math.min(6, i.presets ?? 0));
    const showCover = cover && coverOk;
    const style = (showCover ? { '--cover': `url("${cover.replace(/"/g, '%22')}")` } : {}) as CSSProperties;
    const line2 = [artist, album].filter(x => typeof x === 'string' && x).join(' · ') || (typeof radio === 'string' ? radio : '');

    // not ready – shown alike, as the player looks when it is not connected: dimmed, with what is going on
    const status = playerStatus({ base, pick: !!i.playerPick, players, ioOk, hasState, late, offline });
    const waiting = !!status;
    const noData = !base || !hasState;
    const skeleton = (w: string) => <span className="mp-skel" style={{ width: w }} />;
    const titleText = noData ? (small ? status?.text : skeleton('70%')) : typeof title === 'string' && title ? title : small ? label : mode === 'stop' ? 'Gestoppt' : '–';
    const subText = noData ? (small ? null : skeleton('45%')) : line2;

    const coverImg = (
        <div className="mp-cover">
            {showCover && !noData ? <img src={cover} alt="" onError={() => setCoverOk(false)} draggable={false} /> : <span>🎵</span>}
            {small && picker && <PlayerPicker players={picker} base={base} label={label} onPick={pick} compact />}
        </div>
    );
    const playButton = (
        <button className="mp-play" title={playing ? 'Pause' : 'Abspielen'} onClick={() => write(p.state, playing ? 0 : 1)}>
            {playing ? '❚❚' : '▶'}
        </button>
    );
    const nextButton = (
        <button title="Nächster Titel" onClick={() => write(p.next, true)}>
            ⏭
        </button>
    );

    return (
        <div
            className={`menu-item mi-player ${small ? 'row' : ''} ${big ? 'big' : ''} ${showCover && !noData ? 'has-cover' : ''} ${playing && !waiting ? 'playing' : ''} ${waiting ? 'waiting' : ''}`}
            style={noData ? undefined : style}
            title={status ? [status.text, status.hint].filter(Boolean).join(' – ') : live ? 'Antippen: großer Player' : undefined}
            onClick={live && base ? onTap : undefined}
        >
            <div className="mp-bg" />
            {small ? (
                <div className="mp-row">
                    {coverImg}
                    <div className="mp-text">
                        <b>{titleText}</b>
                        {(noData ? status && label : line2) && <span>{noData ? label : line2}</span>}
                    </div>
                    {playButton}
                    {nextButton}
                </div>
            ) : (
                <>
                    <div className="mp-head">
                        {coverImg}
                        <div className="mp-text">
                            <span className="mp-name">
                                {i.icon ?? '🎵'} {picker ? <PlayerPicker players={picker} base={base} label={label} onPick={pick} /> : label}
                                {!waiting && off ? ' · aus' : ''}
                            </span>
                            <b>{titleText}</b>
                            {subText && <span>{subText}</span>}
                        </div>
                        <button className={`mp-power ${off ? '' : 'on'}`} title={off ? 'Einschalten' : 'Ausschalten'} onClick={() => write(p.power, off ? 1 : 0)}>
                            ⏻
                        </button>
                    </div>
                    {status ? (
                        <div className="mp-status" role="status">
                            {status.spin && <span className="spinner" />}
                            <b>{status.text}</b>
                            {status.hint && <span>{status.hint}</span>}
                        </div>
                    ) : (
                        <div className="mp-progress" title={`${formatTrackTime(elapsed)} / ${formatTrackTime(duration)}`}>
                            <span className="mp-time">{formatTrackTime(elapsed)}</span>
                            <div className="mp-bar">
                                <div style={{ width: `${duration > 0 ? Math.min(100, (elapsed / duration) * 100) : 0}%` }} />
                            </div>
                            <span className="mp-time">{duration > 0 ? formatTrackTime(duration) : '∞'}</span>
                        </div>
                    )}
                    <div className="mp-controls">
                        <button className={shuffle ? 'on' : ''} title={['Zufall aus', 'Zufall: Playlist', 'Zufall: Alben'][shuffle] ?? 'Zufall'} onClick={() => write(p.shuffle, nextCycle(shuffle))}>
                            🔀
                        </button>
                        <button title="Vorheriger Titel" onClick={() => write(p.prev, true)}>
                            ⏮
                        </button>
                        {playButton}
                        {nextButton}
                        <button className={repeat ? 'on' : ''} title={['Wiederholen aus', 'Titel wiederholen', 'Playlist wiederholen'][repeat] ?? 'Wiederholen'} onClick={() => write(p.repeat, nextCycle(repeat))}>
                            {repeat === 1 ? '🔂' : '🔁'}
                        </button>
                    </div>
                    <div className="mp-volume">
                        <span>{(vol ?? volume) === 0 ? '🔇' : '🔈'}</span>
                        <input
                            type="range"
                            min={0}
                            max={100}
                            step={1}
                            value={vol ?? volume}
                            disabled={!live || waiting}
                            onChange={e => setVol(Number(e.target.value))}
                            onPointerUp={() => {
                                if (vol !== null) write(p.volume, vol);
                                setVol(null);
                            }}
                            onKeyUp={() => {
                                if (vol !== null) write(p.volume, vol);
                                setVol(null);
                            }}
                        />
                        <span className="mp-vol">{vol ?? volume}</span>
                        <button className="mp-browse" title="Favoriten" onClick={() => setBrowse('favorites')}>
                            ⭐
                        </button>
                        <button className="mp-browse" title="Bibliothek" onClick={() => setBrowse('artists')}>
                            📚
                        </button>
                        <button className="mp-browse" title="Großer Player" onClick={() => live && base && setBigOpen(true)}>
                            ⤢
                        </button>
                    </div>
                    {big && presets > 0 && (
                        <div className="mp-presets">
                            {Array.from({ length: presets }, (_, n) => (
                                <button key={n} title={`Preset ${n + 1}`} onClick={() => write(p.preset(n + 1), true)}>
                                    {n + 1}
                                </button>
                            ))}
                        </div>
                    )}
                </>
            )}
            {bigOpen && live && (
                <BigPlayer
                    label={label}
                    picker={picker ? <PlayerPicker players={picker} base={base} label={label} onPick={pick} /> : null}
                    p={p}
                    playing={playing}
                    stopped={mode === 'stop'}
                    title={typeof title === 'string' ? title : ''}
                    artist={typeof artist === 'string' ? artist : ''}
                    album={typeof album === 'string' ? album : ''}
                    radio={typeof radio === 'string' ? radio : ''}
                    cover={cover}
                    elapsed={elapsed}
                    duration={duration}
                    shuffle={shuffle}
                    repeat={repeat}
                    volume={volume}
                    off={off}
                    status={status}
                    presets={presets}
                    write={(id, v) => v !== null && write(id, v)}
                    onBrowse={t => setBrowse(t)}
                    onClose={() => setBigOpen(false)}
                />
            )}
            {browse && !waiting && <MusicBrowser playerBase={base} playerName={label || base.slice(base.lastIndexOf('.') + 1)} artwork={artwork} live={live} startTab={browse} onClose={() => setBrowse(null)} />}
        </div>
    );
}

type Status = { text: string; hint?: string; spin?: boolean };

/** What keeps the tile from showing a player: nothing (null), or what it waits for. */
export function playerStatus(o: { base: string; pick: boolean; players: Player[] | null; ioOk: boolean; hasState: boolean; late: boolean; offline: boolean }): Status | null {
    if (!o.ioOk) return { text: 'ioBroker getrennt', hint: 'verbindet automatisch neu', spin: true };
    if (!o.base) {
        if (o.pick && o.players === null) return { text: 'Suche Player …', spin: true };
        if (o.pick) return { text: 'Kein Player gefunden', hint: 'squeezeboxrpc läuft? Es wird weiter gesucht', spin: true };
        return { text: 'Kein Player gewählt', hint: 'im Designer (✎) einen Player wählen' };
    }
    if (!o.hasState) return o.late ? { text: 'Player nicht erreichbar', hint: 'squeezeboxrpc läuft? Wartet auf den Player', spin: true } : { text: 'Verbinde …', spin: true };
    if (o.offline) return { text: 'Player getrennt', hint: 'verbindet sich wieder, sobald er sich am Server meldet', spin: true };
    return null;
}
