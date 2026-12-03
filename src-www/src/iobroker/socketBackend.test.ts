import { describe, expect, it } from 'vitest';
import { SocketBackend } from './socketBackend';

/** Just enough of the socket client: states on the "server", a switchable connection. */
function fakeConnection() {
    const server: Record<string, { val: unknown; ack: boolean; ts: number }> = {};
    const handlers: ((c: boolean) => void)[] = [];
    let connected = true;
    const conn = {
        registerConnectionHandler: (h: (c: boolean) => void) => handlers.push(h),
        isConnected: () => connected,
        subscribeState: () => (connected ? Promise.resolve() : Promise.reject(new Error('not connected'))),
        unsubscribeState: () => undefined,
        getStates: (ids: string[]) =>
            connected ? Promise.resolve(Object.fromEntries(ids.map(id => [id, server[id]]))) : Promise.reject(new Error('not connected')),
    };
    return {
        conn,
        server,
        drop: () => ((connected = false), handlers.forEach(h => h(false))),
        reconnect: () => ((connected = true), handlers.forEach(h => h(true))),
    };
}

const tick = () => new Promise(r => setTimeout(r, 0));

describe('socket backend', () => {
    it('reads the values again after a reconnect (changes while offline are not missed)', async () => {
        const f = fakeConnection();
        f.server['a.light'] = { val: false, ack: true, ts: 1 };
        const b = new SocketBackend(f.conn as never, 'test', false);
        const seen: unknown[] = [];
        b.subscribe(['a.light'], (_id, s) => seen.push(s?.val));
        await tick();
        expect(seen).toEqual([false]);

        f.drop();
        f.server['a.light'] = { val: true, ack: true, ts: 2 }; // switched while the tablet slept
        f.reconnect();
        await tick();
        expect(seen).toEqual([false, true]);
    });

    it('subscribing without a connection fails quietly and is caught up on connect', async () => {
        const f = fakeConnection();
        f.drop();
        f.server['a.temp'] = { val: 21.5, ack: true, ts: 5 };
        const b = new SocketBackend(f.conn as never, 'test', false);
        const seen: unknown[] = [];
        const unsub = b.subscribe(['a.temp'], (_id, s) => seen.push(s?.val));
        await tick();
        expect(seen).toEqual([]);
        f.reconnect();
        await tick();
        expect(seen).toEqual([21.5]);
        // after unsubscribing nothing is read for it any more
        unsub();
        f.reconnect();
        await tick();
        expect(seen).toEqual([21.5]);
    });
});
