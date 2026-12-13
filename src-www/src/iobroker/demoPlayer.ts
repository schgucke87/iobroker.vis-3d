/**
 * A pretend squeezeboxrpc player and music server for the demo: a small
 * library answering the server's CLI queries (artists, albums, titles,
 * playlists, search), favourites as the adapter writes them, and a player
 * that plays a queue, counts the time on and answers play/pause, skip,
 * shuffle, repeat, volume, power, presets, cmdGeneral and cmdPlayFavorite.
 */
import { playerIds } from '../model/player';

export const DEMO_PLAYER = 'squeezeboxrpc.0.Players.Wohnzimmer';
/** The demo's players: where they start (album, track, playing, power). */
export const DEMO_PLAYERS: { base: string; album: number; track: number; state: number; power: number; volume: number }[] = [
    { base: DEMO_PLAYER, album: 1, track: 0, state: 1, power: 1, volume: 35 },
    { base: 'squeezeboxrpc.0.Players.Kueche', album: 3, track: 1, state: 0, power: 1, volume: 20 },
    { base: 'squeezeboxrpc.0.Players.Bad', album: 7, track: 0, state: 2, power: 0, volume: 25 },
];
const FAV = 'squeezeboxrpc.0.Favorites';

type Track = { id: number; title: string; artist: string; album: string; albumId: number; tracknum: number; duration: number; colors: [string, string]; radio?: string };
type Album = { id: number; album: string; artistId: number; year: number; colors: [string, string]; titles: string[] };

const ARTISTS = ['The Velvet Pines', 'Kira Sol', 'Lumen & The Tide', 'Odd Atlas', 'Marlene Frost'];
const ALBUMS: Album[] = [
    { id: 1, album: 'Lakeside Sessions', artistId: 0, year: 2019, colors: ['#ff9a8b', '#6a4c93'], titles: ['Morning Fog', 'Reed & Willow', 'Slow Ferry', 'Cabin Lights', 'Last Swim'] },
    { id: 2, album: 'Pinewood', artistId: 0, year: 2022, colors: ['#5a3f37', '#2c7744'], titles: ['Timber', 'Resin', 'Under the Canopy', 'Clearing'] },
    { id: 3, album: 'Night Drive', artistId: 1, year: 2021, colors: ['#00c9ff', '#92fe9d'], titles: ['Neon Avenue', 'Overpass', 'Tail Lights', 'Exit 9', 'Dawn Toll'] },
    { id: 4, album: 'Solstice', artistId: 1, year: 2024, colors: ['#f12711', '#f5af19'], titles: ['Longest Day', 'Heatwave', 'Midnight Sun'] },
    { id: 5, album: 'Harbour Lights', artistId: 2, year: 2018, colors: ['#f7971e', '#ffd200'], titles: ['Paper Boats', 'Lighthouse', 'Tidal', 'Anchor Song'] },
    { id: 6, album: 'Weather Systems', artistId: 3, year: 2020, colors: ['#c94b4b', '#4b134f'], titles: ['Copper Sky', 'Pressure Front', 'Isobar', 'Calm Eye', 'Drizzle'] },
    { id: 7, album: 'Eisblumen', artistId: 4, year: 2023, colors: ['#83a4d4', '#b6fbff'], titles: ['Frostglas', 'Schneelicht', 'Tauwetter'] },
];
const TRACKS: Track[] = ALBUMS.flatMap(a =>
    a.titles.map((title, k) => ({ id: a.id * 100 + k + 1, title, artist: ARTISTS[a.artistId], album: a.album, albumId: a.id, tracknum: k + 1, duration: 150 + ((a.id * 37 + k * 53) % 140), colors: a.colors })),
);
const PLAYLISTS = [
    { id: 1, playlist: 'Sonntagmorgen', tracks: [101, 501, 102, 701, 203] },
    { id: 2, playlist: 'Autofahrt', tracks: [301, 302, 601, 401, 304, 602] },
];
const RADIOS: Track[] = [
    { id: 9001, title: 'Jazz am Abend', artist: '', album: '', albumId: 0, tracknum: 0, duration: 0, colors: ['#232526', '#d4a373'], radio: 'Demo Radio Jazz' },
    { id: 9002, title: 'Morgenmagazin', artist: '', album: '', albumId: 0, tracknum: 0, duration: 0, colors: ['#1e3c72', '#2a5298'], radio: 'Demo Radio Info' },
];
/** Favourites as the adapter writes them: item id, name, folder flag, what they play. */
const FAVORITES: { id: string; name: string; hasitems?: number; plays?: () => Track[]; colors: [string, string] }[] = [
    { id: '0', name: 'Demo Radio Jazz', plays: () => [RADIOS[0]], colors: RADIOS[0].colors },
    { id: '1', name: 'Demo Radio Info', plays: () => [RADIOS[1]], colors: RADIOS[1].colors },
    { id: '2', name: 'Lieblingsalben', hasitems: 1, colors: ['#434343', '#000000'] },
    { id: '2.0', name: 'Night Drive', plays: () => TRACKS.filter(t => t.albumId === 3), colors: ALBUMS[2].colors },
    { id: '2.1', name: 'Weather Systems', plays: () => TRACKS.filter(t => t.albumId === 6), colors: ALBUMS[5].colors },
];

/** A drawn cover as data URL, so no request leaves the demo. */
function cover(colors: [string, string], label: string): string {
    const [a, b] = colors;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="200" height="200" fill="url(#g)"/><circle cx="140" cy="70" r="38" fill="#fff" opacity=".25"/><circle cx="60" cy="150" r="70" fill="#000" opacity=".12"/><text x="16" y="186" font-family="sans-serif" font-size="20" font-weight="700" fill="#fff" opacity=".85">${label.replace(/&/g, '&amp;')}</text></svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
const trackCover = (t: Track) => cover(t.colors, t.radio ?? t.album);

type DemoState = { id: string; name: string; role: string; type: 'string' | 'number' | 'boolean'; val: string | number | boolean | null; write?: boolean };

const startQueue = (d: (typeof DEMO_PLAYERS)[number]) => TRACKS.filter(t => t.albumId === d.album);

export function demoPlayerStates(): DemoState[] {
    return [...DEMO_PLAYERS.flatMap(playerStates), ...favoriteStates()];
}

function playerStates(d: (typeof DEMO_PLAYERS)[number]): DemoState[] {
    const p = playerIds(d.base);
    const t = startQueue(d)[d.track] ?? TRACKS[0];
    return [
        { id: p.state, name: 'state', role: 'media.state', type: 'number', val: d.state, write: true },
        { id: p.title, name: 'Title', role: 'media.title', type: 'string', val: t.title },
        { id: p.artist, name: 'Artist', role: 'media.artist', type: 'string', val: t.artist },
        { id: p.album, name: 'Album', role: 'media.album', type: 'string', val: t.album },
        { id: p.radio, name: 'RadioName', role: 'text', type: 'string', val: '' },
        { id: p.artwork, name: 'ArtworkUrl', role: 'media.cover', type: 'string', val: trackCover(t) },
        { id: p.volume, name: 'Volume', role: 'level.volume', type: 'number', val: d.volume, write: true },
        { id: p.power, name: 'Power', role: 'switch.power', type: 'number', val: d.power, write: true },
        { id: p.time, name: 'Time', role: 'media.elapsed', type: 'number', val: d.base === DEMO_PLAYER ? 42 : 0 },
        { id: p.duration, name: 'Duration', role: 'media.duration', type: 'number', val: t.duration },
        { id: p.connected, name: 'Connected', role: 'indicator.reachable', type: 'number', val: 1 },
        { id: p.shuffle, name: 'PlaylistShuffle', role: 'media.mode.shuffle', type: 'number', val: 0, write: true },
        { id: p.repeat, name: 'PlaylistRepeat', role: 'media.mode.repeat', type: 'number', val: 2, write: true },
        { id: p.next, name: 'btnForward', role: 'button.forward', type: 'boolean', val: null, write: true },
        { id: p.prev, name: 'btnRewind', role: 'button.reverse', type: 'boolean', val: null, write: true },
        { id: p.cmdGeneral, name: 'cmdGeneral', role: 'text', type: 'string', val: ' ', write: true },
        { id: p.playFavorite, name: 'cmdPlayFavorite', role: 'text', type: 'string', val: ' ', write: true },
        ...[1, 2, 3].map(n => ({ id: p.preset(n), name: `btnPreset_${n}`, role: 'button', type: 'boolean' as const, val: null, write: true })),
    ];
}

function favoriteStates(): DemoState[] {
    return [
        ...FAVORITES.flatMap(f => {
            const folder = `${FAV}.${f.id.replace(/\./g, '-')}`;
            return [
                { id: `${folder}.Name`, name: 'Name', role: 'text', type: 'string' as const, val: f.name },
                { id: `${folder}.id`, name: 'id', role: 'text', type: 'string' as const, val: f.id },
                { id: `${folder}.hasitems`, name: 'hasitems', role: 'value', type: 'number' as const, val: f.hasitems ?? 0 },
                { id: `${folder}.type`, name: 'type', role: 'text', type: 'string' as const, val: f.hasitems ? 'text' : 'audio' },
                { id: `${folder}.image`, name: 'image', role: 'url.icon', type: 'string' as const, val: cover(f.colors, f.name) },
            ];
        }),
    ];
}

const param = (cmd: unknown[], key: string) => {
    const p = cmd.find(c => typeof c === 'string' && c.startsWith(`${key}:`)) as string | undefined;
    return p?.slice(key.length + 1);
};
const tracksFor = (cmd: unknown[]): Track[] => {
    const a = param(cmd, 'album_id');
    const r = param(cmd, 'artist_id');
    const t = param(cmd, 'track_id');
    const p = param(cmd, 'playlist_id');
    if (a) return TRACKS.filter(x => x.albumId === Number(a));
    if (r) return TRACKS.filter(x => x.artist === ARTISTS[Number(r)]);
    if (t) return TRACKS.filter(x => x.id === Number(t));
    if (p) return (PLAYLISTS.find(x => x.id === Number(p))?.tracks ?? []).map(id => TRACKS.find(x => x.id === id)!).filter(Boolean);
    return [];
};

/** The answer of the demo server to a CLI query, like the JSON-RPC result. */
export function demoLmsQuery(cmd: (string | number)[]): Record<string, unknown> {
    const [what] = cmd;
    const tracksCmd = what === 'playlists' && cmd[1] === 'tracks';
    const start = Number(cmd[tracksCmd ? 2 : 1]) || 0;
    const size = Number(cmd[tracksCmd ? 3 : 2]) || 100;
    const search = param(cmd, 'search')?.toLowerCase();
    const match = (s: string) => !search || s.toLowerCase().includes(search);
    const page = <T,>(key: string, list: T[]) => ({ count: list.length, [key]: list.slice(start, start + size) });
    const track = (t: Track) => ({ id: t.id, title: t.title, artist: t.artist, album: t.album, duration: t.duration, tracknum: t.tracknum, artwork_url: trackCover(t) });
    switch (what) {
        case 'artists':
            return page('artists_loop', ARTISTS.map((artist, id) => ({ id, artist })).filter(a => match(a.artist)));
        case 'albums': {
            const artist = param(cmd, 'artist_id');
            const list = ALBUMS.filter(a => (artist === undefined || a.artistId === Number(artist)) && match(a.album)).sort((a, b) => (artist === undefined ? a.album.localeCompare(b.album) : a.year - b.year));
            return page('albums_loop', list.map(a => ({ id: a.id, album: a.album, artist: ARTISTS[a.artistId], year: a.year, artwork_url: cover(a.colors, a.album) })));
        }
        case 'titles':
        case 'tracks': {
            const list = param(cmd, 'album_id') ? tracksFor(cmd) : TRACKS.filter(t => match(t.title));
            return page('titles_loop', list.map(track));
        }
        case 'playlists':
            if (tracksCmd) return page('playlisttracks_loop', tracksFor(cmd).map(track));
            return page('playlists_loop', PLAYLISTS.map(p => ({ id: p.id, playlist: p.playlist })));
        default:
            throw new Error(`Demo-Server kennt „${what}“ nicht`);
    }
}

export class DemoPlayer {
    private p: ReturnType<typeof playerIds>;
    private base: string;
    private queue: Track[];
    private index: number;
    private elapsed: number;

    constructor(
        d: (typeof DEMO_PLAYERS)[number],
        private get: (id: string) => unknown,
        private set: (id: string, val: string | number | boolean) => void,
    ) {
        this.base = d.base;
        this.p = playerIds(d.base);
        this.queue = startQueue(d);
        this.index = d.track;
        this.elapsed = d.base === DEMO_PLAYER ? 42 : 0;
        // the adapter reports the time every few seconds
        setInterval(() => this.tick(5), 5000);
    }

    private get track() {
        return this.queue[this.index] ?? TRACKS[0];
    }

    private playing = () => Number(this.get(this.p.state)) === 1 && Number(this.get(this.p.power)) !== 0;

    private tick(sec: number) {
        if (!this.playing()) return;
        this.elapsed += sec;
        if (this.track.duration && this.elapsed >= this.track.duration) return this.skip(1);
        this.set(this.p.time, this.elapsed);
    }

    private show() {
        const t = this.track;
        this.elapsed = 0;
        this.set(this.p.title, t.title);
        this.set(this.p.artist, t.artist);
        this.set(this.p.album, t.album);
        this.set(this.p.radio, t.radio ?? '');
        this.set(this.p.artwork, trackCover(t));
        this.set(this.p.duration, t.duration);
        this.set(this.p.time, 0);
    }

    private play(list: Track[]) {
        if (!list.length) return;
        this.queue = list;
        this.index = 0;
        this.show();
        this.set(this.p.power, 1);
        this.set(this.p.state, 1);
    }

    private skip(dir: number) {
        if (dir < 0 && this.elapsed > 5 && this.track.duration) {
            this.elapsed = 0;
            return this.set(this.p.time, 0);
        }
        const n = this.queue.length;
        const shuffle = Number(this.get(this.p.shuffle)) > 0 && n > 1;
        this.index = shuffle ? (this.index + 1 + Math.floor(Math.random() * (n - 1))) % n : (this.index + dir + n) % n;
        this.show();
    }

    /** A value written to the demo backend; ignores ids that are not the player's. */
    command(id: string, val: unknown) {
        const p = this.p;
        if (!id.startsWith(`${this.base}.`)) return;
        const later = (f: () => void) => setTimeout(f, 400); // after the demo backend acknowledged the write
        if (id === p.next && val) later(() => this.skip(1));
        else if (id === p.prev && val) later(() => this.skip(-1));
        else if (id.startsWith(`${this.base}.btnPreset_`) && val) {
            const n = Number(id.slice(id.lastIndexOf('_') + 1)) - 1;
            later(() => this.play(n < RADIOS.length ? [RADIOS[n]] : TRACKS.filter(t => t.albumId === 1)));
        } else if (id === p.power && !Number(val)) later(() => this.set(p.state, 0));
        else if (id === p.playFavorite && typeof val === 'string' && val.trim()) {
            const f = FAVORITES.find(x => x.id === val.trim());
            later(() => {
                if (f?.plays) this.play(f.plays());
                this.set(p.playFavorite, ' ');
            });
        } else if (id === p.cmdGeneral && typeof val === 'string' && val.trim()) {
            later(() => {
                try {
                    const cmd = JSON.parse(`[${val}]`) as unknown[];
                    const how = param(cmd, 'cmd');
                    let list: Track[] = [];
                    if (cmd[0] === 'time') {
                        // seek
                        this.elapsed = Math.max(0, Math.min(this.track.duration || 0, Number(cmd[1]) || 0));
                        this.set(p.time, this.elapsed);
                        this.set(p.cmdGeneral, ' ');
                        return;
                    }
                    if (cmd[0] === 'playlistcontrol') list = tracksFor(cmd);
                    else if (cmd[0] === 'favorites') list = FAVORITES.find(x => x.id === param(cmd, 'item_id'))?.plays?.() ?? [];
                    const add = how === 'add' || cmd[2] === 'add';
                    if (add) this.queue = [...this.queue, ...list];
                    else this.play(list);
                } catch {
                    console.warn('Demo: cmdGeneral nicht lesbar', val);
                }
                this.set(p.cmdGeneral, ' ');
            });
        }
    }
}
