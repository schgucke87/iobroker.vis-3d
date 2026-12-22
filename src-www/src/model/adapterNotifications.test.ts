// @ts-nocheck – tests the adapter process (Node.js), outside the browser code's types
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

// the adapter process's notification logic (lib/notifications.cjs, plain Node.js)
const N = createRequire(import.meta.url)('../../../lib/notifications.cjs');

describe('adapter notifications', () => {
    it('turns what a script sends into a message', () => {
        expect(N.normalizeMessage('Waschmaschine fertig')).toEqual({ message: { text: 'Waschmaschine fertig' }, media: {} });
        // JSON written to the send datapoint
        expect(N.normalizeMessage('{"title":"Post","text":"Briefkasten","level":"warn"}').message).toEqual({ title: 'Post', text: 'Briefkasten', level: 'warn' });
        // telegram-like "message" / "caption", unknown level and a link that is no web address dropped
        expect(N.normalizeMessage({ caption: 'Hallo', level: 'laut', url: 'javascript:x' }).message).toEqual({ text: 'Hallo' });
        expect(N.normalizeMessage({ message: 'x', url: 'https://a.de' }).message).toEqual({ text: 'x', url: 'https://a.de' });
        expect(N.normalizeMessage(42).message).toEqual({ text: '42' });
    });
    it('tells where pictures and videos come from', () => {
        expect(N.mediaSource('/opt/iobroker/snap.jpg')).toEqual({ kind: 'file', path: '/opt/iobroker/snap.jpg' });
        expect(N.mediaSource('http://192.168.1.5/snap.jpg')).toEqual({ kind: 'url', url: 'http://192.168.1.5/snap.jpg' });
        expect(N.mediaSource('cameras.0.haustuer')).toEqual({ kind: 'camera', instance: 'cameras.0', name: 'haustuer' });
        const d = N.mediaSource('data:image/png;base64,iVBORw0KGgo=');
        expect(d.kind).toBe('buffer');
        expect(d.mime).toBe('image/png');
        // a Buffer as it arrives through sendTo (JSON)
        const b = N.mediaSource({ type: 'Buffer', data: [0xff, 0xd8, 1] });
        expect(b.kind).toBe('buffer');
        expect([...b.data]).toEqual([0xff, 0xd8, 1]);
        expect(N.mediaSource('')).toBeNull();
        expect(N.mediaSource(12)).toBeNull();
    });
    it('picks the file extension', () => {
        expect(N.mediaExt('image', { mime: 'image/png; charset=x' })).toBe('png');
        expect(N.mediaExt('video', { name: '/a/clip.MOV' })).toBe('mov');
        expect(N.mediaExt('image', { name: '/a/b.jpeg' })).toBe('jpg');
        expect(N.mediaExt('image', { name: '/a/b.exe', data: Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(20)]) })).toBe('jpg');
        expect(N.mediaExt('video', { data: Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(8)]) })).toBe('mp4');
        expect(N.mediaExt('video', {})).toBe('mp4');
    });
    it('keeps the newest messages and names the files of the others', () => {
        const ns = 'vis-3d.0';
        const list = Array.from({ length: 5 }, (_, i) => ({ id: `m${i}`, ts: i, image: `/${ns}/notifications/m${i}-image.jpg` }));
        list.push({ id: 'ext', ts: -1, image: 'https://x.de/a.jpg' }, { id: 'old', ts: -2, image: '/0_userdata.0/vis3d/notifications/old.jpg' });
        const { list: kept, removed } = N.trimList(list, ns, 3);
        expect(kept.map((e: { id: string }) => e.id)).toEqual(['m4', 'm3', 'm2']);
        // only files in the instance's own storage are deleted
        expect(removed.sort()).toEqual(['notifications/m0-image.jpg', 'notifications/m1-image.jpg']);
        expect(N.orphanFiles(list, [], ns)).toHaveLength(5);
        expect(N.parseList('kaputt')).toEqual([]);
        expect(N.parseList('[{"ts":1},{"x":1},null]')).toEqual([{ ts: 1 }]);
    });
    it('sends a message with a dedupe key once, and not for what began before', () => {
        const sent = N.parseSent('');
        expect(N.markSent(sent, 'a', 500, 1000)).toBe('old'); // the first ever: started before
        expect(sent.start).toBe(1000);
        expect(N.markSent(sent, 'b', 1500, 2000)).toBe('new');
        expect(N.markSent(sent, 'b', 1500, 3000)).toBe('duplicate');
        expect(N.markSent(sent, 'c', undefined, 3000)).toBe('new');
        expect(N.parseSent(JSON.stringify(sent))).toEqual(sent);
        expect(N.parseSent('kaputt')).toEqual({ start: 0, keys: [] });
        expect(N.normalizeMessage({ text: 'x', dedupe: 'k', since: 5 })).toMatchObject({ dedupe: 'k', since: 5 });
    });
    it('builds a short push from a message', () => {
        const P = createRequire(import.meta.url)('../../../lib/push.cjs');
        const out = P.pushPayload({ id: 'a', ts: 5, title: 'Haustür', text: 'x'.repeat(3000), level: 'warn', icon: '🔔', image: '/vis-3d.0/notifications/a.jpg' });
        expect(out).toMatchObject({ id: 'a', title: '🔔 Haustür', level: 'warn', image: '/vis-3d.0/notifications/a.jpg', ts: 5 });
        expect(out.body).toHaveLength(1000);
        // data: pictures are too big for a push; a video only as a hint
        expect(P.pushPayload({ id: 'b', ts: 1, image: 'data:image/png;base64,AAAA', video: '/v.mp4', level: 'alarm' })).toEqual({ id: 'b', ts: 1, title: 'Alarm', body: '🎬 Video', level: 'alarm' });
        expect(P.deviceId('https://fcm.googleapis.com/x')).toMatch(/^[0-9a-f]{16}$/);
    });
    it('takes quick actions from the script and checks them before they run', () => {
        const { message } = N.normalizeMessage({ title: 'Haustür', actions: [{ label: 'Öffnen', stateId: 'hm-rpc.0.ABC.1.OPEN', confirm: 1 }, { label: 'Licht', stateId: 'bad id', value: false }, { label: 'x' }, { label: 'y' }] });
        expect(message.actions).toEqual([{ label: 'Öffnen', stateId: 'hm-rpc.0.ABC.1.OPEN', value: true, confirm: true }, { label: 'Licht' }, { label: 'x' }]);
        expect(message.validFor).toBe(N.DEFAULT_VALID_FOR);
        expect(N.normalizeMessage({ text: 'x', actions: [{ label: 'a' }], validFor: 0 }).message.validFor).toBeUndefined();
        const entry = { id: 'm', ts: 1000, actions: message.actions, validFor: 60 };
        expect(N.actionBlocked(entry, 0, 2000)).toBeNull();
        expect(N.actionBlocked(entry, 5, 2000)).toContain('nicht gefunden');
        expect(N.actionBlocked(entry, 0, 1000 + 61_000)).toBe('abgelaufen');
        expect(N.actionBlocked({ ...entry, done: { label: 'Öffnen' } }, 0, 2000)).toContain('schon');
        const P = createRequire(import.meta.url)('../../../lib/push.cjs');
        expect(P.pushPayload({ id: 'm', ts: 1, title: 'T', actions: [{ label: 'Öffnen', icon: '🔓' }, { label: 'B' }, { label: 'C' }] }).actions).toEqual([
            { action: '0', title: '🔓 Öffnen' },
            { action: '1', title: 'B' },
        ]);
        expect(P.pushPayload({ id: 'm', ts: 1, title: 'T', actions: [{ label: 'A' }], done: { label: 'A' } }).actions).toBeUndefined();
    });
    it('knows where vis-3d is served (older settings had a checkbox)', () => {
        const { serveMode } = createRequire(import.meta.url)('../../../lib/webFiles.cjs');
        expect(serveMode({})).toBe('web');
        expect(serveMode({ webEnabled: true })).toBe('both');
        expect(serveMode({ serve: 'own', webEnabled: false })).toBe('own');
        expect(serveMode({ serve: 'quatsch', webEnabled: true })).toBe('both');
    });
    it('takes the entry the own proxy added to X-Forwarded-…', () => {
        const { lastForwarded } = createRequire(import.meta.url)('../../../lib/webServer.cjs');
        // the client made up the first entries, the proxy appended the real address
        expect(lastForwarded('1.2.3.4, 10.0.0.66')).toBe('10.0.0.66');
        expect(lastForwarded('10.0.0.66')).toBe('10.0.0.66');
        expect(lastForwarded(['1.1.1.1', '10.0.0.66'])).toBe('10.0.0.66');
        expect(lastForwarded('http, https')).toBe('https');
        expect(lastForwarded(undefined)).toBe('');
        expect(lastForwarded(' , ')).toBe('');
    });
});

