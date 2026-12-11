import { describe, expect, it } from 'vitest';
import {
    arrayStateText,
    diskName,
    diskStatusHealth,
    diskTempLevel,
    formatGb,
    parityNow,
    runState,
    unraidInstances,
    unraidProblems,
    unraidProblemSource,
    unraidReadIds,
    unraidServer,
    uptimeText,
} from './unraid';

const IDS = [
    'unraid.0.server.name',
    'unraid.0.metrics.cpu.percentTotal',
    'unraid.0.array.state',
    'unraid.0.array.disks.count',
    'unraid.0.array.disks.10.name',
    'unraid.0.array.disks.2.name',
    'unraid.0.array.disks.2.status',
    'unraid.0.array.disks.2.temp',
    'unraid.0.array.parities.0.name',
    'unraid.0.array.caches.0.name',
    'unraid.0.docker.containers.plex.name',
    'unraid.0.docker.containers.plex.state',
    'unraid.0.docker.containers.plex.commands.start',
    'unraid.0.docker.containers.plex.commands.stop',
    'unraid.0.docker.containers.adguard.state',
    'unraid.0.vms.Win11.state',
    'unraid.0.vms.Win11.commands.forceStop',
    'unraid.1.server.name',
    'other.0.x',
];

describe('unraid server', () => {
    it('finds the instances', () => {
        expect(unraidInstances(IDS)).toEqual(['unraid.0', 'unraid.1']);
    });
    it('parses disks, containers and VMs', () => {
        const s = unraidServer(IDS, 'unraid.0');
        // parity first, disks by number, cache last; "count" is no disk
        expect(s.disks.map(d => `${d.kind}:${d.idx}`)).toEqual(['parity:0', 'disk:2', 'disk:10', 'cache:0']);
        expect(s.containers.map(c => c.key)).toEqual(['adguard', 'plex']);
        expect(s.containers[1].commands).toEqual({ start: 'unraid.0.docker.containers.plex.commands.start', stop: 'unraid.0.docker.containers.plex.commands.stop' });
        expect(s.vms[0].commands.forceStop).toBe('unraid.0.vms.Win11.commands.forceStop');
        expect(s.has.has('server.name')).toBe(true);
        expect(unraidServer(IDS, 'unraid.1').disks).toEqual([]);
    });
    it('subscribes only what exists', () => {
        const ids = unraidReadIds(unraidServer(IDS, 'unraid.0'));
        expect(ids).toContain('unraid.0.metrics.cpu.percentTotal');
        expect(ids).toContain('unraid.0.array.disks.2.temp');
        expect(ids).not.toContain('unraid.0.array.disks.10.temp');
        expect(ids).not.toContain('unraid.0.metrics.memory.percentTotal');
    });
});

describe('unraid values', () => {
    it('formats sizes', () => {
        expect(formatGb(980.4)).toBe('980 GB');
        expect(formatGb(3600)).toBe('3,6 TB');
        expect(formatGb(28000)).toBe('28 TB');
        expect(formatGb(undefined)).toBe('–');
    });
    it('names disks', () => {
        expect(diskName({ base: '', kind: 'disk', idx: '3' }, 'disk3')).toBe('disk3');
        expect(diskName({ base: '', kind: 'parity', idx: '1' }, undefined)).toBe('Parität 2');
        expect(diskName({ base: '', kind: 'cache', idx: '0' }, '')).toBe('Cache 0');
    });
    it('rates disk status and temperature', () => {
        expect(diskStatusHealth('DISK_OK')).toBe('ok');
        expect(diskStatusHealth('DISK_NP')).toBe('missing');
        expect(diskStatusHealth('DISK_DSBL')).toBe('bad');
        expect(diskTempLevel(44)).toBe('ok');
        expect(diskTempLevel(46)).toBe('warn');
        expect(diskTempLevel(56)).toBe('hot');
        expect(diskTempLevel(65, 70, 80)).toBe('ok');
        expect(diskTempLevel(0)).toBe('ok');
    });
    it('reads run states', () => {
        expect(runState('RUNNING')).toBe('running');
        expect(runState('PAUSED')).toBe('paused');
        expect(runState('EXITED')).toBe('stopped');
        expect(runState('SHUTOFF')).toBe('stopped');
        expect(runState(null)).toBe('unknown');
    });
    it('array state, uptime, parity', () => {
        expect(arrayStateText('STARTED')).toEqual({ ok: true, text: 'gestartet' });
        expect(arrayStateText('STOPPED').ok).toBe(false);
        const now = Date.parse('2026-01-10T12:00:00Z');
        expect(uptimeText('2026-01-08T10:00:00Z', now)).toBe('2 T 2 Std.');
        expect(uptimeText((now - 90 * 60000) / 1000, now)).toBe('1 Std. 30 Min.');
        expect(parityNow(p => ({ 'array.parityCheck.running': true, 'array.parityCheck.progress': 37 })[p])).toEqual({ progress: 37, paused: false });
        expect(parityNow(() => false)).toBeNull();
    });
});

describe('unraid problems', () => {
    const s = unraidServer(IDS, 'unraid.0');
    it('is quiet when all is fine', () => {
        expect(unraidProblems(s, { 'unraid.0.array.state': 'STARTED', 'unraid.0.array.disks.2.status': 'DISK_OK', 'unraid.0.array.disks.2.temp': 38 }, 'Tower')).toEqual([]);
    });
    it('reports faults', () => {
        const p = unraidProblems(
            s,
            {
                'unraid.0.array.state': 'STOPPED',
                'unraid.0.array.disks.2.name': 'disk2',
                'unraid.0.array.disks.2.status': 'DISK_DSBL',
                'unraid.0.array.disks.2.temp': 58,
                'unraid.0.array.disks.2.numErrors': 3,
                'unraid.0.array.parityCheck.errors': 12,
                'unraid.0.notifications.unread.alert': 1,
            },
            'Tower',
        );
        expect(p.map(x => x.key)).toEqual([
            'unraid:unraid.0:array',
            'unraid:unraid.0.array.disks.2:status',
            'unraid:unraid.0.array.disks.2:temp',
            'unraid:unraid.0.array.disks.2:errors',
            'unraid:unraid.0:parity',
            'unraid:unraid.0:alerts',
        ]);
        expect(p[1]).toMatchObject({ title: 'Tower: disk2', detail: 'Platte deaktiviert (emuliert)' });
        expect(p[2].detail).toBe('Zu heiß: 58 °C');
    });
    it('knows the datapoint behind a problem', () => {
        expect(unraidProblemSource('unraid:unraid.0:array', 'unraid.0')).toBe('unraid.0.array.state');
        expect(unraidProblemSource('unraid:unraid.0:parity', 'unraid.0')).toBe('unraid.0.array.parityCheck.errors');
        expect(unraidProblemSource('unraid:unraid.0.array.disks.2:temp', 'unraid.0')).toBe('unraid.0.array.disks.2.temp');
    });
});
