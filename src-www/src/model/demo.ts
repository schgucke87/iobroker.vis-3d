import type { Behavior, Floor, MenuItem, Opening, Project, RoomMeta, Vec2 } from './types';
import { DEFAULT_ROOF } from '../geometry/roof';
import { newBehavior } from './behaviors';
import { DEMO_DOCK, DEMO_ROBOT, DEMO_ROBOT_IDS as RI, DEMO_ROBOT_POSITION, demoRobotMap } from '../iobroker/demoRobot';
import * as ops from './ops';
import { newFloor } from './store';
import { projectOnSegment } from '../geometry/vec';
import { builtinAssets } from '../assets/builtin';

const OUTER = { thickness: 0.36, height: 2.6 };
const INNER = { thickness: 0.115, height: 2.6 };

function wall(f: Floor, a: Vec2, b: Vec2, d = INNER) {
    ops.addWall(f, { kind: 'point', point: a }, { kind: 'point', point: b }, d);
}

function poly(f: Floor, pts: Vec2[], d = OUTER) {
    for (let i = 0; i < pts.length; i++) wall(f, pts[i], pts[(i + 1) % pts.length], d);
}

/** Whether to wire the demo house to the simulated demo.0.* datapoints. */
let bind = false;
const dp = (id: string) => (bind ? `demo.0.${id}` : undefined);

/** Places an opening on the wall that passes through point p. */
function opening(f: Floor, type: 'door' | 'window', p: Vec2, width?: number, contact?: string, blind?: string, extra: Partial<Opening> = {}) {
    for (const w of Object.values(f.walls)) {
        const a = f.nodes[w.a];
        const b = f.nodes[w.b];
        const pr = projectOnSegment(p, [a.x, a.y], [b.x, b.y]);
        if (pr.distance < 1e-3) {
            const l = Math.hypot(b.x - a.x, b.y - a.y);
            ops.addOpening(f, w.id, {
                ...ops.OPENING_PRESETS[type],
                ...(width ? { width } : {}),
                offset: pr.t * l,
                ...(contact && dp(contact) ? { stateId: dp(contact) } : {}),
                ...(blind && dp(blind) ? { blindId: dp(blind) } : {}),
                ...(bind ? extra : {}),
            });
            return;
        }
    }
}

function room(f: Floor, name: string, anchor: Vec2, enumId?: string, temperature?: string, extra: Partial<RoomMeta> = {}) {
    const id = ops.uid('r');
    f.rooms[id] = { id, name, anchor, enumId, ...(temperature && dp(temperature) ? { temperatureId: dp(temperature) } : {}), ...(bind ? extra : {}) };
}

/** A light bound to a datapoint that also toggles on tap. */
function lamp(state: string, extra: Partial<Extract<Behavior, { type: 'light' }>> = {}): Behavior[] {
    const id = dp(state);
    if (!id) return [];
    return [{ ...(newBehavior('light', id) as Extract<Behavior, { type: 'light' }>), ...extra }, newBehavior('action', id)];
}

/** Washing machine and dryer tiles (Hauswirtschaft). */
const WASHER_TILE: MenuItem = {
    id: 'hw1',
    kind: 'appliance',
    appliance: 'washer',
    label: 'Waschmaschine',
    stateId: 'demo.0.waschmaschine.status',
    remainingId: 'demo.0.waschmaschine.restzeit',
    remainingUnit: 's',
    progressId: 'demo.0.waschmaschine.fortschritt',
    programId: 'demo.0.waschmaschine.programm',
    x: 0,
    y: 0,
    w: 3,
    h: 2,
};
const DRYER_TILE: MenuItem = {
    id: 'hw2',
    kind: 'appliance',
    appliance: 'dryer',
    label: 'Trockner',
    stateId: 'demo.0.trockner.leistung',
    remainingId: 'demo.0.trockner.restzeit',
    remainingUnit: 'min',
    x: 0,
    y: 2,
    w: 3,
    h: 1,
};

/** An appliance that opens a menu with its tile. */
function applianceMenu(title: string, tile: MenuItem): Behavior[] {
    if (!bind) return [];
    return [{ id: ops.uid('b'), type: 'menu', stateId: '', title, cols: 3, items: [{ ...tile, x: 0, y: 0, h: 2 }] } as Behavior];
}

const N = Math.PI; // facing north (-y)
const E = Math.PI / 2; // facing east (+x)
const W = -Math.PI / 2; // facing west (-x)
const S = 0; // facing south (+y)

/** Places a built-in asset; ceiling objects hang from the ceiling. */
function put(f: Floor, asset: string, x: number, y: number, rotation = S, elevation?: number, behaviors: Behavior[] = []) {
    const meta = builtinAssets().find(a => a.id === `builtin:${asset}`)!;
    const id = ops.uid('o');
    const elev = elevation ?? (meta.mount === 'ceiling' ? f.height - meta.size[1] : 0);
    f.objects[id] = {
        id,
        assetId: meta.id,
        name: meta.name,
        x,
        y,
        elevation: elev,
        rotation,
        scale: [1, 1, 1],
        ...(behaviors.length ? { behaviors } : {}),
    };
}

/**
 * The demo house. With `bindings`, lights, the TV, some windows/doors and
 * the room temperatures are wired to the simulated demo datapoints.
 */
export function demoProject(opts: { bindings?: boolean } = {}): Project {
    bind = !!opts.bindings;
    const eg = newFloor('Erdgeschoss');
    eg.height = 2.6;
    poly(eg, [[0, 0], [11, 0], [11, 9], [0, 9]]);
    wall(eg, [6, 0], [6, 9]);
    wall(eg, [0, 5], [6, 5]);
    wall(eg, [6, 4], [11, 4]);
    wall(eg, [8.5, 4], [8.5, 9]);
    opening(eg, 'door', [3, 9], 1.01, 'tuer.haustuer', undefined, { lockId: 'demo.0.tuer.haustuer_schloss', openerId: 'demo.0.tuer.haustuer_oeffner' });
    opening(eg, 'window', [3, 0], 2.0, undefined, 'rollladen.wohnzimmer');
    opening(eg, 'window', [0, 2.5], 1.5, 'fenster.wohnzimmer_west');
    opening(eg, 'window', [8.5, 0], 1.76, 'fenster.kueche');
    opening(eg, 'window', [11, 2], 1.26);
    opening(eg, 'window', [11, 6.5], 0.76);
    opening(eg, 'window', [0, 7], 1.26);
    opening(eg, 'door', [6, 2.5]);
    opening(eg, 'door', [3, 5]);
    opening(eg, 'door', [7.2, 4]);
    opening(eg, 'door', [9.7, 4]);
    opening(eg, 'door', [6, 7]);
    room(eg, 'Wohnzimmer', [3, 2.5], 'enum.rooms.living_room', 'temperatur.wohnzimmer', {
        co2Id: 'demo.0.co2.wohnzimmer',
        particlesId: 'demo.0.feinstaub.wohnzimmer',
        menu: {
            title: 'Wohnzimmer',
            cols: 3,
            items: [
                { id: 'rm1', kind: 'button', label: 'Deckenlicht', icon: '💡', stateId: 'demo.0.licht.wohnzimmer.on', x: 0, y: 0, w: 1, h: 1 },
                { id: 'rm2', kind: 'button', label: 'Stehlampe', icon: '💡', stateId: 'demo.0.licht.stehlampe', x: 1, y: 0, w: 1, h: 1 },
                { id: 'rm3', kind: 'button', label: 'Fernseher', icon: '📺', stateId: 'demo.0.tv.power', x: 2, y: 0, w: 1, h: 1 },
                { id: 'rm4', kind: 'slider', label: 'Helligkeit', icon: '🔆', stateId: 'demo.0.licht.wohnzimmer.level', unit: '%', min: 0, max: 100, x: 0, y: 1, w: 2, h: 1 },
                { id: 'rm5', kind: 'value', label: 'CO₂', stateId: 'demo.0.co2.wohnzimmer', unit: 'ppm', decimals: 0, x: 2, y: 1, w: 1, h: 1 },
                {
                    id: 'rm6',
                    kind: 'thermostat',
                    label: 'Heizung',
                    stateId: 'demo.0.heizung.wohnzimmer.soll',
                    actualId: 'demo.0.temperatur.wohnzimmer',
                    heatingId: 'demo.0.heizung.wohnzimmer.ventil',
                    modeId: 'demo.0.heizung.wohnzimmer.modus',
                    modeAuto: 'auto',
                    modeOff: 'off',
                    min: 5,
                    max: 30,
                    step: 0.5,
                    unit: '°C',
                    decimals: 1,
                    x: 0,
                    y: 2,
                    w: 2,
                    h: 2,
                },
                { id: 'rm7', kind: 'thermostat', label: 'Heizung', icon: '🔥', stateId: 'demo.0.heizung.wohnzimmer.soll', actualId: 'demo.0.temperatur.wohnzimmer', x: 2, y: 2, w: 1, h: 1 },
            ],
        },
    });
    room(eg, 'Flur', [3, 7], 'enum.rooms.corridor', 'temperatur.flur', { motionId: 'demo.0.bewegung.flur' });
    room(eg, 'Küche', [8.5, 2], 'enum.rooms.kitchen', 'temperatur.kueche', { smokeId: 'demo.0.rauchmelder.kueche' });
    room(eg, 'Gäste-WC', [7.2, 6.5], 'enum.rooms.wc', 'temperatur.gaeste_wc');
    room(eg, 'Hauswirtschaft', [9.7, 6.5], undefined, 'temperatur.hauswirtschaft', {
        menu: { title: 'Hauswirtschaft', cols: 3, items: [WASHER_TILE, DRYER_TILE] },
    });
    put(eg, 'washingMachine', 9.25, 8.62, N, undefined, applianceMenu('Waschmaschine', WASHER_TILE));
    put(eg, 'washingMachine', 9.95, 8.62, N, undefined, applianceMenu('Trockner', DRYER_TILE));
    put(eg, 'sofa', 2.1, 3.7, E);
    put(eg, 'coffeeTable', 3.4, 3.7, E);
    put(eg, 'armchair', 3.4, 2.2, S);
    put(eg, 'floorLamp', 0.6, 4.5, S, undefined, lamp('licht.stehlampe', { color: '#ffc477' }));
    put(eg, 'plant', 5.4, 0.6);
    // sideboard: measurement labels and a menu for the living room
    const sideboardBehaviors: Behavior[] = bind
        ? [
              { id: 'b_lbl1', type: 'label', stateId: 'demo.0.temperatur.wohnzimmer', prefix: 'Raum', unit: '°C', decimals: 1, offset: 0.15, category: 'Klima' },
              { id: 'b_lbl2', type: 'label', stateId: 'demo.0.rollladen.wohnzimmer', prefix: 'Rollladen', unit: '%', decimals: 0, offset: 0.15, color: '#2e6b4f', category: 'Rollläden' },
              {
                  id: 'b_menu',
                  type: 'menu',
                  stateId: '',
                  title: 'Wohnzimmer',
                  cols: 3,
                  items: [
                      { id: 'mi1', kind: 'button', label: 'Stehlampe', icon: '💡', stateId: 'demo.0.licht.stehlampe', mode: 'toggle', x: 0, y: 0, w: 1, h: 1 },
                      { id: 'mi2', kind: 'button', label: 'Fernseher', icon: '📺', stateId: 'demo.0.tv.power', mode: 'toggle', x: 1, y: 0, w: 1, h: 1 },
                      { id: 'mi3', kind: 'value', label: 'Temperatur', icon: '🌡', stateId: 'demo.0.temperatur.wohnzimmer', unit: '°C', decimals: 1, x: 2, y: 0, w: 1, h: 1 },
                      { id: 'mi4', kind: 'slider', label: 'Deckenlicht', icon: '💡', stateId: 'demo.0.licht.wohnzimmer.level', unit: '%', decimals: 0, min: 0, max: 100, step: 5, x: 0, y: 1, w: 2, h: 1 },
                      { id: 'mi5', kind: 'push', label: 'Klingel', icon: '🔔', stateId: 'demo.0.taster.klingel', x: 2, y: 1, w: 1, h: 1 },
                      { id: 'mi6', kind: 'slider', label: 'Rollladen', icon: '🪟', stateId: 'demo.0.rollladen.wohnzimmer', unit: '%', decimals: 0, min: 0, max: 100, step: 10, x: 0, y: 2, w: 3, h: 1 },
                  ],
              },
          ]
        : [];
    put(eg, 'sideboard', 5.72, 3.7, W, undefined, sideboardBehaviors);
    const tv = dp('tv.power');
    put(eg, 'tv', 5.92, 3.7, W, 0.95, tv ? [
        { ...(newBehavior('color', tv) as Extract<Behavior, { type: 'color' }>), min: 0, max: 1, colorMin: '#1a1a1a', colorMax: '#3d7be0' },
        newBehavior('action', tv),
    ] : []);
    put(eg, 'ceilingLamp', 3, 2.5, S, undefined, lamp('licht.wohnzimmer.level'));
    put(eg, 'kitchen', 7.5, 0.49, S);
    put(eg, 'fridge', 9.25, 0.51, S);
    put(eg, 'diningTable', 8.5, 2.65);
    put(eg, 'chair', 8.1, 1.95, S);
    put(eg, 'chair', 8.9, 1.95, S);
    put(eg, 'chair', 8.1, 3.35, N);
    put(eg, 'chair', 8.9, 3.35, N);
    put(eg, 'ceilingLamp', 8.5, 2.65, S, undefined, lamp('licht.kueche'));
    // robot vacuum: drives where the simulated Dreame robot reports, calibrated by three room centres
    put(eg, 'robotDock', DEMO_DOCK[0], DEMO_DOCK[1] + 0.25, N);
    const centres: [string, Vec2][] = [
        ['Wohnzimmer', [3, 2.5]],
        ['Küche', [8.5, 2]],
        ['Flur', [3, 7]],
    ];
    put(eg, 'robotVacuum', DEMO_DOCK[0], DEMO_DOCK[1], N, undefined, bind ? [{
        id: 'b_robot',
        type: 'robot',
        stateId: DEMO_ROBOT_POSITION,
        unit: 'mm',
        trail: true,
        refs: centres.map(([name, plan]) => ({ robot: demoRobotMap(plan), plan, label: `Raum: ${name}` })),
        statusId: RI.status,
        batteryId: RI.battery,
        commands: { start: RI.start, pause: RI.pause, stop: RI.stop, dock: RI.dock, locate: RI.locate },
        gotoXId: RI.gotoX,
        gotoYId: RI.gotoY,
        gotoStartId: RI.gotoStart,
        roomStartId: RI.roomStart,
        modeId: RI.mode,
        suctionId: RI.suction,
        waterId: RI.water,
        zoneId: RI.zone,
        rooms: [
            ['room-1', 'Wohnzimmer', 'Wohnzimmer'],
            ['kitchen', 'Küche', 'Küche'],
            ['room-3', 'WC', 'Gäste-WC'],
            ['corridor', 'Flur', 'Flur'],
            ['utility-room', 'Hauswirtschaftsraum', 'Hauswirtschaft'],
        ].map(([sw, label, plan]) => ({ id: `${DEMO_ROBOT}.remote.custom-room-cleaning.map-3.${sw}`, label, plan })),
    }] : []);

    const og = newFloor('Obergeschoss');
    og.height = 2.5;
    const d = { ...OUTER, height: 2.5 };
    const di = { ...INNER, height: 2.5 };
    poly(og, [[0, 0], [11, 0], [11, 9], [0, 9]], d);
    wall(og, [5, 0], [5, 9], di);
    wall(og, [5, 4.5], [11, 4.5], di);
    wall(og, [0, 6], [5, 6], di);
    opening(og, 'window', [2.5, 0], 1.5, 'fenster.schlafzimmer', 'rollladen.schlafzimmer');
    opening(og, 'window', [8, 0], 1.5);
    opening(og, 'window', [11, 6.7], 1.26);
    opening(og, 'window', [2.5, 9], 1.0);
    opening(og, 'window', [0, 3], 1.26);
    opening(og, 'door', [5, 3]);
    opening(og, 'door', [8, 4.5]);
    opening(og, 'door', [2.5, 6], undefined, 'tuer.bad');
    room(og, 'Schlafzimmer', [2.5, 3], 'enum.rooms.sleeping_room', 'temperatur.schlafzimmer', { co2Id: 'demo.0.co2.schlafzimmer' });
    room(og, 'Kinderzimmer', [8, 2.2], 'enum.rooms.nursery', 'temperatur.kinderzimmer');
    room(og, 'Bad', [2.5, 7.5], 'enum.rooms.bathroom', 'temperatur.bad');
    room(og, 'Arbeitszimmer', [8, 6.7], 'enum.rooms.office', 'temperatur.arbeitszimmer');
    put(og, 'bed', 2.5, 1.24, S);
    put(og, 'wardrobe', 4.64, 4.6, W);
    put(og, 'plant', 0.5, 5.4);
    put(og, 'desk', 10.46, 8.0, W);
    put(og, 'chair', 9.85, 8.0, E);
    put(og, 'sideboard', 6.0, 8.6, N);
    put(og, 'bed', 9.5, 1.9, W);
    put(og, 'ceilingLamp', 2.5, 3, S, undefined, lamp('licht.schlafzimmer'));

    // gable roof with a PV array on the plan's lower slope
    og.roof = { ...DEFAULT_ROOF, pitch: 35 };
    og.roof.features = [{ id: 'rf_pv', type: 'pv', x: 5.5, y: 6.8, width: 8.16, length: 3.5, panelWp: 430 }];
    const energy = bind
        ? {
              points: [
                  { id: 'ep_pv1', kind: 'pv' as const, name: 'PV Süd', stateId: 'demo.0.energie.pv_sued' },
                  { id: 'ep_pv2', kind: 'pv' as const, name: 'PV Nord', stateId: 'demo.0.energie.pv_nord' },
                  { id: 'ep_grid', kind: 'grid' as const, stateId: 'demo.0.energie.netz' },
                  { id: 'ep_bat', kind: 'battery' as const, stateId: 'demo.0.energie.batterie_leistung', socId: 'demo.0.energie.batterie_soc' },
                  { id: 'ep_house', kind: 'house' as const, stateId: 'demo.0.energie.hausverbrauch' },
                  { id: 'ep_wb', kind: 'consumer' as const, name: 'Wallbox', icon: '🚗', stateId: 'demo.0.energie.wallbox' },
                  { id: 'ep_wp', kind: 'consumer' as const, name: 'Wärmepumpe', icon: '♨️', stateId: 'demo.0.energie.waermepumpe' },
              ],
              meters: [
                  { id: 'm_pv', name: 'PV-Erzeugung', stateId: 'demo.0.energie.zaehler_pv', kind: 'pv' as const, unit: 'kWh' as const, slot: 2 },
                  { id: 'm_in', name: 'Netzbezug', stateId: 'demo.0.energie.zaehler_bezug', kind: 'import' as const, unit: 'kWh' as const, slot: 3 },
                  { id: 'm_out', name: 'Einspeisung', stateId: 'demo.0.energie.zaehler_einspeisung', kind: 'export' as const, unit: 'kWh' as const, slot: 4 },
                  { id: 'm_wp', name: 'Wärmepumpe', stateId: 'demo.0.energie.zaehler_waermepumpe', kind: 'other' as const, unit: 'Wh' as const, slot: 5 },
              ],
          }
        : undefined;

    const favorites = bind
        ? {
              title: 'Favoriten',
              cols: 3,
              items: [
                  { id: 'fav1', kind: 'button' as const, label: 'Stehlampe', icon: '💡', stateId: 'demo.0.licht.stehlampe', mode: 'toggle' as const, x: 0, y: 0, w: 1, h: 1 },
                  { id: 'fav2', kind: 'button' as const, label: 'Küche', icon: '💡', stateId: 'demo.0.licht.kueche', mode: 'toggle' as const, x: 1, y: 0, w: 1, h: 1 },
                  { id: 'fav3', kind: 'value' as const, label: 'PV', icon: '☀', stateId: 'demo.0.energie.pv_leistung', unit: 'W', decimals: 0, x: 2, y: 0, w: 1, h: 1 },
                  { id: 'fav4', kind: 'slider' as const, label: 'Rollladen Wohnen', icon: '🪟', stateId: 'demo.0.rollladen.wohnzimmer', unit: '%', decimals: 0, min: 0, max: 100, step: 10, x: 0, y: 1, w: 3, h: 1 },
                  {
                      id: 'fav8',
                      kind: 'weather' as const,
                      label: 'Wetter',
                      weatherBase: 'demo.0.wetter.',
                      weatherBackground: true,
                      weatherIds: { temp: 'demo.0.wetterstation.temperatur', humidity: 'demo.0.wetterstation.luftfeuchte', wind: 'demo.0.wetterstation.wind' },
                      x: 0,
                      y: 2,
                      w: 3,
                      h: 3,
                  },
                  { id: 'fav5', kind: 'robot' as const, label: 'Saugroboter', icon: '🤖', x: 0, y: 5, w: 3, h: 2 },
                  { id: 'fav6', kind: 'player' as const, label: 'Wohnzimmer', icon: '🎵', playerId: 'squeezeboxrpc.0.Players.Wohnzimmer', playerPick: true, presets: 3, x: 0, y: 7, w: 3, h: 3 },
                  { id: 'fav7', kind: 'health' as const, label: 'Systemstatus', icon: '🩺', x: 0, y: 10, w: 3, h: 2 },
              ],
          }
        : undefined;

    return { version: 1, name: 'Beispielhaus', floors: [eg, og], assets: {}, ...(energy ? { style: { energy, favorites } } : {}) };
}
