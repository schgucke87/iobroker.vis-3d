import type { StateValue } from './backend';

/**
 * A simulated Unraid server shaped like the ioBroker.unraid adapter's
 * datapoints: CPU and memory drift, a parity check runs slowly, the
 * container and VM buttons start and stop them.
 */
export const DEMO_UNRAID = 'unraid.0';
const U = DEMO_UNRAID;

interface Point {
    id: string;
    name: string;
    role: string;
    type: 'boolean' | 'number' | 'string';
    val: StateValue;
    unit?: string;
    write?: boolean;
}

const DISKS: { group: string; idx: string; name: string; dev: string; type: string; size: number; used?: number; temp: number; spin: boolean; status?: string }[] = [
    { group: 'parities', idx: '0', name: 'parity', dev: 'sdb', type: 'PARITY', size: 12000, temp: 34, spin: true },
    { group: 'disks', idx: '1', name: 'disk1', dev: 'sdc', type: 'DATA', size: 12000, used: 81, temp: 36, spin: true },
    { group: 'disks', idx: '2', name: 'disk2', dev: 'sdd', type: 'DATA', size: 8000, used: 64, temp: 33, spin: false },
    { group: 'disks', idx: '3', name: 'disk3', dev: 'sde', type: 'DATA', size: 8000, used: 22, temp: 0, spin: false },
    { group: 'caches', idx: '0', name: 'cache', dev: 'nvme0n1', type: 'CACHE', size: 1000, used: 47, temp: 41, spin: true },
];

const CONTAINERS: { key: string; name: string; image: string; state: string; update?: boolean }[] = [
    { key: 'plex', name: 'plex', image: 'plexinc/pms-docker:latest', state: 'RUNNING' },
    { key: 'Home-Assistant', name: 'Home-Assistant', image: 'homeassistant/home-assistant:stable', state: 'RUNNING', update: true },
    { key: 'nextcloud', name: 'nextcloud', image: 'lscr.io/linuxserver/nextcloud', state: 'RUNNING' },
    { key: 'pihole', name: 'pihole', image: 'pihole/pihole:latest', state: 'RUNNING' },
    { key: 'jellyfin', name: 'jellyfin', image: 'jellyfin/jellyfin', state: 'EXITED' },
    { key: 'mosquitto', name: 'mosquitto', image: 'eclipse-mosquitto', state: 'RUNNING', update: true },
];

const VMS: { key: string; name: string; state: string }[] = [
    { key: 'Windows_11', name: 'Windows 11', state: 'SHUTOFF' },
    { key: 'HomeOS', name: 'HomeOS', state: 'RUNNING' },
];

const C_CMDS = ['start', 'stop', 'restart', 'pause', 'resume', 'update'];
const V_CMDS = ['start', 'stop', 'pause', 'resume', 'reboot', 'forceStop'];

export function demoUnraidStates(): Point[] {
    const p = (id: string, name: string, role: string, type: Point['type'], val: StateValue, extra: Partial<Point> = {}): Point => ({ id: `${U}.${id}`, name, role, type, val, ...extra });
    const totalArray = DISKS.filter(d => d.group === 'disks').reduce((a, d) => a + d.size, 0);
    const usedArray = DISKS.filter(d => d.group === 'disks').reduce((a, d) => a + (d.size * (d.used ?? 0)) / 100, 0);
    return [
        p('server.name', 'Server name', 'text', 'string', 'Tower'),
        p('server.status', 'Server status', 'text', 'string', 'online'),
        p('server.lanip', 'LAN IP', 'text', 'string', '192.168.1.10'),
        p('server.localurl', 'Local URL', 'text', 'string', 'http://192.168.1.10'),
        p('info.os.bootTime', 'Boot time', 'value.time', 'string', new Date(Date.now() - (12 * 24 + 5) * 3600_000).toISOString()),
        p('info.os.release', 'Release', 'text', 'string', '7.2.4'),
        p('metrics.cpu.percentTotal', 'CPU', 'value.percent', 'number', 14, { unit: '%' }),
        p('metrics.memory.percentTotal', 'Memory', 'value.percent', 'number', 58, { unit: '%' }),
        p('metrics.memory.usedGb', 'Memory used', 'value', 'number', 18.6, { unit: 'GB' }),
        p('metrics.memory.totalGb', 'Memory total', 'value', 'number', 32, { unit: 'GB' }),
        p('array.state', 'Array state', 'text', 'string', 'STARTED'),
        p('array.capacity.totalGb', 'Total', 'value', 'number', totalArray, { unit: 'GB' }),
        p('array.capacity.usedGb', 'Used', 'value', 'number', Math.round(usedArray), { unit: 'GB' }),
        p('array.capacity.freeGb', 'Free', 'value', 'number', Math.round(totalArray - usedArray), { unit: 'GB' }),
        p('array.capacity.percentUsed', 'Used %', 'value.percent', 'number', Math.round((usedArray / totalArray) * 100), { unit: '%' }),
        p('array.parityCheck.running', 'Parity check running', 'indicator', 'boolean', true),
        p('array.parityCheck.paused', 'Parity check paused', 'indicator', 'boolean', false),
        p('array.parityCheck.progress', 'Parity check progress', 'value.percent', 'number', 37, { unit: '%' }),
        p('array.parityCheck.errors', 'Parity check errors', 'value', 'number', 0),
        p('array.parityCheck.status', 'Parity check status', 'text', 'string', 'RUNNING'),
        p('array.disks.count', 'Disks', 'value', 'number', 3),
        p('docker.updates.availableCount', 'Updates', 'value', 'number', CONTAINERS.filter(c => c.update).length),
        p('docker.updates.hasUpdates', 'Has updates', 'indicator', 'boolean', true),
        p('docker.commands.updateAll', 'Update all', 'button', 'boolean', false, { write: true }),
        p('notifications.unread.alert', 'Alerts', 'value', 'number', 0),
        p('notifications.unread.warning', 'Warnings', 'value', 'number', 1),
        p('notifications.unread.total', 'Unread', 'value', 'number', 3),
        ...DISKS.flatMap(d => {
            const b = `array.${d.group}.${d.idx}`;
            return [
                p(`${b}.name`, 'Name', 'text', 'string', d.name),
                p(`${b}.device`, 'Device', 'text', 'string', d.dev),
                p(`${b}.status`, 'Status', 'indicator.status', 'string', d.status ?? 'DISK_OK'),
                p(`${b}.temp`, 'Temperature', 'value.temperature', 'number', d.temp, { unit: '°C' }),
                p(`${b}.type`, 'Type', 'text', 'string', d.type),
                p(`${b}.sizeGb`, 'Size', 'value', 'number', d.size, { unit: 'GB' }),
                p(`${b}.fsUsedPercent`, 'Used', 'value.percent', 'number', d.used ?? null, { unit: '%' }),
                p(`${b}.isSpinning`, 'Spinning', 'indicator', 'boolean', d.spin),
                p(`${b}.numErrors`, 'Errors', 'value', 'number', 0),
                p(`${b}.warning`, 'Warning', 'value.temperature', 'number', d.type === 'CACHE' ? 70 : 45, { unit: '°C' }),
                p(`${b}.critical`, 'Critical', 'value.temperature', 'number', d.type === 'CACHE' ? 80 : 55, { unit: '°C' }),
            ];
        }),
        ...CONTAINERS.flatMap(c => {
            const b = `docker.containers.${c.key}`;
            return [
                p(`${b}.name`, 'Name', 'text', 'string', c.name),
                p(`${b}.image`, 'Image', 'text', 'string', c.image),
                p(`${b}.state`, 'State', 'indicator.status', 'string', c.state),
                p(`${b}.status`, 'Status', 'text', 'string', c.state === 'RUNNING' ? 'Up 5 days' : 'Exited (0) 2 days ago'),
                p(`${b}.autoStart`, 'Autostart', 'indicator', 'boolean', c.state === 'RUNNING'),
                p(`${b}.isUpdateAvailable`, 'Update available', 'indicator', 'boolean', !!c.update),
                ...C_CMDS.map(k => p(`${b}.commands.${k}`, k, 'button', 'boolean', false, { write: true })),
            ];
        }),
        ...VMS.flatMap(v => {
            const b = `vms.${v.key}`;
            return [
                p(`${b}.name`, 'Name', 'text', 'string', v.name),
                p(`${b}.state`, 'State', 'indicator.status', 'string', v.state),
                ...V_CMDS.map(k => p(`${b}.commands.${k}`, k, 'button', 'boolean', false, { write: true })),
            ];
        }),
    ];
}

/** Drifting load, the parity check moving on, buttons that act. */
export class DemoUnraid {
    constructor(
        private get: (id: string) => StateValue | undefined,
        private set: (id: string, val: StateValue) => void,
    ) {
        setInterval(() => this.tick(), 3000);
    }

    private tick() {
        const n = (id: string) => Number(this.get(`${U}.${id}`) ?? 0);
        const cpu = Math.max(2, Math.min(96, n('metrics.cpu.percentTotal') + (Math.random() - 0.5) * 14));
        this.set(`${U}.metrics.cpu.percentTotal`, Math.round(cpu * 10) / 10);
        const mem = Math.max(40, Math.min(80, n('metrics.memory.percentTotal') + (Math.random() - 0.5) * 2));
        this.set(`${U}.metrics.memory.percentTotal`, Math.round(mem * 10) / 10);
        this.set(`${U}.metrics.memory.usedGb`, Math.round((mem / 100) * 32 * 10) / 10);
        if (this.get(`${U}.array.parityCheck.running`) && !this.get(`${U}.array.parityCheck.paused`)) {
            const pr = n('array.parityCheck.progress') + 0.2;
            this.set(`${U}.array.parityCheck.progress`, pr >= 100 ? 0 : Math.round(pr * 10) / 10);
        }
    }

    /** A button pressed: the container / VM changes its state a moment later, like the adapter reports it. */
    command(id: string, val: StateValue) {
        if (val !== true) return;
        const m = /^unraid\.0\.(docker\.containers|vms)\.([^.]+)\.commands\.(\w+)$/.exec(id);
        if (!m) return;
        const base = `${U}.${m[1]}.${m[2]}`;
        const vm = m[1] === 'vms';
        const next: Record<string, string> = { start: 'RUNNING', resume: 'RUNNING', restart: 'RUNNING', reboot: 'RUNNING', update: 'RUNNING', stop: vm ? 'SHUTOFF' : 'EXITED', forceStop: 'SHUTOFF', pause: 'PAUSED' };
        const to = next[m[3]];
        setTimeout(() => {
            this.set(id, false);
            if (to) this.set(`${base}.state`, to);
            if (!vm) this.set(`${base}.status`, to === 'RUNNING' ? 'Up 1 second' : to === 'PAUSED' ? 'Up 5 days (Paused)' : 'Exited (0) 1 second ago');
            if (m[3] === 'update') this.set(`${base}.isUpdateAvailable`, false);
        }, 1200);
    }
}
