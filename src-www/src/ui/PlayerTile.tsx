/**
 * Menu element "Musik": a player of the squeezeboxrpc adapter with its cover
 * (also blurred as the background), title, progress, play/pause/skip,
 * shuffle/repeat, power, volume and – when tall enough – the presets.
 */
import { useEffect, useState, type CSSProperties } from 'react';
import type { MenuItem } from '../model/types';
import { setStateValue, useConnection, useStateValue } from '../iobroker/connect';
import { MusicBrowser, type MusicTab } from './MusicBrowser';
import { formatTrackTime, nextCycle, num, playerIds, playMode } from '../model/player';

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
    const base = i.playerId ?? '';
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
    const cover = typeof artwork === 'string' && artwork.trim() ? artwork : '';
    useEffect(() => setCoverOk(true), [cover]);

    const off = powerV !== undefined && num(powerV, 1) === 0;
    const offline = connected !== undefined && num(connected, 1) === 0;
    const write = (id: string, v: string | number | boolean) => live && setStateValue(id, v);
    const small = i.h < 2;
    const big = i.h >= 3;
    const presets = Math.max(0, Math.min(6, i.presets ?? 0));
    const showCover = cover && coverOk;
    const style = (showCover ? { '--cover': `url("${cover.replace(/"/g, '%22')}")` } : {}) as CSSProperties;
    const line2 = [artist, album].filter(x => typeof x === 'string' && x).join(' · ') || (typeof radio === 'string' ? radio : '');

    if (!base) {
        return (
            <div className="menu-item mi-player empty">
                <span className="mi-label">🎵 {i.label}</span>
                <span className="mi-state">Player im Designer wählen</span>
            </div>
        );
    }

    const coverImg = (
        <div className="mp-cover">
            {showCover ? <img src={cover} alt="" onError={() => setCoverOk(false)} draggable={false} /> : <span>🎵</span>}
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
        <div className={`menu-item mi-player ${small ? 'row' : ''} ${big ? 'big' : ''} ${showCover ? 'has-cover' : ''} ${playing ? 'playing' : ''}`} style={style}>
            <div className="mp-bg" />
            {small ? (
                <div className="mp-row">
                    {coverImg}
                    <div className="mp-text">
                        <b>{typeof title === 'string' && title ? title : i.label}</b>
                        {line2 && <span>{line2}</span>}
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
                                {i.icon ?? '🎵'} {i.label}
                                {offline ? ' · getrennt' : off ? ' · aus' : ''}
                            </span>
                            <b>{typeof title === 'string' && title ? title : mode === 'stop' ? 'Gestoppt' : '–'}</b>
                            {line2 && <span>{line2}</span>}
                        </div>
                        <button className={`mp-power ${off ? '' : 'on'}`} title={off ? 'Einschalten' : 'Ausschalten'} onClick={() => write(p.power, off ? 1 : 0)}>
                            ⏻
                        </button>
                    </div>
                    <div className="mp-progress" title={`${formatTrackTime(elapsed)} / ${formatTrackTime(duration)}`}>
                        <span className="mp-time">{formatTrackTime(elapsed)}</span>
                        <div className="mp-bar">
                            <div style={{ width: `${duration > 0 ? Math.min(100, (elapsed / duration) * 100) : 0}%` }} />
                        </div>
                        <span className="mp-time">{duration > 0 ? formatTrackTime(duration) : '∞'}</span>
                    </div>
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
                            disabled={!live}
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
            {browse && <MusicBrowser playerBase={base} playerName={i.label || base.slice(base.lastIndexOf('.') + 1)} artwork={artwork} live={live} startTab={browse} onClose={() => setBrowse(null)} />}
        </div>
    );
}
