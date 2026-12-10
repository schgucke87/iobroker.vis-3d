import { describe, expect, it } from 'vitest';
import { playerStatus } from './PlayerTile';

const base = { base: 'squeezeboxrpc.0.Players.Bad', pick: false, players: null, ioOk: true, hasState: true, late: false, offline: false };

describe('music widget status', () => {
    it('shows the player when it reports', () => {
        expect(playerStatus(base)).toBeNull();
    });
    it('waits alike for the player list, a missing and a disconnected player', () => {
        expect(playerStatus({ ...base, base: '', pick: true })?.text).toBe('Suche Player …');
        expect(playerStatus({ ...base, base: '', pick: true, players: [] })?.text).toBe('Kein Player gefunden');
        expect(playerStatus({ ...base, base: '' })?.spin).toBeFalsy();
        expect(playerStatus({ ...base, hasState: false })?.text).toBe('Verbinde …');
        expect(playerStatus({ ...base, hasState: false, late: true })?.text).toBe('Player nicht erreichbar');
        expect(playerStatus({ ...base, offline: true })?.text).toBe('Player getrennt');
        expect(playerStatus({ ...base, ioOk: false, offline: true })?.text).toBe('ioBroker getrennt');
    });
});
