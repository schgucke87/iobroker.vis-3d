/**
 * A pretend squeezeboxrpc player for the demo: it plays a small playlist,
 * counts the time on, and answers play/pause, skip, shuffle, repeat,
 * volume, power and the presets like the adapter would.
 */
import { playerIds } from '../model/player';

export const DEMO_PLAYER = 'squeezeboxrpc.0.Players.Wohnzimmer';

type Track = { title: string; artist: string; album: string; duration: number; colors: [string, string]; radio?: string };

const TRACKS: Track[] = [
    { title: 'Morning Fog', artist: 'The Velvet Pines', album: 'Lakeside Sessions', duration: 214, colors: ['#ff9a8b', '#6a4c93'] },
    { title: 'Neon Avenue', artist: 'Kira Sol', album: 'Night Drive', duration: 187, colors: ['#00c9ff', '#92fe9d'] },
    { title: 'Paper Boats', artist: 'Lumen & The Tide', album: 'Harbour Lights', duration: 242, colors: ['#f7971e', '#ffd200'] },
    { title: 'Copper Sky', artist: 'Odd Atlas', album: 'Weather Systems', duration: 198, colors: ['#c94b4b', '#4b134f'] },
];
const PRESETS: Track[] = [
    { title: 'Jazz am Abend', artist: '', album: '', duration: 0, colors: ['#232526', '#d4a373'], radio: 'Demo Radio Jazz' },
    { title: 'Morgenmagazin', artist: '', album: '', duration: 0, colors: ['#1e3c72', '#2a5298'], radio: 'Demo Radio Info' },
];

/** A drawn cover as data URL, so no request leaves the demo. */
function cover(t: Track): string {
    const [a, b] = t.colors;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="200" height="200" fill="url(#g)"/><circle cx="140" cy="70" r="38" fill="#fff" opacity=".25"/><circle cx="60" cy="150" r="70" fill="#000" opacity=".12"/><text x="16" y="186" font-family="sans-serif" font-size="20" font-weight="700" fill="#fff" opacity=".85">${(t.radio ?? t.album).replace(/&/g, '&amp;')}</text></svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

type DemoState = { id: string; name: string; role: string; type: 'string' | 'number' | 'boolean'; val: string | number | boolean | null; write?: boolean };

export function demoPlayerStates(): DemoState[] {
    const p = playerIds(DEMO_PLAYER);
    const t = TRACKS[0];
    return [
        { id: p.state, name: 'state', role: 'media.state', type: 'number', val: 1, write: true },
        { id: p.title, name: 'Title', role: 'media.title', type: 'string', val: t.title },
        { id: p.artist, name: 'Artist', role: 'media.artist', type: 'string', val: t.artist },
        { id: p.album, name: 'Album', role: 'media.album', type: 'string', val: t.album },
        { id: p.radio, name: 'RadioName', role: 'text', type: 'string', val: '' },
        { id: p.artwork, name: 'ArtworkUrl', role: 'media.cover', type: 'string', val: cover(t) },
        { id: p.volume, name: 'Volume', role: 'level.volume', type: 'number', val: 35, write: true },
        { id: p.power, name: 'Power', role: 'switch.power', type: 'number', val: 1, write: true },
        { id: p.time, name: 'Time', role: 'media.elapsed', type: 'number', val: 42 },
        { id: p.duration, name: 'Duration', role: 'media.duration', type: 'number', val: t.duration },
        { id: p.connected, name: 'Connected', role: 'indicator.reachable', type: 'number', val: 1 },
        { id: p.shuffle, name: 'PlaylistShuffle', role: 'media.mode.shuffle', type: 'number', val: 0, write: true },
        { id: p.repeat, name: 'PlaylistRepeat', role: 'media.mode.repeat', type: 'number', val: 2, write: true },
        { id: p.next, name: 'btnForward', role: 'button.forward', type: 'boolean', val: null, write: true },
        { id: p.prev, name: 'btnRewind', role: 'button.reverse', type: 'boolean', val: null, write: true },
        ...[1, 2, 3].map(n => ({ id: p.preset(n), name: `btnPreset_${n}`, role: 'button', type: 'boolean' as const, val: null, write: true })),
    ];
}

export class DemoPlayer {
    private p = playerIds(DEMO_PLAYER);
    private index = 0;
    private elapsed = 42;
    private track: Track = TRACKS[0];

    constructor(
        private get: (id: string) => unknown,
        private set: (id: string, val: string | number | boolean) => void,
    ) {
        // the adapter reports the time every few seconds
        setInterval(() => this.tick(5), 5000);
    }

    private playing = () => Number(this.get(this.p.state)) === 1 && Number(this.get(this.p.power)) !== 0;

    private tick(sec: number) {
        if (!this.playing()) return;
        this.elapsed += sec;
        if (this.track.duration && this.elapsed >= this.track.duration) return this.skip(1);
        this.set(this.p.time, this.elapsed);
    }

    private load(t: Track) {
        this.track = t;
        this.elapsed = 0;
        this.set(this.p.title, t.title);
        this.set(this.p.artist, t.artist);
        this.set(this.p.album, t.album);
        this.set(this.p.radio, t.radio ?? '');
        this.set(this.p.artwork, cover(t));
        this.set(this.p.duration, t.duration);
        this.set(this.p.time, 0);
    }

    private skip(dir: number) {
        if (dir < 0 && this.elapsed > 5 && this.track.duration) {
            this.elapsed = 0;
            return this.set(this.p.time, 0);
        }
        const shuffle = Number(this.get(this.p.shuffle)) > 0;
        this.index = shuffle ? (this.index + 1 + Math.floor(Math.random() * (TRACKS.length - 1))) % TRACKS.length : (this.index + dir + TRACKS.length) % TRACKS.length;
        this.load(TRACKS[this.index]);
    }

    /** A value written to the demo backend; ignores ids that are not the player's. */
    command(id: string, val: unknown) {
        const p = this.p;
        if (!id.startsWith(`${DEMO_PLAYER}.`)) return;
        if (id === p.next && val) setTimeout(() => this.skip(1), 200);
        else if (id === p.prev && val) setTimeout(() => this.skip(-1), 200);
        else if (id.startsWith(`${DEMO_PLAYER}.btnPreset_`) && val) {
            const n = Number(id.slice(id.lastIndexOf('_') + 1)) - 1;
            setTimeout(() => {
                if (n < PRESETS.length) this.load(PRESETS[n]);
                else this.load(TRACKS[(this.index = 0)]);
                this.set(p.state, 1);
                this.set(p.power, 1);
            }, 200);
        } else if (id === p.power && !Number(val)) setTimeout(() => this.set(p.state, 0), 200);
    }
}
