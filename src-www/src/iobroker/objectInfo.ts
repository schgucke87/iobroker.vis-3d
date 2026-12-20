import type { DatapointInfo, InstanceInfo } from './backend';
import { objectName } from './backend';

/**
 * The datapoint and instance lists out of ioBroker objects – shared by the browser
 * (socket connection) and the adapter process (system status), so both see the same.
 */

export interface ObjectsForDatapoints {
    states: Record<string, ioBroker.Object>;
    channels: Record<string, ioBroker.Object>;
    devices: Record<string, ioBroker.Object>;
    rooms: Record<string, ioBroker.EnumObject>;
    functions: Record<string, ioBroker.EnumObject>;
}

/** Every state with its name, room/function enums and the device (or channel) above it. */
export function datapointsFromObjects({ states, channels, devices, rooms, functions }: ObjectsForDatapoints): DatapointInfo[] {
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
}

/** The adapter instances (system.adapter.*). */
export function instancesFromObjects(objs: Record<string, ioBroker.InstanceObject>): InstanceInfo[] {
    return Object.values(objs).map(o => ({
        id: o._id.replace(/^system\.adapter\./, ''),
        name: objectName(o.common?.titleLang ?? o.common?.title ?? o.common?.name, o._id.replace(/^system\.adapter\./, '')),
        enabled: !!o.common?.enabled,
        mode: String(o.common?.mode ?? 'daemon'),
        ...(typeof (o.common as { type?: unknown })?.type === 'string' ? { type: (o.common as { type: string }).type } : {}),
    }));
}
