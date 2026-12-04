/**
 * Music players of the squeezeboxrpc adapter (Logitech Media Server /
 * Lyrion): the datapoints of one player under
 * squeezeboxrpc.<n>.Players.<Name>, and how to read them.
 */
import type { StateValue } from '../iobroker/backend';

/** The datapoints of a player below its base id (names as the adapter writes them, case-sensitive). */
export function playerIds(base: string) {
    const b = base.replace(/\.$/, '');
    return {
        /** 0 pause, 1 play, 2 stop (writable). */
        state: `${b}.state`,
        title: `${b}.Title`,
        artist: `${b}.Artist`,
        album: `${b}.Album`,
        radio: `${b}.RadioName`,
        artwork: `${b}.ArtworkUrl`,
        /** 0…100 (writable). */
        volume: `${b}.Volume`,
        /** 0 off, 1 on (writable). */
        power: `${b}.Power`,
        /** Elapsed and total seconds. */
        time: `${b}.Time`,
        duration: `${b}.Duration`,
        connected: `${b}.Connected`,
        /** 0 off, 1 playlist, 2 album (writable). */
        shuffle: `${b}.PlaylistShuffle`,
        /** 0 off, 1 song, 2 playlist (writable). */
        repeat: `${b}.PlaylistRepeat`,
        next: `${b}.btnForward`,
        prev: `${b}.btnRewind`,
        preset: (n: number) => `${b}.btnPreset_${n}`,
        /** Server command for this player (inside of a JSON array) and favourite to play (its item id). */
        cmdGeneral: `${b}.cmdGeneral`,
        playFavorite: `${b}.cmdPlayFavorite`,
    };
}

/** The datapoints the tile shows (for the subscriptions). */
export function playerReadIds(base: string | undefined): string[] {
    if (!base) return [];
    const p = playerIds(base);
    return [p.state, p.title, p.artist, p.album, p.radio, p.artwork, p.volume, p.power, p.time, p.duration, p.connected, p.shuffle, p.repeat];
}

/** Players found among datapoint ids: "squeezeboxrpc.0.Players.Kueche.state" → base and name. */
export function findPlayers(ids: string[]): { base: string; name: string }[] {
    const out = new Map<string, string>();
    for (const id of ids) {
        const m = /^(squeezeboxrpc\.\d+\.Players\.([^.]+))\.state$/.exec(id);
        if (m) out.set(m[1], m[2].replace(/_/g, ' '));
    }
    return [...out].map(([base, name]) => ({ base, name })).sort((a, b) => a.name.localeCompare(b.name));
}

export const num = (v: StateValue | undefined, fallback = 0) => {
    const n = typeof v === 'number' ? v : typeof v === 'boolean' ? Number(v) : Number(v ?? NaN);
    return Number.isFinite(n) ? n : fallback;
};

/** Play state from the `state` datapoint (also accepts the adapter's Mode text). */
export function playMode(v: StateValue | undefined): 'play' | 'pause' | 'stop' {
    if (typeof v === 'string' && /^[a-z]/i.test(v)) return /play/i.test(v) ? 'play' : /pause/i.test(v) ? 'pause' : 'stop';
    const n = num(v, 2);
    return n === 1 ? 'play' : n === 0 ? 'pause' : 'stop';
}

/** 3:07, 1:02:03 */
export function formatTrackTime(sec: number): string {
    if (!Number.isFinite(sec) || sec < 0) return '–:––';
    const s = Math.floor(sec % 60);
    const m = Math.floor(sec / 60) % 60;
    const h = Math.floor(sec / 3600);
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

/** Next shuffle / repeat value when the button is pressed: off → 1 → 2 → off. */
export const nextCycle = (v: StateValue | undefined) => (num(v) + 1) % 3;
