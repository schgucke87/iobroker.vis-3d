import { Connection } from '@iobroker/socket-client';
import type { Backend, DatapointInfo, EnumInfo, FileStore, InstanceInfo, StateInfo, StateValue } from './backend';
import { objectName } from './backend';
import { detectDevicesInObjects, type DetectionResult } from './devices';

/** Namespace of the adapter instance's file storage (meta object "vis-3d.0"). */
export const FILE_NAMESPACE = 'vis-3d.0';

/** Connection to ioBroker through the web adapter's socket.io / websocket endpoint. */
export class SocketBackend implements Backend {
    kind = 'iobroker' as const;
    label: string;
    files: FileStore | null;
    private datapoints: Promise<DatapointInfo[]> | null = null;
    private objects: Promise<AllObjects> | null = null;
    /** Open subscriptions, to read their values again after a reconnect. */
    private groups = new Set<{ ids: string[]; handler: (id: string, state: ioBroker.State | null | undefined) => void }>();
    private refreshing = false;

    constructor(
        private conn: Connection,
        host: string,
        hasFileStorage: boolean,
    ) {
        this.label = hasFileStorage
            ? `ioBroker (${host})`
            : `ioBroker (${host}) – Adapter vis-3d nicht installiert, Projekt wird im Browser gespeichert`;
        this.files = hasFileStorage ? new IoBrokerFiles(conn) : null;
        // the socket client subscribes again after a reconnect, but only reports later changes:
        // whatever changed while the connection was down (tablet asleep, Wi-Fi switch) must be read
        conn.registerConnectionHandler(connected => connected && this.refresh());
    }

    /** Connects and waits for the first successful connection (or fails after `timeoutMs`). */
    static async connect(opts: { host?: string; port?: number; protocol?: string }, timeoutMs = 8000): Promise<SocketBackend> {
        const conn = new Connection({
            name: 'vis-3d',
            host: opts.host ?? location.hostname,
            port: opts.port ?? (location.port || (location.protocol === 'https:' ? 443 : 80)),
            protocol: (opts.protocol ?? location.protocol) as 'http:' | 'https:',
            doNotLoadAllObjects: true,
            doNotLoadACL: true,
            autoSubscribes: [],
        });
        await Promise.race([
            conn.waitForFirstConnection(),
            new Promise((_, reject) => setTimeout(() => reject(new Error('Zeitüberschreitung beim Verbinden mit ioBroker')), timeoutMs)),
        ]);
        // project files need the adapter's meta object; without it (e.g. dev mode against a
        // system where vis-3d is not installed yet) fall back to browser storage
        const meta = await conn.getObject(FILE_NAMESPACE).catch(() => null);
        return new SocketBackend(conn, opts.host ? `${opts.host}${opts.port ? `:${opts.port}` : ''}` : location.host, meta?.type === 'meta');
    }

    subscribe(ids: string[], cb: (id: string, s: StateInfo | null) => void) {
        const unique = [...new Set(ids.filter(Boolean))];
        if (!unique.length) return () => {};
        const handler = (id: string, state: ioBroker.State | null | undefined) =>
            cb(id, state ? { val: state.val as StateValue, ack: state.ack, ts: state.ts, lc: state.lc } : null);
        const group = { ids: unique, handler };
        this.groups.add(group);
        // subscribeState delivers changes; the current values are read explicitly
        // (without a connection both fail: the reconnect reads them)
        this.conn.subscribeState(unique, handler).catch(() => undefined);
        this.conn
            .getStates(unique)
            .then(states => {
                for (const id of unique) handler(id, states[id]);
            })
            .catch(() => undefined);
        return () => {
            this.groups.delete(group);
            this.conn.unsubscribeState(unique, handler);
        };
    }

    private defaultHistory: Promise<string> | null = null;

    /** The history instance set in the ioBroker system settings (falls back to history.0). */
    private historyInstance(): Promise<string> {
        if (!this.defaultHistory) {
            this.defaultHistory = this.conn
                .getObject('system.config')
                .then(cfg => ((cfg as ioBroker.SystemConfigObject | null)?.common as { defaultHistory?: string } | undefined)?.defaultHistory || 'history.0')
                .catch(() => 'history.0');
        }
        return this.defaultHistory;
    }

    async getHistory(id: string, opts: { start: number; end: number; step: number; instance?: string }) {
        const instance = opts.instance?.trim() || (await this.historyInstance());
        try {
            const res = await this.conn.getHistory(id, {
                instance,
                start: opts.start,
                end: opts.end,
                step: opts.step,
                aggregate: 'max',
                ignoreNull: true,
            });
            return (res ?? []).map(r => ({ ts: r.ts, val: r.val }));
        } catch (e) {
            const msg = String((e as Error)?.message ?? e);
            throw new Error(`Verlauf von ${instance} nicht lesbar (${msg}) – ist der Adapter installiert und läuft er?`);
        }
    }

    refresh() {
        if (this.refreshing || !this.groups.size || !this.conn.isConnected()) return;
        this.refreshing = true;
        const groups = [...this.groups];
        const ids = [...new Set(groups.flatMap(g => g.ids))];
        this.conn
            .getStates(ids)
            .then(states => {
                for (const g of groups) if (this.groups.has(g)) for (const id of g.ids) if (id in states) g.handler(id, states[id]);
            })
            .catch(() => undefined)
            .finally(() => (this.refreshing = false));
    }

    async cameraImage(instance: string, name: string, width?: number): Promise<string> {
        const res = await this.conn.sendTo<{ data?: string; contentType?: string; error?: unknown }>(instance, 'image', {
            name,
            ...(width ? { width: Math.round(width) } : {}),
            noCache: true,
        });
        if (!res || res.error || !res.data) {
            const why = res?.error ? (typeof res.error === 'string' ? res.error : JSON.stringify(res.error)) : 'keine Antwort';
            throw new Error(`${instance}: ${why}`);
        }
        return `data:${res.contentType || 'image/jpeg'};base64,${res.data}`;
    }

    onConnectionChange(cb: (connected: boolean) => void) {
        this.conn.registerConnectionHandler(cb);
    }

    async sendTo(instance: string, command: string, message: unknown): Promise<unknown> {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`${instance} antwortet nicht`)), 15000)));
        try {
            return await Promise.race([this.conn.sendTo<unknown>(instance, command, message as Record<string, unknown>), timeout]);
        } finally {
            clearTimeout(timer);
        }
    }

    async adapterConfig(instance: string): Promise<Record<string, unknown> | null> {
        const obj = (await this.conn.getObject(`system.adapter.${instance}`).catch(() => null)) as { native?: Record<string, unknown> } | null;
        return obj?.native ?? null;
    }

    async listInstances(): Promise<InstanceInfo[]> {
        const objs = (await this.conn.getObjectViewSystem('instance', 'system.adapter.', 'system.adapter.\u9999')) as Record<string, ioBroker.InstanceObject>;
        return Object.values(objs).map(o => ({
            id: o._id.replace(/^system\.adapter\./, ''),
            name: objectName(o.common?.titleLang ?? o.common?.title ?? o.common?.name, o._id.replace(/^system\.adapter\./, '')),
            enabled: !!o.common?.enabled,
            mode: String(o.common?.mode ?? 'daemon'),
            ...(typeof (o.common as { type?: unknown })?.type === 'string' ? { type: (o.common as { type: string }).type } : {}),
        }));
    }

    async listCameras(instance: string): Promise<string[]> {
        const obj = (await this.conn.getObject(`system.adapter.${instance}`).catch(() => null)) as { native?: { cameras?: { name?: string; enabled?: boolean }[] } } | null;
        return (obj?.native?.cameras ?? []).filter(c => c.name && c.enabled !== false).map(c => c.name!);
    }

    async getStates(ids: string[]): Promise<Record<string, StateValue | null>> {
        const out: Record<string, StateValue | null> = {};
        // in chunks, so a long list does not hit message size limits
        for (let i = 0; i < ids.length; i += 200) {
            const part = ids.slice(i, i + 200);
            const states = await this.conn.getStates(part);
            for (const id of part) out[id] = (states[id]?.val as StateValue | undefined) ?? null;
        }
        return out;
    }

    async stateValues(id: string): Promise<Record<string, string> | null> {
        const obj = (await this.conn.getObject(id).catch(() => null)) as { common?: { states?: unknown } } | null;
        return parseStatesList(obj?.common?.states);
    }

    setState(id: string, val: StateValue) {
        return this.conn.setState(id, val as ioBroker.StateValue, false);
    }

    listDatapoints(): Promise<DatapointInfo[]> {
        if (!this.datapoints) {
            this.datapoints = (async () => {
                const { states, channels, devices, rooms, functions } = await this.loadObjects();
                const parentNames = { ...channels, ...devices } as Record<string, ioBroker.Object>;
                const membership = (enums: Record<string, ioBroker.EnumObject>) => {
                    const map = new Map<string, string[]>();
                    for (const e of Object.values(enums)) {
                        const name = objectName(e.common?.name, e._id.split('.').pop()!);
                        for (const m of e.common?.members ?? []) map.set(m, [...(map.get(m) ?? []), name]);
                    }
                    return map;
                };
                const roomMap = membership(rooms);
                const fnMap = membership(functions);
                /** enums are usually assigned to a channel or device: walk up the id. */
                const lookup = (map: Map<string, string[]>, id: string) => {
                    const parts = id.split('.');
                    while (parts.length > 2) {
                        const hit = map.get(parts.join('.'));
                        if (hit) return hit;
                        parts.pop();
                    }
                    return [];
                };
                /** The nearest device above the datapoint, else the nearest channel. */
                const deviceOf = (id: string): { deviceId?: string; device?: string } => {
                    const parts = id.split('.').slice(0, -1);
                    let channel: string | undefined;
                    for (let n = parts.length; n > 2; n--) {
                        const pid = parts.slice(0, n).join('.');
                        if (devices[pid]) return { deviceId: pid, device: objectName(devices[pid].common?.name, pid.split('.').pop()!) };
                        if (!channel && channels[pid]) channel = pid;
                    }
                    return channel ? { deviceId: channel, device: objectName(channels[channel].common?.name, channel.split('.').pop()!) } : {};
                };
                return Object.values(states).map(o => {
                    const c = (o.common ?? {}) as ioBroker.StateCommon;
                    let name = objectName(c.name, '');
                    if (!name) {
                        const parent = parentNames[o._id.split('.').slice(0, -1).join('.')];
                        name = parent ? `${objectName(parent.common?.name, '')} ${o._id.split('.').pop()}` : o._id.split('.').pop()!;
                    }
                    return {
                        id: o._id,
                        name,
                        role: c.role,
                        type: c.type,
                        unit: c.unit,
                        write: c.write !== false,
                        min: c.min,
                        max: c.max,
                        rooms: lookup(roomMap, o._id),
                        functions: lookup(fnMap, o._id),
                        ...deviceOf(o._id),
                    };
                });
            })().catch(err => {
                this.datapoints = null;
                throw err;
            });
        }
        return this.datapoints;
    }

    /** States, channels, devices and the room/function enums (loaded once per session). */
    private loadObjects(): Promise<AllObjects> {
        if (!this.objects) {
            const end = '\u9999'; // end of the id range
            this.objects = Promise.all([
                this.conn.getObjectViewSystem('state', '', end),
                this.conn.getObjectViewSystem('channel', '', end),
                this.conn.getObjectViewSystem('device', '', end),
                this.conn.getEnums('rooms'),
                this.conn.getEnums('functions'),
            ]).then(([states, channels, devices, rooms, functions]) => ({
                states: states as Record<string, ioBroker.Object>,
                channels: channels as Record<string, ioBroker.Object>,
                devices: devices as Record<string, ioBroker.Object>,
                rooms,
                functions,
            }));
            this.objects.catch(() => (this.objects = null));
        }
        return this.objects;
    }

    async getLocation() {
        const cfg = (await this.conn.getObject('system.config').catch(() => null)) as ioBroker.SystemConfigObject | null;
        const latitude = Number(cfg?.common?.latitude);
        const longitude = Number(cfg?.common?.longitude);
        return Number.isFinite(latitude) && Number.isFinite(longitude) && (latitude !== 0 || longitude !== 0) ? { latitude, longitude } : null;
    }

    async detectDevices(): Promise<DetectionResult> {
        const o = await this.loadObjects();
        return detectDevicesInObjects({ ...o.states, ...o.channels, ...o.devices, ...o.rooms, ...o.functions });
    }

    async listRooms(): Promise<EnumInfo[]> {
        const rooms = await this.conn.getEnums('rooms');
        return Object.values(rooms).map(e => ({
            id: e._id,
            name: objectName(e.common?.name, e._id.split('.').pop()!),
            members: e.common?.members ?? [],
        }));
    }
}

interface AllObjects {
    states: Record<string, ioBroker.Object>;
    channels: Record<string, ioBroker.Object>;
    devices: Record<string, ioBroker.Object>;
    rooms: Record<string, ioBroker.EnumObject>;
    functions: Record<string, ioBroker.EnumObject>;
}

class IoBrokerFiles implements FileStore {
    constructor(private conn: Connection) {}

    async readText(path: string) {
        try {
            const res = await this.conn.readFile(FILE_NAMESPACE, path);
            return typeof res.file === 'string' ? res.file : null;
        } catch {
            return null; // not found
        }
    }

    writeText(path: string, text: string) {
        return this.conn.writeFile64(FILE_NAMESPACE, path, new TextEncoder().encode(text).buffer as ArrayBuffer);
    }

    async readBinary(path: string) {
        try {
            const res = await this.conn.readFile(FILE_NAMESPACE, path, true);
            const s = atob(res.file);
            const bytes = new Uint8Array(s.length);
            for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
            return bytes.buffer;
        } catch {
            return null;
        }
    }

    writeBinary(path: string, data: ArrayBuffer) {
        return this.conn.writeFile64(FILE_NAMESPACE, path, data);
    }

    async list(dir: string) {
        try {
            const entries = await this.conn.readDir(FILE_NAMESPACE, dir);
            return entries
                .filter(e => !e.isDir)
                .map(e => {
                    const st = e.stats ?? {};
                    const modified = e.modifiedAt ?? (typeof st.mtimeMs === 'number' ? st.mtimeMs : st.mtime ? new Date(st.mtime as unknown as string).getTime() : undefined);
                    return { name: e.file, size: typeof st.size === 'number' ? st.size : undefined, modified: Number.isFinite(modified) ? modified : undefined };
                });
        } catch {
            return null;
        }
    }

    async delete(path: string) {
        try {
            await this.conn.deleteFile(FILE_NAMESPACE, path);
        } catch {
            // already gone
        }
    }
}

/** common.states as an object: either { value: name } or the old "value:name;value:name" text. Arrays list the names by index. */
export function parseStatesList(st: unknown): Record<string, string> | null {
    if (!st) return null;
    if (typeof st === 'string') {
        const out: Record<string, string> = {};
        for (const part of st.split(';')) {
            const at = part.indexOf(':');
            if (at > 0) out[part.slice(0, at).trim()] = part.slice(at + 1).trim();
        }
        return Object.keys(out).length ? out : null;
    }
    if (Array.isArray(st)) return Object.fromEntries(st.map((name, i) => [String(i), String(name)]));
    if (typeof st === 'object') return Object.fromEntries(Object.entries(st as Record<string, unknown>).map(([k, v]) => [k, String(v)]));
    return null;
}
