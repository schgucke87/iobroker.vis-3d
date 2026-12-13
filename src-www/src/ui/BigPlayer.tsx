/**
 * The music widget as a large player in its own window: big cover (also
 * blurred as the background), title, artist and album, a progress bar to seek,
 * large controls, volume, presets and the library.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { StateValue } from '../iobroker/backend';
import { formatTrackTime, nextCycle, type playerIds } from '../model/player';
import { cmdGeneralValue } from '../model/lms';

export interface BigPlayerProps {
    label: string;
    /** The player picker (generic widget with several players), or null. */
    picker: ReactNode;
    p: ReturnType<typeof playerIds>;
    playing: boolean;
    stopped: boolean;
    title: string;
    artist: string;
    album: string;
    radio: string;
    cover: string;
    elapsed: number;
    duration: number;
    shuffle: number;
    repeat: number;
    volume: number;
    off: boolean;
    /** What keeps it from playing (disconnected …), or null. */
    status: { text: string; hint?: string; spin?: boolean } | null;
    presets: number;
    write: (id: string, v: StateValue) => void;
    onBrowse: (tab: 'favorites' | 'artists') => void;
    onClose: () => void;
}

export function BigPlayer(b: BigPlayerProps) {
    const { p, write, onClose } = b;
    const [coverOk, setCoverOk] = useState(true);
    const [vol, setVol] = useState<number | null>(null);
    const [seek, setSeek] = useState<number | null>(null);
    useEffect(() => setCoverOk(true), [b.cover]);
    useEffect(() => {
        const key = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
            else if (e.key === ' ' && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)) {
                e.preventDefault();
                write(p.state, b.playing ? 0 : 1);
            }
        };
        window.addEventListener('keydown', key);
        return () => window.removeEventListener('keydown', key);
    }, [onClose, write, p.state, b.playing]);
    const showCover = !!b.cover && coverOk;
    const style = (showCover ? { '--cover': `url("${b.cover.replace(/"/g, '%22')}")` } : {}) as CSSProperties;
    const canSeek = b.duration > 0 && !b.status;
    const shown = seek ?? b.elapsed;
    const sub = [b.artist, b.album].filter(Boolean);
    const commitVol = () => {
        if (vol !== null) write(p.volume, vol);
        setVol(null);
    };
    const commitSeek = () => {
        // LMS: "<player> time <seconds>" – through the player's cmdGeneral
        if (seek !== null) write(p.cmdGeneral, cmdGeneralValue(['time', Math.round(seek)]));
        setSeek(null);
    };
    return createPortal(
        <div
            className="modal-backdrop bp-backdrop"
            onClick={e => {
                e.stopPropagation();
                onClose();
            }}
        >
            <div className={`bp${showCover ? ' has-cover' : ''}${b.playing && !b.status ? ' playing' : ''}${b.status ? ' waiting' : ''}`} style={style} onClick={e => e.stopPropagation()} role="dialog" aria-label={`Player ${b.label}`}>
                <div className="bp-bg" />
                <header className="bp-head">
                    <span className="bp-name">🎵 {b.picker ?? b.label}</span>
                    <button className={`bp-power ${b.off ? '' : 'on'}`} title={b.off ? 'Einschalten' : 'Ausschalten'} onClick={() => write(p.power, b.off ? 1 : 0)}>
                        ⏻
                    </button>
                    <button className="bp-close" onClick={onClose} aria-label="Schließen" title="Schließen (Esc)">
                        ✕
                    </button>
                </header>
                <div className="bp-main">
                    <div className="bp-cover">{showCover ? <img src={b.cover} alt="" onError={() => setCoverOk(false)} draggable={false} /> : <span>🎵</span>}</div>
                    <div className="bp-side">
                        <div className="bp-text">
                            <b title={b.title}>{b.status ? b.status.text : b.title || (b.stopped ? 'Gestoppt' : '–')}</b>
                            {b.status ? (
                                b.status.hint && <span>{b.status.hint}</span>
                            ) : (
                                <>
                                    {sub.length > 0 && <span title={sub.join(' · ')}>{sub.join(' · ')}</span>}
                                    {b.radio && <small>📻 {b.radio}</small>}
                                </>
                            )}
                        </div>
                        <div className="bp-progress">
                            <input
                                type="range"
                                min={0}
                                max={Math.max(1, b.duration)}
                                step={1}
                                value={Math.min(shown, Math.max(1, b.duration))}
                                disabled={!canSeek}
                                aria-label="Position"
                                style={{ '--pos': `${b.duration > 0 ? Math.min(100, (shown / b.duration) * 100) : 0}%` } as CSSProperties}
                                onChange={e => setSeek(Number(e.target.value))}
                                onPointerUp={commitSeek}
                                onKeyUp={commitSeek}
                            />
                            <div className="bp-times">
                                <span>{formatTrackTime(shown)}</span>
                                <span>{b.duration > 0 ? `−${formatTrackTime(Math.max(0, b.duration - shown))}` : '∞'}</span>
                            </div>
                        </div>
                        <div className="bp-controls">
                            <button className={b.shuffle ? 'on' : ''} title={['Zufall aus', 'Zufall: Playlist', 'Zufall: Alben'][b.shuffle] ?? 'Zufall'} onClick={() => write(p.shuffle, nextCycle(b.shuffle))}>
                                🔀
                            </button>
                            <button className="bp-skip" title="Vorheriger Titel" onClick={() => write(p.prev, true)}>
                                ⏮
                            </button>
                            <button className="bp-play" title={b.playing ? 'Pause' : 'Abspielen'} onClick={() => write(p.state, b.playing ? 0 : 1)}>
                                {b.playing ? '❚❚' : '▶'}
                            </button>
                            <button className="bp-skip" title="Nächster Titel" onClick={() => write(p.next, true)}>
                                ⏭
                            </button>
                            <button className={b.repeat ? 'on' : ''} title={['Wiederholen aus', 'Titel wiederholen', 'Playlist wiederholen'][b.repeat] ?? 'Wiederholen'} onClick={() => write(p.repeat, nextCycle(b.repeat))}>
                                {b.repeat === 1 ? '🔂' : '🔁'}
                            </button>
                        </div>
                        <div className="bp-volume">
                            <button title="Leiser" onClick={() => write(p.volume, Math.max(0, b.volume - 5))}>
                                {(vol ?? b.volume) === 0 ? '🔇' : '🔈'}
                            </button>
                            <input
                                type="range"
                                min={0}
                                max={100}
                                step={1}
                                value={vol ?? b.volume}
                                aria-label="Lautstärke"
                                style={{ '--pos': `${vol ?? b.volume}%` } as CSSProperties}
                                onChange={e => setVol(Number(e.target.value))}
                                onPointerUp={commitVol}
                                onKeyUp={commitVol}
                            />
                            <button title="Lauter" onClick={() => write(p.volume, Math.min(100, b.volume + 5))}>
                                🔊
                            </button>
                            <span className="bp-vol">{vol ?? b.volume}</span>
                        </div>
                        <div className="bp-extra">
                            {Array.from({ length: b.presets }, (_, n) => (
                                <button key={n} className="bp-preset" title={`Preset ${n + 1}`} onClick={() => write(p.preset(n + 1), true)}>
                                    {n + 1}
                                </button>
                            ))}
                            <span className="spacer" />
                            <button title="Favoriten" onClick={() => b.onBrowse('favorites')}>
                                ⭐<span> Favoriten</span>
                            </button>
                            <button title="Bibliothek" onClick={() => b.onBrowse('artists')}>
                                📚<span> Bibliothek</span>
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>,
        document.body,
    );
}

/** Opens the big player from a tap that does not land on a control. */
export function useBigOpen(): [boolean, (v: boolean) => void, (e: React.MouseEvent) => void] {
    const [open, setOpen] = useState(false);
    const last = useRef(0);
    const onTap = (e: React.MouseEvent) => {
        // clicks in a window opened from the tile (portals) bubble up here too: only the tile itself counts
        if (!(e.currentTarget as HTMLElement).contains(e.target as Node)) return;
        if ((e.target as HTMLElement).closest('button, input, select, label')) return;
        if (Date.now() - last.current < 300) return;
        last.current = Date.now();
        setOpen(true);
    };
    return [open, setOpen, onTap];
}
