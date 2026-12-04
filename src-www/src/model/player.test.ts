import { describe, expect, it } from 'vitest';
import { findPlayers, formatTrackTime, nextCycle, playerIds, playerReadIds, playMode } from './player';
import { menuItemIds } from './behaviors';

describe('squeezebox player', () => {
    it('names the datapoints like the adapter', () => {
        const p = playerIds('squeezeboxrpc.0.Players.Kueche.');
        expect(p.state).toBe('squeezeboxrpc.0.Players.Kueche.state');
        expect(p.next).toBe('squeezeboxrpc.0.Players.Kueche.btnForward');
        expect(p.preset(3)).toBe('squeezeboxrpc.0.Players.Kueche.btnPreset_3');
        expect(playerReadIds(undefined)).toEqual([]);
    });
    it('finds the players among the datapoints', () => {
        const ids = ['squeezeboxrpc.0.Players.Bad.state', 'squeezeboxrpc.0.Players.Bad.Title', 'squeezeboxrpc.1.Players.Living_Room.state', 'squeezeboxrpc.0.Favorites.1.Name', 'x.state'];
        expect(findPlayers(ids)).toEqual([
            { base: 'squeezeboxrpc.0.Players.Bad', name: 'Bad' },
            { base: 'squeezeboxrpc.1.Players.Living_Room', name: 'Living Room' },
        ]);
    });
    it('reads the play state from numbers and texts', () => {
        expect(playMode(1)).toBe('play');
        expect(playMode('0')).toBe('pause');
        expect(playMode(2)).toBe('stop');
        expect(playMode(undefined)).toBe('stop');
        expect(playMode('play')).toBe('play');
        expect(playMode('Pause')).toBe('pause');
    });
    it('formats times and cycles shuffle / repeat', () => {
        expect(formatTrackTime(187)).toBe('3:07');
        expect(formatTrackTime(3723)).toBe('1:02:03');
        expect(formatTrackTime(NaN)).toBe('–:––');
        expect([0, 1, 2].map(nextCycle)).toEqual([1, 2, 0]);
    });
    it('subscribes the player datapoints of a menu element', () => {
        const ids = menuItemIds({ id: 'a', kind: 'player', label: '', x: 0, y: 0, w: 3, h: 2, playerId: 'squeezeboxrpc.0.Players.Bad' });
        expect(ids).toContain('squeezeboxrpc.0.Players.Bad.Title');
        expect(ids).toContain('squeezeboxrpc.0.Players.Bad.Time');
    });
});
