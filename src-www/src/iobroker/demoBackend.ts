import { DEMO_METERS, demoMeterHistory } from './demoMeters';
import { DEMO_WEATHER_BASE, DEMO_WEATHER_SENSORS, demoWeatherHistory, demoWeatherScript, demoWeatherValue, isDemoWeather } from './demoWeather';
import type { Backend, DatapointInfo, EnumInfo, HistoryOptions, InstanceInfo, StateInfo, StateValue } from './backend';
import { DemoRobot, demoRobotStates } from './demoRobot';
import { DEMO_PLAYERS, DemoPlayer, demoLmsQuery, demoPlayerStates } from './demoPlayer';
import { DemoUnraid, demoUnraidStates } from './demoUnraid';
import { DEMO_NOTIFY_ID, DEMO_NOTIFY_ON, demoAction, demoNextNotification, demoNotifications, demoNotify } from './demoNotifications';
import { detectDevicesInObjects, type DetectionResult } from './devices';

/**
 * Simulated datapoints for trying the app without ioBroker. They match the
 * bindings of the demo house; temperatures drift slowly, and the TV and
 * lights react to setState like real devices (ack after a short delay).
 */
interface DemoPoint {
    id: string;
    name: string;
    role: string;
    type: 'boolean' | 'number' | 'string';
    unit?: string;
    write: boolean;
    room: string;
    fn: string;
    val: StateValue;
    min?: number;
    max?: number;
    /** Value list (common.states). */
    states?: Record<string, string>;
    /** Name of the channel the datapoint belongs to (its parent id); the channel is the room member then. */
    channel?: string;
    /** Device the datapoint belongs to (for the system status). */
    device?: { id: string; name: string };
    /** Minutes since the value last changed (default: now). */
    age?: number;
}

const P = (
    id: string,
    name: string,
    role: string,
    type: DemoPoint['type'],
    val: StateValue,
    room: string,
    fn: string,
    extra: Partial<DemoPoint> = {},
): DemoPoint => ({ id: `demo.0.${id}`, name, role, type, val, room, fn, write: role.startsWith('switch') || role.startsWith('level'), ...extra });

const STEHLAMPE = { id: 'demo.0.geraete.stehlampe', name: 'Stehlampe (Zwischenstecker)' };
const RAUCH_SZ = { id: 'demo.0.geraete.rauchmelder_schlafzimmer', name: 'Rauchmelder Schlafzimmer' };

/** Adapter instances of the demo; the shelly one has stopped (system status). */
const INSTANCES = [
    { id: 'hue.0', name: 'Philips Hue', type: 'lighting', alive: true, connected: true },
    { id: 'dreame.0', name: 'Dreame', type: 'household', alive: true, connected: true },
    { id: 'squeezeboxrpc.0', name: 'Logitech Media Server', type: 'multimedia', alive: true, connected: true },
    { id: 'daswetter.0', name: 'DasWetter.com', type: 'weather', alive: true },
    { id: 'unraid.0', name: 'Unraid', type: 'monitoring', alive: true, connected: true },
    { id: 'shelly.0', name: 'Shelly', type: 'hardware', alive: false, connected: false },
    { id: 'demo.0', name: 'Demo-Geräte', type: 'iot-systems', alive: true },
];

const POINTS: DemoPoint[] = [
    // one dimmable light = one channel with an on/off and a level datapoint, like real devices
    P('licht.wohnzimmer.on', 'Wohnzimmer Deckenlicht an', 'switch.light', 'boolean', true, 'Wohnzimmer', 'Licht', { channel: 'Wohnzimmer Deckenlicht' }),
    P('licht.wohnzimmer.level', 'Wohnzimmer Deckenlicht Helligkeit', 'level.dimmer', 'number', 80, 'Wohnzimmer', 'Licht', {
        unit: '%',
        min: 0,
        max: 100,
        channel: 'Wohnzimmer Deckenlicht',
    }),
    P('licht.stehlampe', 'Stehlampe', 'switch.light', 'boolean', false, 'Wohnzimmer', 'Licht', { device: STEHLAMPE }),
    // system status: the floor lamp's plug does not answer, a smoke detector's battery runs low
    P('licht.stehlampe_erreichbar', 'Stehlampe erreichbar', 'indicator.reachable', 'boolean', false, 'Wohnzimmer', '', { write: false, device: STEHLAMPE, age: 95 }),
    P('licht.kueche', 'Küche Deckenlicht', 'switch.light', 'boolean', true, 'Küche', 'Licht'),
    P('licht.schlafzimmer', 'Schlafzimmer Deckenlicht', 'switch.light', 'boolean', false, 'Schlafzimmer', 'Licht'),
    P('tv.power', 'Fernseher', 'switch.power', 'boolean', false, 'Wohnzimmer', 'Multimedia'),
    P('temperatur.wohnzimmer', 'Temperatur Wohnzimmer', 'value.temperature', 'number', 21.4, 'Wohnzimmer', 'Heizung', { unit: '°C', write: false }),
    P('temperatur.kueche', 'Temperatur Küche', 'value.temperature', 'number', 22.6, 'Küche', 'Heizung', { unit: '°C', write: false }),
    P('temperatur.flur', 'Temperatur Flur', 'value.temperature', 'number', 19.2, 'Flur', 'Heizung', { unit: '°C', write: false }),
    P('temperatur.gaeste_wc', 'Temperatur Gäste-WC', 'value.temperature', 'number', 20.1, 'Gäste-WC', 'Heizung', { unit: '°C', write: false }),
    P('waschmaschine.status', 'Waschmaschine Betriebszustand', 'text', 'string', 'BSH.Common.EnumType.OperationState.Run', 'Hauswirtschaft', '', { write: false }),
    P('waschmaschine.restzeit', 'Waschmaschine Restlaufzeit', 'value.interval', 'number', 5100, 'Hauswirtschaft', '', { unit: 's', write: false }),
    P('waschmaschine.fortschritt', 'Waschmaschine Programmfortschritt', 'value', 'number', 29, 'Hauswirtschaft', '', { unit: '%', write: false }),
    P('waschmaschine.programm', 'Waschmaschine Programm', 'text', 'string', 'Baumwolle 40°', 'Hauswirtschaft', '', { write: false }),
    P('trockner.leistung', 'Trockner Leistung', 'value.power', 'number', 780, 'Hauswirtschaft', 'Energie', { unit: 'W', write: false }),
    P('trockner.restzeit', 'Trockner Restlaufzeit', 'value', 'number', 52, 'Hauswirtschaft', '', { unit: 'min', write: false }),
    P('temperatur.hauswirtschaft', 'Temperatur Hauswirtschaft', 'value.temperature', 'number', 17.8, 'Hauswirtschaft', 'Heizung', { unit: '°C', write: false }),
    P('temperatur.schlafzimmer', 'Temperatur Schlafzimmer', 'value.temperature', 'number', 18.3, 'Schlafzimmer', 'Heizung', { unit: '°C', write: false }),
    P('temperatur.kinderzimmer', 'Temperatur Kinderzimmer', 'value.temperature', 'number', 21.0, 'Kinderzimmer', 'Heizung', { unit: '°C', write: false }),
    P('temperatur.bad', 'Temperatur Bad', 'value.temperature', 'number', 23.5, 'Bad', 'Heizung', { unit: '°C', write: false }),
    P('temperatur.arbeitszimmer', 'Temperatur Arbeitszimmer', 'value.temperature', 'number', 20.6, 'Arbeitszimmer', 'Heizung', { unit: '°C', write: false }),
    P('fenster.wohnzimmer_west', 'Fenster Wohnzimmer West', 'sensor.window', 'boolean', true, 'Wohnzimmer', 'Sicherheit', { write: true }),
    P('fenster.kueche', 'Fenster Küche', 'value.window', 'number', 1, 'Küche', 'Sicherheit', { write: true, min: 0, max: 2 }),
    P('fenster.schlafzimmer', 'Fenster Schlafzimmer', 'sensor.window', 'boolean', false, 'Schlafzimmer', 'Sicherheit', { write: true }),
    P('tuer.haustuer', 'Haustür', 'sensor.door', 'boolean', false, 'Flur', 'Sicherheit', { write: true }),
    P('tuer.bad', 'Badtür', 'sensor.door', 'boolean', true, 'Bad', 'Sicherheit', { write: true }),
    P('anwesenheit.auto', 'Auto zu Hause', 'indicator', 'boolean', true, 'Flur', 'Anwesenheit', { write: true }),
    // not wired in the demo house yet: these show up as suggestions
    P('licht.flur', 'Flur Deckenlicht', 'switch.light', 'boolean', false, 'Flur', 'Licht'),
    P('licht.kinderzimmer', 'Kinderzimmer Deckenlicht', 'switch.light', 'boolean', true, 'Kinderzimmer', 'Licht'),
    P('licht.esstisch', 'Esstischlampe', 'level.dimmer', 'number', 60, 'Küche', 'Licht', { unit: '%', min: 0, max: 100 }),
    P('rollladen.wohnzimmer', 'Rollladen Wohnzimmer', 'level.blind', 'number', 40, 'Wohnzimmer', 'Rollladen', { unit: '%', min: 0, max: 100 }),
    P('rollladen.schlafzimmer', 'Rollladen Schlafzimmer', 'level.blind', 'number', 0, 'Schlafzimmer', 'Rollladen', { unit: '%', min: 0, max: 100 }),
    P('jalousie.buero', 'Jalousie Büro', 'level.blind', 'number', 70, 'Wohnzimmer', 'Rollladen', { unit: '%', min: 0, max: 100 }),
    P('jalousie.buero_lamellen', 'Jalousie Büro Lamellen', 'level.tilt', 'number', 50, 'Wohnzimmer', 'Rollladen', { unit: '%', min: 0, max: 100 }),
    P('jalousie.buero_stop', 'Jalousie Büro Stopp', 'button.stop', 'boolean', false, 'Wohnzimmer', 'Rollladen', { write: true }),
    P('luftfeuchte.bad', 'Luftfeuchte Bad', 'value.humidity', 'number', 63, 'Bad', 'Heizung', { unit: '%', write: false }),
    P('fenster.kinderzimmer', 'Fenster Kinderzimmer', 'sensor.window', 'boolean', false, 'Kinderzimmer', 'Sicherheit', { write: true }),
    P('fenster.arbeitszimmer', 'Drehgriff Arbeitszimmer', 'value.window', 'number', 2, 'Arbeitszimmer', 'Sicherheit', { write: true, min: 0, max: 2 }),
    P('rauchmelder.kueche', 'Rauchmelder Küche', 'sensor.alarm.fire', 'boolean', false, 'Küche', 'Sicherheit', { write: true }),
    P('heizung.wohnzimmer.soll', 'Heizung Wohnzimmer Solltemperatur', 'level.temperature', 'number', 21, 'Wohnzimmer', 'Heizung', {
        unit: '°C',
        min: 5,
        max: 30,
        channel: 'Heizung Wohnzimmer',
    }),
    P('heizung.wohnzimmer.ventil', 'Heizung Wohnzimmer Ventil', 'value.valve', 'number', 35, 'Wohnzimmer', 'Heizung', {
        unit: '%',
        write: false,
        channel: 'Heizung Wohnzimmer',
    }),
    P('heizung.wohnzimmer.modus', 'Heizung Wohnzimmer Modus', 'level.mode.thermostat', 'string', 'heat', 'Wohnzimmer', 'Heizung', {
        write: true,
        channel: 'Heizung Wohnzimmer',
        states: { heat: 'Heizen', cool: 'Kühlen', auto: 'Automatik', off: 'Aus' },
    }),
    P('co2.wohnzimmer', 'CO₂ Wohnzimmer', 'value.co2', 'number', 780, 'Wohnzimmer', 'Klima', { unit: 'ppm', write: false }),
    P('feinstaub.wohnzimmer', 'Feinstaub PM2.5 Wohnzimmer', 'value.pm25', 'number', 9, 'Wohnzimmer', 'Klima', { unit: 'µg/m³', write: false }),
    P('co2.schlafzimmer', 'CO₂ Schlafzimmer', 'value.co2', 'number', 1240, 'Schlafzimmer', 'Klima', { unit: 'ppm', write: false }),
    // not wired in the demo house yet: shows up as a suggestion
    P('rauchmelder.schlafzimmer', 'Rauchmelder Schlafzimmer', 'sensor.alarm.fire', 'boolean', false, 'Schlafzimmer', 'Sicherheit', { write: true, device: RAUCH_SZ }),
    P('rauchmelder.schlafzimmer_batterie', 'Rauchmelder Schlafzimmer Batterie', 'value.battery', 'number', 8, 'Schlafzimmer', '', { unit: '%', write: false, device: RAUCH_SZ, age: 60 * 26 }),
    P('rauchmelder.kueche_batterie', 'Rauchmelder Küche Batterie', 'value.battery', 'number', 71, 'Küche', '', { unit: '%', write: false, age: 60 * 30 }),
    P('tuer.haustuer_schloss', 'Haustür Schloss', 'switch.lock', 'boolean', false, 'Flur', 'Sicherheit'),
    P('tuer.haustuer_oeffner', 'Haustür Türöffner', 'button', 'boolean', false, 'Flur', 'Sicherheit', { write: true }),
    P('taster.klingel', 'Klingeltaster', 'button', 'boolean', false, 'Flur', 'Sicherheit', { write: true }),
    P('bewegung.flur', 'Bewegungsmelder Flur', 'sensor.motion', 'boolean', false, 'Flur', 'Sicherheit'),
    // Hue lamps, structured like the ioBroker Hue adapter creates them
    ...hueLamp('hue.nachttisch', 'Hue Nachttischlampe', 'Schlafzimmer', { on: true, level: 70, hue: 280, sat: 85, ct: 2700 }),
    ...hueLamp('hue.arbeitszimmer', 'Hue Ambiance Arbeitszimmer', 'Arbeitszimmer', { on: true, level: 90, ct: 5000 }),
    // energy system: PV, battery and grid meter (the battery and grid follow from PV and consumption)
    P('energie.pv_leistung', 'PV-Leistung', 'value.power', 'number', 4200, '', 'Energie', { unit: 'W', write: false }),
    P('energie.hausverbrauch', 'Hausverbrauch', 'value.power.consumption', 'number', 850, '', 'Energie', { unit: 'W', write: false }),
    P('energie.batterie_soc', 'Speicher Ladestand', 'value.battery', 'number', 78, '', 'Energie', { unit: '%', write: false }),
    P('energie.batterie_leistung', 'Speicher Leistung', 'value.power', 'number', 1800, '', 'Energie', { unit: 'W', write: false }),
    P('energie.pv_sued', 'PV Süd Leistung', 'value.power', 'number', 2700, '', 'Energie', { unit: 'W', write: false }),
    P('energie.pv_nord', 'PV Nord Leistung', 'value.power', 'number', 1500, '', 'Energie', { unit: 'W', write: false }),
    P('energie.wallbox', 'Wallbox Leistung', 'value.power.consumption', 'number', 0, '', 'Energie', { unit: 'W', write: false }),
    P('energie.waermepumpe', 'Wärmepumpe Leistung', 'value.power.consumption', 'number', 650, '', 'Energie', { unit: 'W', write: false }),
    P('energie.netz', 'Netz Bezug/Einspeisung', 'value.power', 'number', -1550, '', 'Energie', { unit: 'W', write: false }),
    // meter readings with a few years of history (see demoMeters)
    P('energie.zaehler_pv', 'Zählerstand PV-Erzeugung', 'value.energy.produced', 'number', 0, '', 'Energie', { unit: 'kWh', write: false }),
    P('energie.zaehler_bezug', 'Zählerstand Netzbezug', 'value.energy.consumed', 'number', 0, '', 'Energie', { unit: 'kWh', write: false }),
    P('energie.zaehler_einspeisung', 'Zählerstand Einspeisung', 'value.energy.produced', 'number', 0, '', 'Energie', { unit: 'kWh', write: false }),
    P('energie.zaehler_waermepumpe', 'Zählerstand Wärmepumpe', 'value.energy.consumed', 'number', 0, '', 'Energie', { unit: 'Wh', write: false }),
    // the current hour of the daswetter adapter (weather simulation); writable here to try out weather
    ...weatherHour('daswetter.0.location_1.ForecastHourly.Current'),
    // a local weather station and the folder of its forecast script (see demoWeather)
    P('wetterstation.temperatur', 'Wetterstation Temperatur', 'value.temperature', 'number', 10, '', 'Wetter', { unit: '°C', write: false }),
    P('wetterstation.luftfeuchte', 'Wetterstation Luftfeuchte', 'value.humidity', 'number', 70, '', 'Wetter', { unit: '%', write: false }),
    P('wetterstation.wind', 'Wetterstation Windgeschwindigkeit', 'value.speed.wind', 'number', 8, '', 'Wetter', { unit: 'km/h', write: false }),
    ...Object.entries(demoWeatherScript()).map(([k, v]) =>
        P(`wetter.${k}`, k.replace(/_/g, ' '), typeof v === 'boolean' ? 'indicator.alarm' : typeof v === 'number' ? 'value' : 'text', typeof v as DemoPoint['type'], v, '', '', { write: false }),
    ),
    // a robot vacuum shaped like the Dreame adapter's (see demoRobot)
    ...demoRobotStates().map(r => P('', r.name, r.role, r.type, r.val, '', '', { id: r.id, write: !!r.write, ...(r.states ? { states: r.states } : {}) })),
    ...demoPlayerStates().map(r => P('', r.name, r.role, r.type, r.val, '', '', { id: r.id, write: !!r.write })),
    // an Unraid server shaped like the unraid adapter's (see demoUnraid)
    // notifications as the vis-3d helper script keeps them
    P('', 'vis-3d Benachrichtigungen', 'json', 'string', demoNotifications(), '', '', { id: DEMO_NOTIFY_ID, write: true }),
    P('', 'Benachrichtigungen an', 'switch.enable', 'boolean', true, '', '', { id: DEMO_NOTIFY_ON, write: true }),
    ...demoUnraidStates().map(r => P('', r.name, r.role, r.type, r.val, '', '', { id: r.id, write: !!r.write, ...(r.unit ? { unit: r.unit } : {}) })),
    ...INSTANCES.flatMap(i => [
        P('', `${i.name} läuft`, 'indicator.state', 'boolean', i.alive, '', '', { id: `system.adapter.${i.id}.alive`, write: false, age: i.alive ? 60 * 48 : 40 }),
        ...(i.connected === undefined
            ? []
            : [P('', `${i.name} verbunden`, 'indicator.connected', 'boolean', i.connected, '', '', { id: `${i.id}.info.connection`, write: false, age: i.connected ? 60 * 48 : 40 })]),
    ]),
];

function weatherHour(base: string): DemoPoint[] {
    const W = (s: string, name: string, role: string, type: DemoPoint['type'], val: StateValue, extra: Partial<DemoPoint> = {}) =>
        P('', name, role, type, val, '', '', { id: `${base}.${s}`, write: true, ...extra });
    return [
        W('symbol_description', 'Wetter', 'weather.state', 'string', 'Leichter Regen'),
        W('clouds', 'Bewölkung', 'value.clouds', 'number', 85, { unit: '%', min: 0, max: 100 }),
        W('rain', 'Niederschlag', 'value.precipitation', 'number', 0.6, { unit: 'mm', min: 0, max: 20 }),
        W('temperature', 'Temperatur', 'value.temperature', 'number', 8.5, { unit: '°C' }),
        W('wind_speed', 'Windgeschwindigkeit', 'value.speed.wind', 'number', 18, { unit: 'km/h', min: 0, max: 120 }),
        W('wind_direction', 'Windrichtung', 'weather.direction.wind', 'string', 'WSW'),
        W('night', 'Nacht', 'state', 'boolean', false),
    ];
}

/** Datapoints of a Hue lamp; with hue/sat it is a colour lamp, otherwise a white ambiance lamp. */
function hueLamp(base: string, name: string, room: string, v: { on: boolean; level: number; ct: number; hue?: number; sat?: number }): DemoPoint[] {
    const c = { channel: name };
    const points = [
        P(`${base}.on`, `${name} an`, 'switch.light', 'boolean', v.on, room, 'Licht', c),
        P(`${base}.level`, `${name} Helligkeit`, 'level.dimmer', 'number', v.level, room, 'Licht', { ...c, unit: '%', min: 0, max: 100 }),
        P(`${base}.ct`, `${name} Farbtemperatur`, 'level.color.temperature', 'number', v.ct, room, 'Licht', { ...c, unit: 'K', min: 2200, max: 6500 }),
    ];
    if (v.hue !== undefined) {
        points.push(
            P(`${base}.hue`, `${name} Farbton`, 'level.color.hue', 'number', v.hue, room, 'Licht', { ...c, unit: '°', min: 0, max: 360 }),
            P(`${base}.sat`, `${name} Sättigung`, 'level.color.saturation', 'number', v.sat ?? 100, room, 'Licht', { ...c, unit: '%', min: 0, max: 100 }),
        );
    }
    return points;
}

export class DemoBackend implements Backend {
    kind = 'demo' as const;
    label = 'Demo-Daten (kein ioBroker verbunden)';
    files = null;
    private states = new Map<string, StateInfo>();
    private robot: DemoRobot;
    private players: DemoPlayer[];
    private unraid: DemoUnraid;
    /** Notifications sent once (dedupe keys), as the adapter remembers them. */
    private notifySent = new Set<string>();
    private subs = new Set<{ ids: Set<string>; cb: (id: string, s: StateInfo | null) => void }>();

    constructor() {
        const now = Date.now();
        // problems in the demo started at a fixed moment (kept in the browser), so "since" stays the same after a reload
        let start = now;
        try {
            start = Number(localStorage.getItem('vis3d.demoStart')) || now;
            if (now - start > 12 * 3600000) start = now;
            localStorage.setItem('vis3d.demoStart', String(start));
        } catch {
            /* not stored: starts now */
        }
        for (const p of POINTS) {
            const ts = p.age ? start - p.age * 60000 : now;
            this.states.set(p.id, { val: p.val, ack: true, ts, lc: ts });
        }
        this.meters();
        this.weather();
        setInterval(() => this.drift(), 4000);
        setTimeout(() => this.set(DEMO_NOTIFY_ID, demoNextNotification(this.states.get(DEMO_NOTIFY_ID)?.val)), 25000);
        this.robot = new DemoRobot(id => this.states.get(id)?.val, (id, val) => this.set(id, val));
        this.unraid = new DemoUnraid(id => this.states.get(id)?.val, (id, val) => this.set(id, val));
        this.players = DEMO_PLAYERS.map(d => new DemoPlayer(d, id => this.states.get(id)?.val, (id, val) => this.set(id, val)));
    }

    /** Stores a value; lc (last change) stays when the value is the same. */
    private put(id: string, val: StateValue, ack: boolean) {
        const old = this.states.get(id);
        const ts = Date.now();
        this.states.set(id, { val, ack, ts, lc: old && old.val === val ? (old.lc ?? old.ts) : ts });
    }

    private emit(id: string) {
        const s = this.states.get(id) ?? null;
        for (const sub of this.subs) if (sub.ids.has(id)) sub.cb(id, s);
    }

    private set(id: string, val: StateValue) {
        this.put(id, val, true);
        this.emit(id);
    }

    /** PV and consumption wander; the battery takes the surplus (up to 3 kW), the grid the rest. */
    private energy() {
        const get = (k: string) => this.states.get(`demo.0.energie.${k}`)?.val as number;
        const pv = Math.round(Math.max(0, Math.min(9000, get('pv_leistung') + (Math.random() - 0.5) * 500 + (4200 - get('pv_leistung')) * 0.1)));
        // the heat pump wanders, the wallbox charges now and then; both are part of the house
        const wp = Math.round(Math.max(0, Math.min(1500, get('waermepumpe') + (Math.random() - 0.5) * 120 + (650 - get('waermepumpe')) * 0.1)));
        const wallbox = Math.random() < 0.04 ? (get('wallbox') > 0 ? 0 : 3700) : get('wallbox');
        const rest = Math.round(Math.max(250, get('hausverbrauch') - get('waermepumpe') - get('wallbox') + (Math.random() - 0.5) * 300));
        const house = Math.min(rest, 1200) + wp + wallbox;
        let soc = get('batterie_soc');
        let battery = Math.max(-3000, Math.min(3000, pv - house));
        if ((soc >= 100 && battery > 0) || (soc <= 5 && battery < 0)) battery = 0;
        soc = Math.round(Math.min(100, Math.max(5, soc + battery / 4000)) * 10) / 10;
        this.set('demo.0.energie.pv_leistung', pv);
        this.set('demo.0.energie.pv_sued', Math.round(pv * 0.64));
        this.set('demo.0.energie.pv_nord', pv - Math.round(pv * 0.64));
        this.set('demo.0.energie.waermepumpe', wp);
        this.set('demo.0.energie.wallbox', wallbox);
        this.set('demo.0.energie.hausverbrauch', house);
        this.set('demo.0.energie.batterie_leistung', battery);
        this.set('demo.0.energie.batterie_soc', soc);
        this.set('demo.0.energie.netz', house + battery - pv);
        this.meters();
        this.weather();
    }

    private weather() {
        const now = Date.now();
        for (const [k, id] of Object.entries(DEMO_WEATHER_SENSORS)) this.set(id, demoWeatherValue(k as keyof typeof DEMO_WEATHER_SENSORS, now));
        for (const [k, v] of Object.entries(demoWeatherScript(now))) if (this.states.get(DEMO_WEATHER_BASE + k)?.val !== v) this.set(DEMO_WEATHER_BASE + k, v);
    }

    private meters() {
        const now = Date.now();
        for (const id of Object.values(DEMO_METERS)) {
            const h = demoMeterHistory(id, now, now + 1, 1);
            if (h.length) this.set(id, h[h.length - 1].val);
        }
    }

    async getHistory(id: string, opts: HistoryOptions) {
        if (isDemoWeather(id)) return demoWeatherHistory(id, opts.start, opts.end, opts.step, opts.aggregate);
        return demoMeterHistory(id, opts.start, opts.end, opts.step);
    }

    private readonly born = Date.now();

    /** The washing machine (Home Connect style) and the dryer (measuring plug) run down in real time. */
    private appliances() {
        const sec = (Date.now() - this.born) / 1000;
        const wash = Math.max(0, Math.round(5100 - sec));
        this.set('demo.0.waschmaschine.restzeit', wash);
        this.set('demo.0.waschmaschine.fortschritt', Math.round((1 - wash / 7200) * 100));
        this.set('demo.0.waschmaschine.status', `BSH.Common.EnumType.OperationState.${wash > 0 ? 'Run' : 'Finished'}`);
        const dry = Math.max(0, Math.ceil(52 - sec / 60));
        this.set('demo.0.trockner.restzeit', dry);
        this.set('demo.0.trockner.leistung', dry > 0 ? Math.round(720 + Math.random() * 140) : 0.4);
    }

    private drift() {
        this.energy();
        this.appliances();
        // someone walks through the hall now and then
        if (Math.random() < 0.25) {
            const id = 'demo.0.bewegung.flur';
            const moving = !this.states.get(id)?.val;
            this.put(id, moving, true);
            this.emit(id);
        }
        for (const p of POINTS) {
            if (p.role === 'value.co2' || p.role === 'value.pm25') {
                const cur = this.states.get(p.id)!.val as number;
                const span = p.role === 'value.co2' ? 25 : 1;
                const next = Math.max(0, Math.round(cur + (Math.random() - 0.5) * span + ((p.val as number) - cur) * 0.05));
                if (next !== cur) {
                    this.put(p.id, next, true);
                    this.emit(p.id);
                }
                continue;
            }
            if (p.role !== 'value.temperature') continue;
            const cur = this.states.get(p.id)!.val as number;
            const next = Math.round((cur + (Math.random() - 0.5) * 0.2 + ((p.val as number) - cur) * 0.05) * 10) / 10;
            if (next !== cur) {
                this.put(p.id, next, true);
                this.emit(p.id);
            }
        }
    }

    subscribe(ids: string[], cb: (id: string, s: StateInfo | null) => void) {
        const sub = { ids: new Set(ids), cb };
        this.subs.add(sub);
        for (const id of ids) cb(id, this.states.get(id) ?? null);
        return () => void this.subs.delete(sub);
    }

    async getStates(ids: string[]) {
        return Object.fromEntries(ids.map(id => [id, this.states.get(id)?.val ?? null]));
    }

    async stateValues(id: string) {
        return POINTS.find(p => p.id === id)?.states ?? null;
    }

    /** squeezeboxrpc: the server's CLI queries, answered by the demo library. */
    async sendTo(instance: string, command: string, message: unknown): Promise<unknown> {
        await new Promise(r => setTimeout(r, 150));
        if (instance === 'vis-3d.0' && command === 'notify') {
            const r = demoNotify(this.states.get(DEMO_NOTIFY_ID)?.val, message, this.states.get(DEMO_NOTIFY_ON)?.val !== false, this.notifySent);
            if (r.list) this.set(DEMO_NOTIFY_ID, r.list);
            return r.result;
        }
        if (instance === 'vis-3d.0' && command === 'action') {
            const r = demoAction(this.states.get(DEMO_NOTIFY_ID)?.val, message);
            if (r.list) this.set(DEMO_NOTIFY_ID, r.list);
            if (r.set) this.set(r.set[0], r.set[1] as StateValue);
            return r.result;
        }
        if (instance === 'squeezeboxrpc.0' && command === 'cmdGeneral') {
            const cmd = (message as { cmdArray?: unknown })?.cmdArray;
            if (!Array.isArray(cmd)) return 'error: cmdArray is not an array';
            return { result: demoLmsQuery(cmd as (string | number)[]) };
        }
        throw new Error(`${instance} antwortet nicht`);
    }

    async adapterConfig(): Promise<Record<string, unknown> | null> {
        return null;
    }

    async listCameras() {
        return ['einfahrt', 'garten'];
    }

    /** A drawn test picture with the time, so the camera tile can be tried without a camera. */
    async cameraImage(_instance: string, name: string, width = 480): Promise<string> {
        const w = Math.max(160, Math.min(1280, Math.round(width)));
        const h = Math.round((w * 9) / 16);
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const g = c.getContext('2d')!;
        const sky = g.createLinearGradient(0, 0, 0, h);
        sky.addColorStop(0, '#8fb8de');
        sky.addColorStop(1, '#dfe9f2');
        g.fillStyle = sky;
        g.fillRect(0, 0, w, h);
        g.fillStyle = name === 'garten' ? '#6f9e4f' : '#a39e94';
        g.fillRect(0, h * 0.62, w, h * 0.38);
        g.fillStyle = '#d9d2c7';
        g.fillRect(w * 0.55, h * 0.3, w * 0.3, h * 0.34);
        g.fillStyle = '#8a3b2a';
        g.beginPath();
        g.moveTo(w * 0.52, h * 0.31);
        g.lineTo(w * 0.7, h * 0.12);
        g.lineTo(w * 0.88, h * 0.31);
        g.fill();
        const t = new Date();
        g.fillStyle = 'rgba(0,0,0,0.55)';
        g.fillRect(0, 0, w, h * 0.11);
        g.fillStyle = '#fff';
        g.font = `${Math.round(h * 0.07)}px monospace`;
        g.fillText(`${name.toUpperCase()}  ${t.toLocaleDateString('de-DE')} ${t.toLocaleTimeString('de-DE')}`, w * 0.02, h * 0.08);
        return c.toDataURL('image/jpeg', 0.8);
    }

    async setState(id: string, val: StateValue) {
        this.put(id, val, false);
        this.emit(id);
        this.robot.command(id, val);
        for (const pl of this.players) pl.command(id, val);
        this.unraid.command(id, val);
        // the "device" confirms shortly after
        setTimeout(() => {
            this.put(id, val, true);
            this.emit(id);
        }, 300);
    }

    async listDatapoints(): Promise<DatapointInfo[]> {
        return POINTS.map(p => ({
            id: p.id,
            name: p.name,
            role: p.role,
            type: p.type,
            unit: p.unit,
            write: p.write,
            min: p.min,
            max: p.max,
            rooms: p.room ? [p.room] : [],
            functions: p.fn ? [p.fn] : [],
            ...(p.device ? { deviceId: p.device.id, device: p.device.name } : {}),
        }));
    }

    async listInstances(): Promise<InstanceInfo[]> {
        return INSTANCES.map(i => ({ id: i.id, name: i.name, enabled: true, mode: 'daemon', type: i.type }));
    }

    async getLocation() {
        return null;
    }

    /** The demo datapoints as ioBroker objects, run through the real type-detector. */
    async detectDevices(): Promise<DetectionResult> {
        const objects: Record<string, ioBroker.Object> = {};
        const enums = new Map<string, { name: string; members: string[] }>();
        const addTo = (id: string, name: string, member: string) => {
            const e = enums.get(id) ?? { name, members: [] };
            e.members.push(member);
            enums.set(id, e);
        };
        for (const p of POINTS) {
            if (!p.room) continue; // weather data: no device
            objects[p.id] = {
                _id: p.id,
                type: 'state',
                common: { name: p.name, role: p.role, type: p.type, unit: p.unit, min: p.min, max: p.max, read: true, write: p.write },
                native: {},
            } as ioBroker.StateObject;
            let member = p.id;
            if (p.channel) {
                member = p.id.split('.').slice(0, -1).join('.');
                if (objects[member]) continue; // channel already in the enums
                objects[member] = { _id: member, type: 'channel', common: { name: p.channel }, native: {} } as ioBroker.ChannelObject;
            }
            addTo(`enum.rooms.${slug(p.room)}`, p.room, member);
            addTo(`enum.functions.${slug(p.fn)}`, p.fn, member);
        }
        for (const [id, e] of enums) {
            objects[id] = { _id: id, type: 'enum', common: { name: e.name, members: e.members }, native: {} } as ioBroker.EnumObject;
        }
        return detectDevicesInObjects(objects);
    }

    async listRooms(): Promise<EnumInfo[]> {
        const rooms = new Map<string, string[]>();
        for (const p of POINTS) if (p.room) rooms.set(p.room, [...(rooms.get(p.room) ?? []), p.id]);
        return [...rooms].map(([name, members]) => ({ id: `enum.rooms.${slug(name)}`, name, members }));
    }
}

const slug = (s: string) =>
    s
        .toLowerCase()
        .replace(/ä/g, 'ae')
        .replace(/ö/g, 'oe')
        .replace(/ü/g, 'ue')
        .replace(/ß/g, 'ss')
        .replace(/[^a-z0-9]+/g, '_');
