/**
 * Data source abstraction. The app talks to ioBroker through the web
 * adapter's socket (SocketBackend) or, without ioBroker, to simulated
 * datapoints (DemoBackend), so it can be developed and tried standalone.
 */

import type { DetectionResult } from './devices';

export type StateValue = string | number | boolean | null;

export interface StateInfo {
    val: StateValue;
    ack: boolean;
    ts: number;
    /** Last change of the value (ts is also renewed by updates with the same value). */
    lc?: number;
}

/** A datapoint as listed in the datapoint browser. */
export interface DatapointInfo {
    id: string;
    name: string;
    role?: string;
    type?: string;
    unit?: string;
    write?: boolean;
    min?: number;
    max?: number;
    /** Names of the rooms (enum.rooms) the datapoint or its parents belong to. */
    rooms: string[];
    functions: string[];
    /** The device (else channel) the datapoint belongs to: its id and name. */
    deviceId?: string;
    device?: string;
}

/** An adapter instance (system.adapter.<name>.<n>). */
export interface InstanceInfo {
    /** e.g. "hue.0" */
    id: string;
    /** Title of the adapter. */
    name: string;
    enabled: boolean;
    /** daemon instances run all the time; schedule / once ones are not expected to be alive. */
    mode: string;
    /** Adapter category of ioBroker (common.type: lighting, multimedia, energy …). */
    type?: string;
}

export interface EnumInfo {
    id: string;
    name: string;
    members: string[];
}

/** Project and asset files (ioBroker file storage of the adapter instance). */
export interface FileStore {
    readText(path: string): Promise<string | null>;
    /** Like readText, but only a missing file gives null; any other error (timeout, no connection) throws. */
    readTextStrict?(path: string): Promise<string | null>;
    writeText(path: string, text: string): Promise<void>;
    readBinary(path: string): Promise<ArrayBuffer | null>;
    writeBinary(path: string, data: ArrayBuffer): Promise<void>;
    delete(path: string): Promise<void>;
    /** Files in a folder with size and last change (to tell whether a cached copy is still current). */
    list?(dir: string): Promise<FileEntry[] | null>;
}

export interface FileEntry {
    name: string;
    size?: number;
    /** Last change (ms). */
    modified?: number;
}

export interface Backend {
    kind: 'iobroker' | 'demo';
    /** Human readable description for the status display. */
    label: string;
    /** Subscribes to datapoints; the callback also receives the current values. Returns an unsubscribe function. */
    subscribe(ids: string[], cb: (id: string, state: StateInfo | null) => void): () => void;
    setState(id: string, val: StateValue): Promise<void>;
    /**
     * Past values from the history adapter, one per step (aggregate default "max" – for meter readings, which only grow;
     * "average", "min" for measurements), including the last value before `start`. Throws with a readable message when there is no history.
     */
    getHistory?(id: string, opts: HistoryOptions): Promise<{ ts: number; val: unknown }[]>;
    /** Reads all subscribed values again (after the page was in the background or the connection was lost). */
    refresh?(): void;
    listDatapoints(): Promise<DatapointInfo[]>;
    /** Current values of several datapoints at once (without subscribing). */
    getStates?(ids: string[]): Promise<Record<string, StateValue | null>>;
    /** The value list of a datapoint (common.states: value → name), or null when it has none. */
    stateValues?(id: string): Promise<Record<string, string> | null>;
    listRooms(): Promise<EnumInfo[]>;
    /** The adapter instances (for the system status). */
    listInstances?(): Promise<InstanceInfo[]>;
    /** Location configured in ioBroker (system settings), for the sun position. */
    getLocation(): Promise<{ latitude: number; longitude: number } | null>;
    /** Devices per room, detected with ioBroker's type-detector. */
    detectDevices(): Promise<DetectionResult>;
    files: FileStore | null;
    /** A current picture of a camera of the cameras adapter, as data URL. */
    cameraImage?(instance: string, name: string, width?: number): Promise<string>;
    /** Names of the cameras configured in a cameras adapter instance. */
    listCameras?(instance: string): Promise<string[]>;
    /** A message to an adapter instance and its answer (throws after a while without one). */
    sendTo?(instance: string, command: string, message: unknown): Promise<unknown>;
    /** The settings (native part) of an adapter instance, or null. */
    adapterConfig?(instance: string): Promise<Record<string, unknown> | null>;
    /** Told when the connection is lost and when it stands again. */
    onConnectionChange?(cb: (connected: boolean) => void): void;
}

/** Normalises a value to 0…1: booleans and on/off strings to 0/1, numbers relative to [min, max]. */
export function normalizeValue(val: StateValue | undefined, min = 0, max = 1): number {
    if (val === null || val === undefined) return 0;
    if (typeof val === 'boolean') return val ? 1 : 0;
    if (typeof val === 'string') {
        const s = val.trim().toLowerCase();
        if (['true', 'on', 'an', 'ein', 'open', 'offen'].includes(s)) return 1;
        if (['false', 'off', 'aus', 'closed', 'zu', ''].includes(s)) return 0;
        const n = parseFloat(s.replace(',', '.'));
        return Number.isFinite(n) ? clamp01((n - min) / (max - min || 1)) : 0;
    }
    return clamp01((val - min) / (max - min || 1));
}

export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export function isTruthy(val: StateValue | undefined): boolean {
    return normalizeValue(val) > 0;
}

export function formatValue(val: StateValue | undefined, decimals = 1, unit = ''): string {
    if (val === null || val === undefined) return '–';
    if (typeof val === 'boolean') return val ? 'an' : 'aus';
    if (typeof val === 'number') {
        const s = val.toLocaleString('de-DE', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
        return unit ? `${s} ${unit}` : s;
    }
    return unit ? `${val} ${unit}` : String(val);
}

/** ioBroker names may be plain strings or translation objects. */
export function objectName(name: unknown, fallback: string): string {
    if (typeof name === 'string') return name || fallback;
    if (name && typeof name === 'object') {
        const n = name as Record<string, string>;
        return n.de || n.en || Object.values(n)[0] || fallback;
    }
    return fallback;
}

export type HistoryAggregate = 'max' | 'min' | 'average';
export interface HistoryOptions {
    start: number;
    end: number;
    step: number;
    instance?: string;
    aggregate?: HistoryAggregate;
}
