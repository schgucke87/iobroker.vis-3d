import { describe, expect, it } from 'vitest';
import { blindClosedPct, blindText, blindValueFor, doorLockValues, doorState, tiltClosedPct, tiltValueFor } from './doorBlind';

describe('door widget', () => {
    const door = { lockId: 'l', contactId: 'c' };
    it('reads lock and contact the ioBroker way (switch.lock: true = unlocked)', () => {
        expect(doorState(door, false, false)).toMatchObject({ locked: true, open: false, tone: 'locked', text: 'Verriegelt' });
        expect(doorState(door, true, false)).toMatchObject({ locked: false, tone: 'unlocked', text: 'Zu · entriegelt' });
        expect(doorState(door, true, true)).toMatchObject({ open: true, tone: 'open', text: 'Offen' });
        // open beats the lock (a door can be locked while open – the bolt sticks out)
        expect(doorState(door, false, 1).tone).toBe('open');
        expect(doorState(door, undefined, undefined)).toMatchObject({ tone: 'unknown', text: '–' });
        expect(doorState({ lockId: 'l' }, 'true', undefined)).toMatchObject({ locked: false, text: 'Entriegelt' });
    });
    it('inverted lock and contact', () => {
        const inv = { lockId: 'l', lockInvert: true, contactId: 'c', contactInvert: true };
        expect(doorState(inv, true, true)).toMatchObject({ locked: true, open: false, tone: 'locked' });
        expect(doorLockValues(inv)).toEqual({ lock: true, unlock: false });
        expect(doorLockValues({})).toEqual({ lock: false, unlock: true });
    });
});

describe('blind widget', () => {
    it('turns the position into "how far closed" and back', () => {
        // ioBroker: 0 = closed, 100 = open
        expect(blindClosedPct({}, 100)).toBe(0);
        expect(blindClosedPct({}, 40)).toBe(60);
        expect(blindClosedPct({}, '25,5')).toBe(75);
        expect(blindValueFor({}, 60)).toBe(40);
        // inverted, other range (e.g. 0–255)
        expect(blindClosedPct({ blindInvert: true }, 30)).toBe(30);
        expect(blindValueFor({ blindInvert: true, blindMax: 255 }, 100)).toBe(255);
        expect(blindClosedPct({ blindMax: 255 }, 255)).toBe(0);
        expect(blindClosedPct({}, undefined)).toBeUndefined();
        expect(blindText(0)).toBe('Offen');
        expect(blindText(100)).toBe('Zu');
        expect(blindText(35)).toBe('35 % zu');
    });
    it('slats', () => {
        expect(tiltClosedPct({}, 100)).toBe(0);
        expect(tiltClosedPct({ tiltInvert: true }, 80)).toBe(80);
        expect(tiltValueFor({}, 30)).toBe(70);
    });
});
