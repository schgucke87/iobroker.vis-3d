/**
 * Browsing the music of a Lyrion / Logitech Media Server through the
 * squeezeboxrpc adapter: the favourites from its datapoints, the library
 * with the server's CLI commands (artists, albums, titles, playlists –
 * sent with sendTo "cmdGeneral"), and the commands that play a choice on a
 * player (written to the player's cmdGeneral / cmdPlayFavorite).
 */
import type { StateValue } from '../iobroker/backend';

export type BrowseKind = 'favorite' | 'folder' | 'artist' | 'album' | 'track' | 'playlist';

export interface BrowseItem {
    kind: BrowseKind;
    /** Server id (favourite: its item id like "3" or "3.1"). */
    id: string;
    title: string;
    sub?: string;
    image?: string;
    /** Search results: the group they belong to. */
    section?: string;
}

export interface BrowsePage {
    items: BrowseItem[];
    /** All items there are (for "load more"). */
    count: number;
}

/** "squeezeboxrpc.0.Players.Kueche" → "squeezeboxrpc.0" */
export const lmsInstance = (playerBase: string) => playerBase.split('.').slice(0, 2).join('.');

/** Value for a player's cmdGeneral datapoint: the adapter reads it as the inside of a JSON array. */
export const cmdGeneralValue = (cmd: (string | number)[]) => JSON.stringify(cmd).slice(1, -1);

/** The server command that plays (load) or queues (add) an item on a player; null for what cannot be played. */
export function playCommand(item: BrowseItem, how: 'load' | 'add' | 'insert'): (string | number)[] | null {
    switch (item.kind) {
        case 'artist':
            return ['playlistcontrol', `cmd:${how}`, `artist_id:${item.id}`];
        case 'album':
            return ['playlistcontrol', `cmd:${how}`, `album_id:${item.id}`];
        case 'track':
            return ['playlistcontrol', `cmd:${how}`, `track_id:${item.id}`];
        case 'playlist':
            return ['playlistcontrol', `cmd:${how}`, `playlist_id:${item.id}`];
        case 'favorite':
            return ['favorites', 'playlist', how === 'load' ? 'play' : how, `item_id:${item.id}`];
        default:
            return null;
    }
}

export const PAGE = 100;

/** The query for a list; `parent` is the item that was opened (artist → its albums, album/playlist → its titles). */
export function browseQuery(what: 'artists' | 'albums' | 'playlists' | { open: BrowseItem }, start = 0, size = PAGE): (string | number)[] {
    if (what === 'artists') return ['artists', start, size, 'tags:s'];
    if (what === 'albums') return ['albums', start, size, 'tags:ljaKy', 'sort:album'];
    if (what === 'playlists') return ['playlists', start, size];
    const o = what.open;
    if (o.kind === 'artist') return ['albums', start, size, `artist_id:${o.id}`, 'tags:ljaKy', 'sort:yearalbum'];
    if (o.kind === 'album') return ['titles', start, size, `album_id:${o.id}`, 'tags:adtcK', 'sort:tracknum'];
    if (o.kind === 'playlist') return ['playlists', 'tracks', start, size, `playlist_id:${o.id}`, 'tags:adcK'];
    throw new Error(`${o.kind} lässt sich nicht öffnen`);
}

/** The three queries of a search (artists, albums, titles). */
export function searchQueries(term: string, size = 25): (string | number)[][] {
    const t = `search:${term.trim()}`;
    return [
        ['artists', 0, size, t, 'tags:s'],
        ['albums', 0, size, t, 'tags:ljaKy'],
        ['titles', 0, size, t, 'tags:adlcK'],
    ];
}

export const opens = (i: BrowseItem) => i.kind === 'artist' || i.kind === 'album' || i.kind === 'playlist' || i.kind === 'folder';

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === undefined || v === null ? '' : String(v));

/** The server's answer as the adapter passes it on: the result object (also when still wrapped in { result }). */
export function lmsResult(data: unknown): Row {
    if (typeof data === 'string') throw new Error(data.replace(/^error:\s*/i, '') || 'keine Antwort');
    if (!data || typeof data !== 'object') throw new Error('keine Antwort vom Adapter');
    const d = data as Row;
    if (d.error) throw new Error(typeof d.error === 'string' ? d.error : JSON.stringify(d.error));
    return (d.result && typeof d.result === 'object' ? d.result : d) as Row;
}

/** http://host:port of the server, from the adapter settings or else from an artwork address the adapter wrote. */
export function lmsServerUrl(config: { server?: unknown; port?: unknown } | null | undefined, ...hints: (StateValue | undefined)[]): string | null {
    const host = str(config?.server).trim();
    if (host && host !== '0.0.0.0') return /^https?:\/\//.test(host) ? host.replace(/\/$/, '') : `http://${host}:${Number.parseInt(str(config?.port)) || 9000}`;
    for (const h of hints) {
        const m = typeof h === 'string' ? /^(https?:\/\/[^/]+)\/(music|html|imageproxy)\//.exec(h) : null;
        if (m) return m[1];
    }
    return null;
}

/** A cover address: absolute ones as they are, server paths with the server in front. */
export function coverUrl(server: string | null, row: Row, size = 100): string | undefined {
    const art = str(row.artwork_url);
    if (/^(https?:|data:)/.test(art)) return art;
    if (art && server) return `${server}/${art.replace(/^\//, '')}`;
    const id = str(row.artwork_track_id || row.coverid);
    if (id && !id.startsWith('-') && server) return `${server}/music/${id}/cover_${size}x${size}_o`;
    return undefined;
}

const loop = (r: Row, key: string) => (Array.isArray(r[key]) ? (r[key] as Row[]) : []);

/** Turns a server answer into list items (the kind follows from the loop the answer carries). */
export function parseBrowse(r: Row, server: string | null, section?: string): BrowsePage {
    const items: BrowseItem[] = [];
    const add = (i: BrowseItem) => items.push(section ? { ...i, section } : i);
    for (const a of loop(r, 'artists_loop')) add({ kind: 'artist', id: str(a.id), title: str(a.artist) || '–' });
    for (const a of loop(r, 'albums_loop'))
        add({
            kind: 'album',
            id: str(a.id),
            title: str(a.album) || '–',
            sub: [str(a.artist), str(a.year) !== '0' ? str(a.year) : ''].filter(Boolean).join(' · ') || undefined,
            image: coverUrl(server, a),
        });
    for (const t of [...loop(r, 'titles_loop'), ...loop(r, 'playlisttracks_loop')])
        add({
            kind: 'track',
            id: str(t.id),
            title: [str(t.tracknum) ? `${t.tracknum}.` : '', str(t.title) || '–'].filter(Boolean).join(' '),
            sub: [str(t.artist), str(t.album), t.duration ? fmtDur(Number(t.duration)) : ''].filter(Boolean).join(' · ') || undefined,
            image: coverUrl(server, t),
        });
    for (const p of loop(r, 'playlists_loop')) add({ kind: 'playlist', id: str(p.id), title: str(p.playlist) || '–' });
    return { items, count: Number(r.count) || items.length };
}

const fmtDur = (s: number) => (Number.isFinite(s) && s > 0 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : '');

/** The favourite folders the adapter wrote: squeezeboxrpc.N.Favorites.<folder>.id */
export function favoriteIdStates(ids: string[], instance: string): string[] {
    const re = new RegExp(`^${instance.replace(/\./g, '\\.')}\\.Favorites\\.[^.]+\\.id$`);
    return ids.filter(id => re.test(id));
}

/**
 * The favourites in one folder (parent "" = top level), from the adapter's
 * datapoints. Sub-levels lie next to the top level; their item id ("3.1")
 * tells the parent ("3").
 */
export function favoritesIn(values: Record<string, StateValue | null | undefined>, idStates: string[], parent: string): BrowseItem[] {
    const out: { item: BrowseItem; order: number[] }[] = [];
    for (const idState of idStates) {
        const folder = idState.slice(0, -'.id'.length);
        const id = str(values[idState]).trim() || folder.slice(folder.lastIndexOf('.') + 1).replace(/-/g, '.');
        const dot = id.lastIndexOf('.');
        if ((dot < 0 ? '' : id.slice(0, dot)) !== parent) continue;
        const v = (k: string) => values[`${folder}.${k}`];
        const hasItems = Number(v('hasitems')) > 0;
        const type = str(v('type'));
        out.push({
            item: { kind: hasItems ? 'folder' : 'favorite', id, title: str(v('Name')) || id, sub: hasItems ? 'Ordner' : type && type !== 'audio' ? type : undefined, image: str(v('image')) || undefined },
            order: id.split('.').map(Number),
        });
    }
    out.sort((a, b) => {
        for (let k = 0; k < Math.max(a.order.length, b.order.length); k++) if ((a.order[k] ?? -1) !== (b.order[k] ?? -1)) return (a.order[k] ?? -1) - (b.order[k] ?? -1);
        return a.item.title.localeCompare(b.item.title);
    });
    return out.map(o => o.item);
}

/** The datapoints of one favourite folder (for reading them). */
export const favoriteFields = (idState: string) => ['Name', 'id', 'image', 'hasitems', 'type'].map(k => `${idState.slice(0, -'.id'.length)}.${k}`);
