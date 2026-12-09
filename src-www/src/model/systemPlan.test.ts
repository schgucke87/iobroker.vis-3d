import { describe, expect, it } from 'vitest';
import type { HealthSource, Problem } from './health';
import { ALL_ADAPTERS, edgePoint, linkStatus, nodeState, pageStates, parsePlan, suggestPage, type PlanContext, type PlanPage } from './systemPlan';

const sources: HealthSource[] = [
    { id: 'zigbee.0.a.available', kind: 'reachable', title: 'A', deviceId: 'zigbee.0.a' },
    { id: 'zigbee.0.a.battery', kind: 'battery', title: 'A', deviceId: 'zigbee.0.a' },
    { id: 'zigbee.0.b.available', kind: 'reachable', title: 'B', deviceId: 'zigbee.0.b' },
    { id: 'system.adapter.zigbee.0.alive', kind: 'alive', title: 'Zigbee', instance: 'zigbee.0' },
    { id: 'system.adapter.hue.0.alive', kind: 'alive', title: 'Hue', instance: 'hue.0' },
];
const instances = [
    { id: 'zigbee.0', name: 'Zigbee', enabled: true, mode: 'daemon' },
    { id: 'hue.0', name: 'Hue', enabled: true, mode: 'daemon' },
    { id: 'web.0', name: 'Web', enabled: true, mode: 'daemon' },
];
const alive = (v: boolean) => ({ val: v, ack: true, ts: 0 });
const offline: Problem = { key: 'offline:zigbee.0.b', kind: 'offline', title: 'B', detail: 'Nicht erreichbar', deviceId: 'zigbee.0.b', sourceId: 'zigbee.0.b.available' };
const hueDown: Problem = { key: 'adapter:hue.0', kind: 'adapter', title: 'Hue', detail: 'Adapter läuft nicht', sourceId: 'system.adapter.hue.0.alive' };

const ctx = (problems: Problem[]): PlanContext => ({
    problems,
    sources,
    instances,
    connected: true,
    values: { 'system.adapter.zigbee.0.alive': alive(true), 'system.adapter.hue.0.alive': alive(!problems.includes(hueDown)), 'system.adapter.web.0.alive': alive(true) },
});

const node = (id: string, extra: object) => ({ id, x: 0, y: 0, w: 8, h: 3, ...extra }) as PlanPage['nodes'][number];

describe('nodeState', () => {
    it('adapters: one instance and all of them', () => {
        expect(nodeState(node('a', { kind: 'adapter', instance: 'zigbee.0' }), ctx([]))).toMatchObject({ status: 'ok', text: 'läuft' });
        expect(nodeState(node('a', { kind: 'adapter', instance: 'hue.0' }), ctx([hueDown]))).toMatchObject({ status: 'error' });
        expect(nodeState(node('a', { kind: 'adapter', instance: ALL_ADAPTERS }), ctx([hueDown]))).toMatchObject({ status: 'error', text: '2/3 laufen' });
        expect(nodeState(node('a', { kind: 'adapter', instance: ALL_ADAPTERS }), ctx([]))).toMatchObject({ status: 'ok', text: '3/3 laufen' });
    });

    it('devices and groups', () => {
        expect(nodeState(node('d', { kind: 'device', deviceId: 'zigbee.0.b' }), ctx([offline]))).toMatchObject({ status: 'error', text: 'Nicht erreichbar' });
        expect(nodeState(node('d', { kind: 'device', deviceId: 'zigbee.0.a' }), ctx([offline]))).toMatchObject({ status: 'ok' });
        expect(nodeState(node('g', { kind: 'group', prefix: 'zigbee.0' }), ctx([offline]))).toMatchObject({ status: 'error', text: '2 Geräte · 1 offline' });
    });

    it('hosts: datapoint or the connection', () => {
        const c = ctx([]);
        c.values['ping.0.ccu'] = alive(false);
        expect(nodeState(node('h', { kind: 'host', stateId: 'ping.0.ccu' }), c).status).toBe('error');
        expect(nodeState(node('h', { kind: 'host', stateId: 'ping.0.ccu', invert: true }), c).status).toBe('ok');
        expect(nodeState(node('h', { kind: 'host' }), { ...c, connected: false }).status).toBe('error');
    });
});

describe('pageStates', () => {
    it('greys out what depends on a failed node', () => {
        const page: PlanPage = {
            id: 'p',
            title: 'x',
            nodes: [node('hue', { kind: 'adapter', instance: 'hue.0', label: 'Hue' }), node('dev', { kind: 'device', deviceId: 'zigbee.0.b' }), node('w', { kind: 'widget' })],
            links: [
                { id: 'l1', from: 'hue', to: 'dev' },
                { id: 'l2', from: 'dev', to: 'w' },
            ],
        };
        const s = pageStates(page, ctx([hueDown, offline]));
        expect(s.hue.status).toBe('error');
        expect(s.dev).toMatchObject({ status: 'blocked', cause: 'Hue' });
        expect(s.w.status).toBe('none');
        expect(linkStatus(page.links[0], s)).toBe('blocked');
        const s2 = pageStates(page, ctx([offline]));
        expect(linkStatus(page.links[0], s2)).toBe('broken');
    });
});

describe('helpers', () => {
    it('suggests ioBroker, all adapters and the adapters with devices', () => {
        const p = suggestPage({ sources, instances });
        expect(p.nodes.map(n => `${n.kind}:${n.instance ?? n.prefix ?? n.label}`)).toEqual(['host:ioBroker', 'adapter:*', 'adapter:zigbee.0', 'group:zigbee.0']);
        expect(p.links).toHaveLength(3);
    });

    it('clips lines at the box border', () => {
        expect(edgePoint({ x: 0, y: 0, w: 4, h: 2 }, { x: 10, y: 1 })).toEqual({ x: 4, y: 1 });
    });

    it('reads stored plans tolerantly', () => {
        expect(parsePlan('kaputt')).toBeNull();
        expect(parsePlan(JSON.stringify({ pages: [{ id: 'p', title: 'A', nodes: [{ id: 'n', kind: 'quatsch' }, { id: 'm', kind: 'host' }], links: 'x' }] }))?.pages[0]).toMatchObject({
            nodes: [{ id: 'm' }],
            links: [],
        });
    });
});
