/**
 * The music window of a player tile: favourites of the server, the library
 * (artists, albums, playlists) and a search; tapping plays on the player,
 * ＋ queues.
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getBackend, setStateValue } from '../iobroker/connect';
import type { StateValue } from '../iobroker/backend';
import { playerIds } from '../model/player';
import {
    browseQuery,
    cmdGeneralValue,
    favoriteFields,
    favoriteIdStates,
    favoritesIn,
    lmsInstance,
    lmsResult,
    lmsServerUrl,
    opens,
    PAGE,
    parseBrowse,
    playCommand,
    searchQueries,
    type BrowseItem,
} from '../model/lms';

export type MusicTab = 'favorites' | 'artists' | 'albums' | 'playlists' | 'search';
const TABS: { id: MusicTab; label: string }[] = [
    { id: 'favorites', label: '⭐ Favoriten' },
    { id: 'artists', label: '🎤 Interpreten' },
    { id: 'albums', label: '💿 Alben' },
    { id: 'playlists', label: '📃 Playlists' },
    { id: 'search', label: '🔍 Suche' },
];
const ICON: Record<BrowseItem['kind'], string> = { favorite: '⭐', folder: '📁', artist: '🎤', album: '💿', track: '🎵', playlist: '📃' };

type Level = { title: string; open?: BrowseItem };

/** Server address and favourite datapoints, read once per adapter instance. */
const instanceInfo = new Map<string, Promise<{ server: string | null; favIds: string[] }>>();
function loadInstance(instance: string, artwork: StateValue | undefined) {
    let p = instanceInfo.get(instance);
    if (!p) {
        const b = getBackend();
        p = (async () => {
            const [config, list] = await Promise.all([b?.adapterConfig?.(instance).catch(() => null) ?? null, b?.listDatapoints().catch(() => []) ?? []]);
            return { server: lmsServerUrl(config as { server?: unknown; port?: unknown } | null, artwork), favIds: favoriteIdStates(list.map(d => d.id), instance) };
        })();
        instanceInfo.set(instance, p);
        p.catch(() => instanceInfo.delete(instance));
    }
    return p;
}

async function query(instance: string, cmd: (string | number)[]) {
    const b = getBackend();
    if (!b?.sendTo) throw new Error('Keine Verbindung zu ioBroker');
    return lmsResult(await b.sendTo(instance, 'cmdGeneral', { playerid: '', cmdArray: cmd }));
}

function Thumb({ item }: { item: BrowseItem }) {
    const [ok, setOk] = useState(true);
    return <div className={`mb-thumb k-${item.kind}`}>{item.image && ok ? <img src={item.image} alt="" loading="lazy" onError={() => setOk(false)} draggable={false} /> : <span>{ICON[item.kind]}</span>}</div>;
}

export function MusicBrowser({ playerBase, playerName, artwork, live, startTab = 'favorites', onClose }: { playerBase: string; playerName: string; artwork?: StateValue; live: boolean; startTab?: MusicTab; onClose: () => void }) {
    const instance = lmsInstance(playerBase);
    const p = playerIds(playerBase);
    const [tab, setTab] = useState<MusicTab>(startTab);
    const [stack, setStack] = useState<Level[]>([]);
    const [items, setItems] = useState<BrowseItem[]>([]);
    const [count, setCount] = useState(0);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [note, setNote] = useState<string | null>(null);
    const [term, setTerm] = useState('');
    const [searched, setSearched] = useState('');
    const run = useRef(0);
    const level = stack[stack.length - 1];

    useEffect(() => {
        const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
        window.addEventListener('keydown', key);
        return () => window.removeEventListener('keydown', key);
    }, [onClose]);

    // load the list of the current tab / opened item (start > 0: "load more")
    const load = async (start = 0) => {
        const my = ++run.current;
        setBusy(true);
        setError(null);
        if (!start) setItems([]);
        try {
            const info = await loadInstance(instance, artwork);
            let page: { items: BrowseItem[]; count: number };
            if (tab === 'favorites' && (!level || level.open?.kind === 'folder')) {
                if (!info.favIds.length) throw new Error('Keine Favoriten gefunden – im squeezeboxrpc-Adapter „Favoriten verwenden“ einschalten.');
                const values = (await getBackend()?.getStates?.(info.favIds.flatMap(favoriteFields))) ?? {};
                const list = favoritesIn(values, info.favIds, level?.open?.id ?? '');
                page = { items: list, count: list.length };
            } else if (tab === 'search' && !level) {
                if (!searched.trim()) page = { items: [], count: 0 };
                else {
                    const parts = await Promise.all(searchQueries(searched).map(q => query(instance, q)));
                    const sections = ['Interpreten', 'Alben', 'Titel'];
                    const all = parts.flatMap((r, k) => parseBrowse(r, info.server, sections[k]).items);
                    page = { items: all, count: all.length };
                }
            } else {
                const what = level?.open ? { open: level.open } : (tab as 'artists' | 'albums' | 'playlists');
                page = parseBrowse(await query(instance, browseQuery(what, start, PAGE)), info.server);
            }
            if (my !== run.current) return;
            setItems(prev => (start ? [...prev, ...page.items] : page.items));
            setCount(page.count);
        } catch (e) {
            if (my === run.current) setError(e instanceof Error ? e.message : String(e));
        } finally {
            if (my === run.current) setBusy(false);
        }
    };
    useEffect(() => {
        void load();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tab, level, searched]);

    const flash = (text: string) => {
        setNote(text);
        setTimeout(() => setNote(n => (n === text ? null : n)), 2500);
    };
    const play = (item: BrowseItem, how: 'load' | 'add') => {
        if (!live) return flash('Im Editor wird nichts abgespielt.');
        if (how === 'load' && item.kind === 'favorite') setStateValue(p.playFavorite, item.id);
        else {
            const cmd = playCommand(item, how);
            if (!cmd) return;
            setStateValue(p.cmdGeneral, cmdGeneralValue(cmd));
        }
        flash(how === 'load' ? `▶ ${item.title}` : `＋ ${item.title} angehängt`);
    };
    const open = (item: BrowseItem) => setStack(s => [...s, { title: item.title, open: item }]);
    const switchTab = (t: MusicTab) => {
        setStack([]);
        setTab(t);
    };

    let lastSection: string | undefined;
    return createPortal(
        <div
            className="music-browser-backdrop"
            onClick={e => {
                e.stopPropagation();
                onClose();
            }}
        >
            <div className="music-browser" onClick={e => e.stopPropagation()} role="dialog" aria-label="Musik wählen">
                <div className="mb-head">
                    {stack.length ? (
                        <button className="mb-back" onClick={() => setStack(s => s.slice(0, -1))} title="Zurück">
                            ‹
                        </button>
                    ) : (
                        <span className="mb-logo">🎵</span>
                    )}
                    <div className="mb-title">
                        <b>{level?.title ?? TABS.find(t => t.id === tab)!.label.replace(/^\S+\s/, '')}</b>
                        <span>auf {playerName}</span>
                    </div>
                    {level?.open && playCommand(level.open, 'load') && (
                        <>
                            <button className="mb-act primary" onClick={() => play(level.open!, 'load')} title="Alles abspielen">
                                ▶ Alle
                            </button>
                            <button className="mb-act" onClick={() => play(level.open!, 'add')} title="Alles anhängen">
                                ＋
                            </button>
                        </>
                    )}
                    <button className="mb-close" onClick={onClose} title="Schließen">
                        ✕
                    </button>
                </div>
                <div className="mb-tabs">
                    {TABS.map(t => (
                        <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => switchTab(t.id)}>
                            {t.label}
                        </button>
                    ))}
                </div>
                {tab === 'search' && !level && (
                    <form
                        className="mb-search"
                        onSubmit={e => {
                            e.preventDefault();
                            setSearched(term);
                        }}
                    >
                        <input autoFocus value={term} placeholder="Interpret, Album oder Titel …" onChange={e => setTerm(e.target.value)} />
                        <button type="submit" className="primary" disabled={!term.trim()}>
                            Suchen
                        </button>
                    </form>
                )}
                <div className="mb-list">
                    {items.map((item, k) => {
                        const header = item.section !== lastSection ? item.section : undefined;
                        lastSection = item.section;
                        return (
                            <div key={`${item.kind}-${item.id}-${k}`}>
                                {header && <div className="mb-section">{header}</div>}
                                <div className="mb-row" onClick={() => (opens(item) ? open(item) : play(item, 'load'))}>
                                    <Thumb item={item} />
                                    <div className="mb-text">
                                        <b>{item.title}</b>
                                        {item.sub && <span>{item.sub}</span>}
                                    </div>
                                    {playCommand(item, 'load') && (
                                        <>
                                            <button
                                                className="mb-act"
                                                title="Anhängen"
                                                onClick={e => {
                                                    e.stopPropagation();
                                                    play(item, 'add');
                                                }}
                                            >
                                                ＋
                                            </button>
                                            <button
                                                className="mb-act primary"
                                                title="Abspielen"
                                                onClick={e => {
                                                    e.stopPropagation();
                                                    play(item, 'load');
                                                }}
                                            >
                                                ▶
                                            </button>
                                        </>
                                    )}
                                    {opens(item) && <span className="mb-chevron">›</span>}
                                </div>
                            </div>
                        );
                    })}
                    {busy && <div className="mb-info">Lädt …</div>}
                    {error && <div className="mb-info error">⚠ {error}</div>}
                    {!busy && !error && !items.length && <div className="mb-info">{tab === 'search' && !searched ? 'Suchbegriff eingeben.' : 'Nichts gefunden.'}</div>}
                    {!busy && !error && items.length < count && tab !== 'favorites' && tab !== 'search' && (
                        <button className="mb-more" onClick={() => void load(items.length)}>
                            Mehr laden ({items.length} von {count})
                        </button>
                    )}
                </div>
                {note && <div className="mb-note">{note}</div>}
            </div>
        </div>,
        document.body,
    );
}
