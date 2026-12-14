import { describe, expect, it } from 'vitest';
import type { DatapointInfo, StateInfo } from '../iobroker/backend';
import { applyAcks, connectionOk, HEALTH_GRACE, pruneAcks, solvedAcks, healthProblems, healthSources, planSources, problemMatcher, robotError, sinceText, watcherList } from './health';

const dp = (id: string, role: string, extra: Partial<DatapointInfo> = {}): DatapointInfo => ({ id, name: id, role, rooms: [], functions: [], ...extra });
const NOW = 10_000_000;
const old = (val: StateInfo['val']): StateInfo => ({ val, ack: true, ts: NOW - HEALTH_GRACE - 1000 });
const fresh = (val: StateInfo['val']): StateInfo => ({ val, ack: true, ts: NOW - 5000 });

describe('healthSources', () => {
    const points = [
        dp('zigbee.0.abc.available', 'indicator.reachable', { deviceId: 'zigbee.0.abc', device: 'Sensor Bad', rooms: ['Bad'] }),
        dp('hm-rpc.0.X1.0.UNREACH', 'indicator.maintenance.unreach', { deviceId: 'hm-rpc.0.X1', device: 'Thermostat' }),
        dp('hm-rpc.0.X1.0.STICKY_UNREACH', 'indicator.unreach', { deviceId: 'hm-rpc.0.X1', device: 'Thermostat' }),
        dp('hm-rpc.0.X2.0.STICKY_UNREACH', 'indicator.unreach.sticky', { deviceId: 'hm-rpc.0.X2', device: 'Aktor' }),
        dp('hm-rpc.0.X1.0.LOWBAT', 'indicator.maintenance.lowbat', { deviceId: 'hm-rpc.0.X1', device: 'Thermostat' }),
        dp('zigbee.0.abc.battery', 'value.battery', { unit: '%', deviceId: 'zigbee.0.abc', device: 'Sensor Bad' }),
        dp('modbus.0.soc', 'value.battery', { unit: '%' }),
        dp('hue.0.info.connection', 'indicator.connected'),
        dp('zigbee.0.info.connection', 'indicator.connected'),
        dp('javascript.0.temp', 'value.temperature'),
    ];
    const instances = [
        { id: 'hue.0', name: 'Hue', enabled: true, mode: 'daemon' },
        { id: 'zigbee.0', name: 'Zigbee', enabled: false, mode: 'daemon' },
        { id: 'daswetter.0', name: 'Wetter', enabled: true, mode: 'schedule' },
    ];

    it('finds adapters and device indicators, leaves out excluded batteries', () => {
        const s = healthSources(points, instances, { exclude: ['modbus.0.soc'] });
        const kinds = Object.fromEntries(s.map(x => [x.id, x.kind]));
        expect(kinds).toEqual({
            'system.adapter.hue.0.alive': 'alive',
            'hue.0.info.connection': 'connection',
            'zigbee.0.abc.available': 'reachable',
            'hm-rpc.0.X1.0.UNREACH': 'unreach',
            'hm-rpc.0.X1.0.LOWBAT': 'lowbat',
            'zigbee.0.abc.battery': 'battery',
        });
        expect(s.find(x => x.id === 'zigbee.0.abc.available')).toMatchObject({ title: 'Sensor Bad', room: 'Bad', deviceId: 'zigbee.0.abc' });
    });

    it('takes the Device-Watcher lists instead of its own guesses', () => {
        const s = healthSources([...points, dp('device-watcher.0.offlineList', 'json'), dp('device-watcher.0.lowBatteryList', 'json')], []);
        expect(s.map(x => x.kind).sort()).toEqual(['dwBattery', 'dwOffline']);
    });
});

describe('healthProblems', () => {
    const sources = healthSources(
        [
            dp('zigbee.0.abc.available', 'indicator.reachable', { deviceId: 'zigbee.0.abc', device: 'Sensor Bad', rooms: ['Bad'] }),
            dp('zigbee.0.abc.battery', 'value.battery', { unit: '%', deviceId: 'zigbee.0.abc', device: 'Sensor Bad' }),
            dp('zigbee.0.abc.low', 'indicator.lowbat', { deviceId: 'zigbee.0.abc', device: 'Sensor Bad' }),
            dp('shelly.0.info.connection', 'indicator.connected'),
        ],
        [{ id: 'shelly.0', name: 'Shelly', enabled: true, mode: 'daemon' }],
        { robots: [{ statusId: 'dreame.0.x.state.status', title: 'Sauger', dreame: true }] },
    );

    it('reports lasting problems, sorted by kind, one per device and kind', () => {
        const p = healthProblems(
            sources,
            {
                'system.adapter.shelly.0.alive': old(false),
                'shelly.0.info.connection': old(false),
                'zigbee.0.abc.available': old(false),
                'zigbee.0.abc.battery': old(12),
                'zigbee.0.abc.low': old(true),
                'dreame.0.x.state.status': old(12),
            },
            {},
            NOW,
        );
        expect(p.map(x => [x.kind, x.key])).toEqual([
            ['adapter', 'adapter:shelly.0'],
            ['offline', 'offline:zigbee.0.abc'],
            ['battery', 'battery:zigbee.0.abc'],
            ['error', 'error:dreame.0.x'],
        ]);
        expect(p[1]).toMatchObject({ title: 'Sensor Bad', room: 'Bad', detail: 'Nicht erreichbar' });
    });

    it('waits out short drop-outs and honours threshold and ignore list', () => {
        const values = { 'zigbee.0.abc.available': fresh(false), 'zigbee.0.abc.battery': old(25), 'system.adapter.shelly.0.alive': old(true), 'shelly.0.info.connection': old(false) };
        expect(healthProblems(sources, values, {}, NOW).map(x => x.key)).toEqual(['connection:shelly.0']);
        expect(healthProblems(sources, values, { battery: 30, ignore: ['connection:shelly.0'] }, NOW).map(x => x.key)).toEqual(['battery:zigbee.0.abc']);
        // only the chosen kinds
        expect(healthProblems(sources, values, { battery: 30, kinds: ['battery'] }, NOW).map(x => x.key)).toEqual(['battery:zigbee.0.abc']);
        // a waiting time per kind: offline only after 10 minutes, batteries at once
        const ten = { 'zigbee.0.abc.available': { val: false, ack: true, ts: NOW - 5 * 60000 }, 'zigbee.0.abc.battery': fresh(5) };
        expect(healthProblems(sources, ten, { delay: { offline: 10, battery: 0 } }, NOW).map(x => x.key)).toEqual(['battery:zigbee.0.abc']);
        expect(healthProblems(sources, ten, { delay: { offline: 4 } }, NOW).map(x => x.key)).toEqual(['offline:zigbee.0.abc']);
        // the last change counts, not the last update
        const lc = { 'zigbee.0.abc.available': { val: false, ack: true, ts: NOW, lc: NOW - HEALTH_GRACE * 2 } };
        expect(healthProblems(sources, lc, {}, NOW).map(x => x.key)).toEqual(['offline:zigbee.0.abc']);
    });
});

describe('helpers', () => {
    it('reads Device-Watcher lists', () => {
        expect(watcherList(JSON.stringify([{ Device: 'Fenster Bad', Adapter: 'zigbee', Battery: '9%' }, { Device: '--none--' }]))).toEqual([
            { name: 'Fenster Bad (zigbee)', detail: '9%' },
        ]);
        expect(watcherList('kaputt')).toEqual([]);
    });

    it('recognises robot errors', () => {
        expect(robotError(12, true)).toBeTruthy();
        expect(robotError(2, true)).toBeNull();
        expect(robotError('Error: stuck')).toBeTruthy();
    });

    it('reports the robot error datapoint while the status says standby', () => {
        const src = healthSources([], [], { robots: [{ statusId: 'dreame.0.x.status.status', errorId: 'dreame.0.x.status.error', title: 'Sauger', dreame: true }] });
        const at = (val: number | string, status = 17) => ({
            'dreame.0.x.status.error': { val, ack: true, ts: 0, lc: 0 },
            'dreame.0.x.status.status': { val: status, ack: true, ts: 0, lc: 0 },
        });
        const p = healthProblems(src, at(107), {}, 10 * 60000);
        expect(p.map(x => x.detail)).toEqual(['Frischwassertank leer']);
        expect(healthProblems(src, at(0), {}, 10 * 60000)).toEqual([]);
        // status "Fehler" too: still one problem, with the error's text
        expect(healthProblems(src, at(107, 12), {}, 10 * 60000).map(x => x.detail)).toEqual(['Frischwassertank leer']);
    });

    it('reports a robot shown by two objects once', () => {
        const src = healthSources([], [], {
            robots: [
                { statusId: 'dreame.0.x.status.status', errorId: 'dreame.0.x.status.error', title: 'Mrs. Schrubber', dreame: true },
                { statusId: 'dreame.0.x.status.state', errorId: 'dreame.0.x.status.error', title: 'Saugroboter', dreame: true },
            ],
        });
        const v = { val: 107, ack: true, ts: 0, lc: 0 };
        const p = healthProblems(src, { 'dreame.0.x.status.error': v, 'dreame.0.x.status.status': { ...v, val: 17 }, 'dreame.0.x.status.state': { ...v, val: 12 } }, {}, 10 * 60000);
        expect(p.map(x => `${x.title}: ${x.detail}`)).toEqual(['Mrs. Schrubber: Frischwassertank leer']);
    });

    it('matches datapoints of the same device', () => {
        const m = problemMatcher(
            [{ key: 'offline:zigbee.0.abc', kind: 'offline', title: 'x', detail: '', deviceId: 'zigbee.0.abc', sourceId: 'zigbee.0.abc.available' }],
            [{ id: 'other.0.alias', deviceId: 'zigbee.0.abc' }],
        );
        expect(m('zigbee.0.abc.temperature')?.key).toBe('offline:zigbee.0.abc');
        expect(m('other.0.alias')?.key).toBe('offline:zigbee.0.abc');
        expect(m('zigbee.0.abcd.x')).toBeUndefined();
    });

    it('says since when', () => {
        expect(sinceText(NOW - 5 * 60000, NOW)).toBe('seit 5 Min.');
        expect(sinceText(NOW - 3 * 3600000, NOW)).toBe('seit 3 Std.');
        expect(sinceText(NOW - 3 * 86400000, NOW)).toBe('seit 3 Tagen');
    });

    it('acknowledges one occurrence of a problem', () => {
        const p = { key: 'offline:x', kind: 'offline' as const, title: 'x', detail: '', since: 1000 };
        expect(applyAcks([p], { 'offline:x': { since: 1000, at: 5000 } })[0].acked).toBe(true);
        // back again later: open again
        expect(applyAcks([{ ...p, since: 9000 }], { 'offline:x': { since: 1000, at: 5000 } })[0].acked).toBeUndefined();
        // solved (value known, problem gone): taken back; value not loaded yet: kept
        const acks = { 'offline:x': { since: 1000, at: 5000, source: 'x.available' }, 'battery:y': { since: 0, at: 5000, source: 'y.bat' } };
        expect(solvedAcks(acks, [], { 'x.available': { val: true } })).toEqual(['offline:x']);
        expect(solvedAcks(acks, [p], { 'x.available': { val: false } })).toEqual([]);
        expect(Object.keys(pruneAcks({ a: { since: 0, at: NOW - 1000 }, b: { since: 0, at: NOW - 40 * 86400000 } }, NOW))).toEqual(['a']);
    });
});

describe('connectionOk', () => {
    it('booleans, numbers and the MQTT broker client list', () => {
        expect(connectionOk(true)).toBe(true);
        expect(connectionOk(false)).toBe(false);
        expect(connectionOk(1)).toBe(true);
        expect(connectionOk(0)).toBe(false);
        expect(connectionOk('true')).toBe(true);
        expect(connectionOk('false')).toBe(false);
        expect(connectionOk('shelly1,tasmota-kueche')).toBe(true);
        expect(connectionOk('mqtt-client')).toBe(true);
        expect(connectionOk('')).toBe(false);
    });
});

describe('problems hidden for good', () => {
    it('keeps a readable label and shows the problem again', async () => {
        const { hideProblems, hiddenLabel } = await import('./health');
        const s = hideProblems({ battery: 15 }, [{ key: 'offline:hue.0.lampe', title: 'Stehlampe', detail: 'nicht erreichbar' }]);
        expect(s.ignore).toEqual(['offline:hue.0.lampe']);
        expect(hiddenLabel(s, 'offline:hue.0.lampe')).toBe('Stehlampe – nicht erreichbar');
        expect(hiddenLabel(s, 'battery:x.y')).toBe('Batterie: x.y');
        // hiding twice does not list it twice
        expect(hideProblems(s, [{ key: 'offline:hue.0.lampe', title: 'Stehlampe', detail: '' }]).ignore).toEqual(['offline:hue.0.lampe']);
        const back = hideProblems(s, [{ key: 'offline:hue.0.lampe', title: '', detail: '' }], false);
        expect(back).toEqual({ battery: 15, ignore: [], ignoreLabels: undefined });
    });
});

describe('plan sources', () => {
    const old = (val: StateInfo['val']): StateInfo => ({ val, ack: true, ts: 1, lc: 1 });
    it('reports status datapoints entered at plan nodes', () => {
        const auto = [{ id: 'hue.0.lamp.reachable', kind: 'reachable' as const, title: 'Lampe' }];
        const nodes = [
            { kind: 'device', stateId: 'ping.0.nas', label: 'NAS' },
            { kind: 'host', stateId: 'mqtt.0.printer.status' },
            { kind: 'device', stateId: 'hue.0.lamp.reachable', label: 'doppelt' },
            { kind: 'device', stateId: 'x.0.y', noReport: true },
            { kind: 'adapter', stateId: 'z.0.z' },
        ];
        const plan = planSources(nodes, auto);
        expect(plan.map(s => [s.id, s.title])).toEqual([
            ['ping.0.nas', 'NAS'],
            ['mqtt.0.printer.status', 'Host'],
        ]);
        const problems = healthProblems(plan, { 'ping.0.nas': old(false), 'mqtt.0.printer.status': old('Papierstau') });
        expect(problems.map(p => [p.key, p.kind, p.detail])).toEqual([['offline:plan:ping.0.nas', 'offline', 'Nicht erreichbar']]);
        const err = healthProblems(plan, { 'ping.0.nas': old('online'), 'mqtt.0.printer.status': old('error') });
        expect(err.map(p => [p.key, p.kind, p.detail])).toEqual([['error:plan:mqtt.0.printer.status', 'error', 'Status: error']]);
    });
    it('honours "true = fault" and the kinds switched off', () => {
        const plan = planSources([{ kind: 'device', stateId: 'a.0.fault', invert: true, label: 'Pumpe' }], []);
        expect(healthProblems(plan, { 'a.0.fault': old(true) }).map(p => p.detail)).toEqual(['Nicht erreichbar']);
        expect(healthProblems(plan, { 'a.0.fault': old(false) })).toEqual([]);
        expect(healthProblems(plan, { 'a.0.fault': old(true) }, { kinds: ['battery'] })).toEqual([]);
    });
});
