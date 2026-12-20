import { describe, expect, it } from 'vitest';
import { guessDeviceName, keyBytes, pushSupport, sameKey, type PushEnv } from './push';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36';
const IPAD_DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1';
const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36 Edg/126.0';

const env = (e: Partial<PushEnv>): PushEnv => ({ secure: true, serviceWorker: true, pushManager: true, notification: true, permission: 'default', userAgent: ANDROID, standalone: false, demo: false, ...e });

describe('push', () => {
    it('says why push does not work here', () => {
        expect(pushSupport(env({}))).toEqual({ ok: true });
        expect(pushSupport(env({ secure: false }))).toMatchObject({ ok: false, reason: expect.stringContaining('HTTPS') });
        // iPhone / iPad (also as "Mac" with touch): only the installed app
        expect(pushSupport(env({ userAgent: IPHONE }))).toMatchObject({ ok: false, fix: expect.stringContaining('Home-Bildschirm') });
        expect(pushSupport(env({ userAgent: IPAD_DESKTOP }))).toMatchObject({ ok: false });
        expect(pushSupport(env({ userAgent: IPHONE, standalone: true }))).toEqual({ ok: true });
        // an old iPad without the push manager
        expect(pushSupport(env({ userAgent: IPHONE, standalone: true, pushManager: false }))).toMatchObject({ ok: false, reason: expect.stringContaining('kann keine') });
        expect(pushSupport(env({ permission: 'denied' }))).toMatchObject({ ok: false, reason: expect.stringContaining('blockiert') });
        expect(pushSupport(env({ demo: true, secure: false }))).toMatchObject({ reason: expect.stringContaining('Demo') });
    });
    it('names the device', () => {
        expect(guessDeviceName(IPHONE)).toBe('iPhone');
        expect(guessDeviceName(IPAD_DESKTOP)).toBe('iPad');
        expect(guessDeviceName(ANDROID)).toBe('Android – Chrome');
        expect(guessDeviceName(WIN)).toBe('Windows – Edge');
    });
    it('turns the key into bytes and compares it', () => {
        const k = keyBytes('BAEC_-8');
        expect([...k]).toEqual([4, 1, 2, 255, 239]);
        expect(sameKey(k.buffer as ArrayBuffer, k)).toBe(true);
        expect(sameKey(new Uint8Array([4, 1]).buffer, k)).toBe(false);
        expect(sameKey(null, k)).toBe(false);
    });
});
