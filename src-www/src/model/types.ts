import type { NotificationSettings } from './notifications';
import type { WeatherMode } from './weather';
/**
 * Project data model.
 *
 * Coordinates: the floor plan uses metres in (x, y) with y pointing "down"
 * on screen (SVG convention). In 3D, plan x maps to world X, plan y maps to
 * world Z, and world Y is up.
 *
 * Walls are stored parametrically as a graph (nodes + edges). All geometry
 * (mitred wall footprints, room polygons, meshes) is derived from it.
 */

import type { CadDoc } from '../cad/types';

export type Vec2 = [number, number];

export interface WallNode {
    id: string;
    x: number;
    y: number;
}

export type OpeningType = 'door' | 'window';

export interface Opening {
    id: string;
    type: OpeningType;
    /** Distance of the opening's centre from the wall's start node `a`, in metres. */
    offset: number;
    width: number;
    height: number;
    /** Height of the bottom edge above the floor (0 for doors). */
    sill: number;
    /** 2 = double window (two sashes) or double door (two leaves). */
    leaves?: 1 | 2;
    /** The hinge is at the side of the wall's end node `b` (default: start node `a`). */
    hingeEnd?: boolean;
    /** Opens towards the wall's right side (seen from a to b); default: left side. */
    swingRight?: boolean;
    /** Contact datapoint: truthy = open (numeric 1 = tilted, 2 = open for rotary handles). */
    stateId?: string;
    /** Contact reports `true` when closed. */
    invert?: boolean;
    /** Roller shutter position datapoint (ioBroker convention: 0 = closed, 100 = open). */
    blindId?: string;
    /** Shutter reports 100 = closed. */
    blindInvert?: boolean;
    /** Value for "fully open" (default 100). */
    blindMax?: number;
    /** Optional stop datapoint of the shutter (written true). */
    blindStopId?: string;
    /** Tapping the window in the view: open the shutter menu (default) or toggle open/closed directly. */
    blindTap?: 'menu' | 'toggle';
    /** Door lock datapoint (ioBroker switch.lock: true = unlocked). */
    lockId?: string;
    /** The lock datapoint is true when locked. */
    lockInvert?: boolean;
    /** Door opener / buzzer: written true while pressed, false when released. */
    openerId?: string;
    /** Door: own elements, shown in the door menu below lock and opener. */
    menu?: MenuDef;
}

export interface Wall {
    id: string;
    a: string;
    b: string;
    thickness: number;
    height: number;
    openings: Opening[];
    /**
     * An invisible boundary (garden areas): bounds rooms/areas like a wall, but
     * has no body in 3D.
     */
    boundary?: boolean;
    /** Colour of the side facing the left normal of a→b (default: interior/exterior colour of the project). */
    colorLeft?: string;
    colorRight?: string;
}

export interface RoomMeta {
    id: string;
    name: string;
    /**
     * A point inside the room. Detected room polygons are matched to their
     * metadata by containing this point, so names survive edits of the walls.
     * It is also where the room label is drawn.
     */
    anchor: Vec2;
    /** ioBroker room enum, e.g. "enum.rooms.living_room". */
    enumId?: string;
    floorColor?: string;
    floorMaterial?: FloorMaterial | GroundMaterial;
    /** Temperature datapoint: shown on the room label and in the heat map. */
    temperatureId?: string;
    humidityId?: string;
    /** Comfort ranges for the traffic lights on the room label (default: by the room's name). */
    comfort?: { temp?: [number, number]; humidity?: [number, number] };
    /** Motion detector: the room lights up while it reports motion. */
    motionId?: string;
    /** Smoke detector: the room flashes red while it raises the alarm. */
    smokeId?: string;
    /** Air quality: fine particles (PM2.5, µg/m³) and CO₂ (ppm), shown with a traffic light on the room label. */
    particlesId?: string;
    co2Id?: string;
    /** Menu that opens when the room label is tapped in the view. */
    menu?: MenuDef;
    /** A roof on just this room (e.g. a garden shed or garage), on storeys without a roof of their own. */
    roof?: Roof;
}

export interface BackgroundImage {
    src: string;
    /** Plan position of the image's top-left corner, in metres. */
    x: number;
    y: number;
    /** Metres per image pixel. */
    scale: number;
    pxWidth: number;
    pxHeight: number;
    opacity: number;
    visible: boolean;
    /** The scale was set with "Maßstab kalibrieren" (wall detection needs it). */
    calibrated?: boolean;
}

/** Where an object is mounted; decides how it snaps when placed. */
export type Mount = 'floor' | 'wall' | 'ceiling';

export type AssetCategory = 'furniture' | 'lighting' | 'appliance' | 'plant' | 'garden' | 'decor' | 'other';

/**
 * A reusable 3D model. Built-in assets (id "builtin:…") are generated in
 * code; imported ones are stored as normalised GLB (metres, Y up, pivot at
 * the bottom centre of the bounding box, front facing +Z).
 */
export interface AssetMeta {
    id: string;
    name: string;
    category: AssetCategory;
    mount: Mount;
    /** Bounding box size [width (x), height (y), depth (z)] in metres. */
    size: [number, number, number];
    thumbnail?: string;
    /** Size of the stored GLB in bytes. */
    bytes?: number;
    /** Built with the furniture editor: its document, so it can be edited again. */
    cad?: CadDoc;
}

/**
 * Behaviours connect an object to ioBroker datapoints. A value is
 * normalised to 0…1 (booleans → 0/1, numbers → (v − min) / (max − min)).
 */
export type Behavior =
    | {
          id: string;
          type: 'light';
          stateId: string;
          color: string;
          /** Light intensity (candela) at full brightness. */
          intensity: number;
          range: number;
          /** Value meaning "fully on" for dimmers (100 for 0…100 %). Booleans are on/off. */
          max: number;
          /** Optional on/off datapoint: when it is off, the light is off whatever the level says. */
          onId?: string;
          /** Light colour from datapoints (e.g. Hue): how to read `colorIds`. */
          colorMode?: LightColorMode;
          /**
           * rgb/cie: [colour]; hue: [hue, saturation?, colour temperature?];
           * ct: [colour temperature]; rgbParts: [red, green, blue]
           */
          colorIds?: string[];
          /** Maximum values of the colour datapoints (e.g. 360 for hue, 254 for saturation). */
          colorMax?: number[];
      }
    | { id: string; type: 'color'; stateId: string; min: number; max: number; colorMin: string; colorMax: string }
    | { id: string; type: 'visibility'; stateId: string; invert: boolean }
    | {
          id: string;
          type: 'transform';
          stateId: string;
          mode: 'rotate' | 'move';
          axis: 'x' | 'y' | 'z';
          min: number;
          max: number;
          /** Degrees for rotate, metres for move. */
          from: number;
          to: number;
      }
    | {
          id: string;
          type: 'label';
          stateId: string;
          /** Free unit text after the value (°C, kWh, l/min, …). */
          unit: string;
          decimals: number;
          /** Name in front of the value. */
          prefix: string;
          /** Texts for true/false values (default an/aus). */
          textTrue?: string;
          textFalse?: string;
          /** Height of the label above the object's top, metres (default 0.15). */
          offset?: number;
          /** Background colour of the label. */
          color?: string;
          /** Category, for hiding groups of labels in the view (Heizung, Strom, …). */
          category?: string;
      }
    | { id: string; type: 'action'; stateId: string; mode: 'toggle' | 'set' | 'increment'; value: string }
    | {
          id: string;
          /** Robot vacuum (or other robot): the object drives to the position the datapoint reports. */
          type: 'robot';
          /** Position: "[x, y]", {x, y} – or only x when `yId` is set. */
          stateId: string;
          yId?: string;
          /** Unit of the robot's coordinates (default mm). */
          unit?: 'mm' | 'cm' | 'm';
          /** Pairs robot point ↔ plan point that tie the robot's map to the floor plan. */
          refs?: { robot: Vec2; plan: Vec2; label: string }[];
          /** Robot map mirrored against the plan (unset: decided by the fit). */
          mirror?: boolean;
          /** Fine adjustment after the fit: shift (m) and turn (°). */
          adjust?: { dx: number; dy: number; rot: number };
          /** Draw the way it drove on the floor. */
          trail?: boolean;
          /** Status (number or text; numbers are named by common.states or the Dreame list) and battery (%), shown above the robot. */
          statusId?: string;
          batteryId?: string;
          /** Error code or text (0 / "no error" = fine; Dreame: status.error, found from the status datapoint when unset). */
          errorId?: string;
          /** Task status: a task left unfinished shows as "Reinigung unterbrochen" (Dreame: status.task-status). */
          taskId?: string;
          /** Buttons the menu offers (written with true). */
          commands?: { start?: string; pause?: string; stop?: string; dock?: string; locate?: string };
          /** Drive to a point: x and y in robot map coordinates, then start. */
          gotoXId?: string;
          gotoYId?: string;
          gotoStartId?: string;
          /** Room cleaning: one switch per room (set true for the chosen ones), then start. */
          roomStartId?: string;
          rooms?: { id: string; label: string; plan?: string }[];
          /** Cleaning settings, chosen in the view and written again right before a start: mode (vacuum / mop …), suction and water level. */
          modeId?: string;
          suctionId?: string;
          waterId?: string;
          /** Zone cleaning: the Dreame command datapoint (remote.start-custom-clean), written with the zones in robot map coordinates. */
          zoneId?: string;
      }
    | {
          id: string;
          type: 'menu';
          /** Unused (menus bind their datapoints per item). */
          stateId: string;
          title: string;
          /** Symbol of the badge / label in the view (default ☰). */
          icon?: string;
          /** Grid columns of the menu. */
          cols: number;
          items: MenuItem[];
      };

/** A menu: title, grid columns and the items on the grid (object menus and the favourites). */
export interface MenuDef {
    title: string;
    /** Symbol on the label / badge that opens the menu in the view (default ☰). */
    icon?: string;
    cols: number;
    items: MenuItem[];
    /** Start page: fewer columns (re-packed in reading order) on screens too narrow for `cols`. */
    autoCols?: boolean;
}

export type MenuItemKind = 'button' | 'push' | 'value' | 'slider' | 'text' | 'camera' | 'thermostat' | 'robot' | 'player' | 'health' | 'appliance' | 'weather' | 'floors' | 'energy' | 'pv' | 'unraid' | 'door' | 'blind' | 'group' | 'folder' | 'heading';

/** Where a camera tile gets its picture: the cameras adapter, an MJPEG stream or a picture URL reloaded regularly. */
export type CameraSource = 'cameras' | 'mjpeg' | 'snapshot';

/** An element of an object menu, placed on its grid (cells from 0). */
export type VisibleWhen = 'on' | 'off' | 'eq' | 'ne';

export interface MenuItem {
    id: string;
    kind: MenuItemKind;
    label: string;
    stateId?: string;
    /** Visibility: shown only while this datapoint meets `visibleWhen` (default 'on' = truthy). */
    visibleId?: string;
    visibleWhen?: VisibleWhen;
    /** 'eq' / 'ne': the value compared with (as text, case-insensitive). */
    visibleValue?: string;
    x: number;
    y: number;
    w: number;
    h: number;
    /** Icon or emoji shown with the label. */
    icon?: string;
    /** Accent colour (active button, slider). */
    color?: string;
    /** pv: peak power of the system, kWp (default: the PV arrays drawn on the roofs). */
    pvPeak?: number;
    /** button: toggle or write `value`. */
    mode?: 'toggle' | 'set';
    /** button "set": the value; push: value while pressed (default true). */
    value?: string;
    /** push: value when released (default false). */
    release?: string;
    /** value / slider: unit, decimals. */
    unit?: string;
    decimals?: number;
    textTrue?: string;
    textFalse?: string;
    /** slider range. */
    min?: number;
    max?: number;
    step?: number;
    /** thermostat: `stateId` is the set temperature; the measured temperature and whether it is heating (valve, boolean). */
    actualId?: string;
    heatingId?: string;
    /** thermostat: operating mode datapoint and the values it uses for each mode (auto/off only when set). */
    modeId?: string;
    modeHeat?: string;
    modeCool?: string;
    modeAuto?: string;
    modeOff?: string;
    /** appliance: kind of device; `stateId` is its status (text, on/off or power), plus remaining time, progress and program. */
    appliance?: 'washer' | 'dryer' | 'dishwasher' | 'other';
    remainingId?: string;
    remainingUnit?: 'auto' | 's' | 'min' | 'h' | 'end';
    progressId?: string;
    programId?: string;
    /** appliance: a numeric status (power in W) above this counts as running (default 5). */
    runThreshold?: number;
    /** floors: the storeys offered (unset: all) and whether a button shows the whole building in 3D (default on). */
    floorIds?: string[];
    showBuilding?: boolean;
    /** floors: two columns of buttons from 2 cells width on (default: two only from 3 cells and more than 3 buttons). */
    floorTwoCols?: boolean;
    /** floors: own symbols per floor id ("building" for the "Gebäude" button); unset: the default by the floor's kind. */
    floorIcons?: Record<string, string>;
    /** floors: buttons without symbols. */
    floorNoIcons?: boolean;
    /** weather: the folder of the forecast script (default 0_userdata.0.wetter.), own sensor datapoints ("-" = none) and the history instance. */
    weatherBase?: string;
    weatherIds?: Partial<Record<'temp' | 'dewpoint' | 'humidity' | 'pressure' | 'wind' | 'rain' | 'pm25' | 'illumination', string>>;
    historyInstance?: string;
    /** weather: the tile's background follows the current weather. */
    weatherBackground?: boolean;
    /** robot: the object with the robot vacuum behaviour it controls. */
    robotId?: string;
    /** player: the squeezeboxrpc player (squeezeboxrpc.0.Players.<Name>) and how many preset buttons it shows. */
    playerId?: string;
    /** player: choose the player in the tile (generic widget); `playerId` is then only the start player. */
    playerPick?: boolean;
    /** unraid: the instance of the unraid adapter (default unraid.0). */
    unraidInstance?: string;
    /** unraid: hide the start/stop buttons of containers and VMs (only show). */
    unraidReadOnly?: boolean;
    /** group / folder: the widgets inside (a group's grid is as wide as the group, a folder's popup `childCols` wide). */
    children?: MenuItem[];
    /** folder: columns of its popup (default 3). */
    childCols?: number;
    /** group: compact – the heading takes no row of its own, the group is only as high as its widgets. */
    groupTight?: boolean;
    /** group / folder: false hides the summary ("2 von 5 an", "Ø 21,4 °C"). */
    groupSummary?: boolean;
    /** group / folder: a button that switches off all switches inside. */
    groupAllOff?: boolean;
    presets?: number;
    /** camera: source and its settings. */
    camSource?: CameraSource;
    /** cameras adapter instance (default cameras.0) and camera name. */
    camInstance?: string;
    camName?: string;
    /** mjpeg / snapshot: the URL. */
    camUrl?: string;
    /** cameras / snapshot: seconds between pictures (default 2). */
    camInterval?: number;
    /** door: lock datapoint (ioBroker switch.lock: true = unlocked). */
    lockId?: string;
    /** door: the lock datapoint is true when locked. */
    lockInvert?: boolean;
    /** door: contact datapoint, truthy = open. */
    contactId?: string;
    /** door: the contact reports true when closed. */
    contactInvert?: boolean;
    /** door: opener / buzzer, true while pressed. */
    openerId?: string;
    /** door: unlocking (and the opener) without asking once more. */
    lockNoConfirm?: boolean;
    /** blind: position datapoint (stateId) reports 100 = closed. */
    blindInvert?: boolean;
    /** blind: value for fully open (default 100). */
    blindMax?: number;
    /** blind: stop datapoint (written true). */
    blindStopId?: string;
    /** blind: slats (tilt) datapoint, 0–100. */
    tiltId?: string;
    /** blind: the slats report 100 = closed. */
    tiltInvert?: boolean;
}

export type BehaviorType = Behavior['type'];

export type LightColorMode = 'rgb' | 'hue' | 'ct' | 'cie' | 'rgbParts';

/** A placed instance of an asset on a floor. */
export interface SceneObject {
    id: string;
    assetId: string;
    name?: string;
    /** Plan position of the pivot (x, y) in metres. */
    x: number;
    y: number;
    /** Height of the pivot above the floor surface. */
    elevation: number;
    /** Rotation about the vertical axis in radians (counter-clockwise in plan view). */
    rotation: number;
    scale: [number, number, number];
    /** Mirrored left/right (along the model's own X axis). */
    mirror?: boolean;
    /** Hidden in the plan and in 3D (e.g. to reach what is behind it); "Alle einblenden" shows it again. */
    hidden?: boolean;
    behaviors?: Behavior[];
    /** Colour per model material (index in the order the materials appear in the model). */
    materialColors?: Record<string, string>;
    /** Texture per model material (same index as materialColors). */
    materialTextures?: Record<string, MaterialTexture>;
}

/** The texture of one material of a placed object. */
export interface MaterialTexture {
    /**
     * undefined: the model's own texture (if it has one); 'none': plain colour;
     * a pattern name (see TEXTURE_PATTERNS); 'img:<id>': an image of Project.textures.
     */
    src?: string;
    /** How often the texture repeats across the surface (1 = as it comes). */
    repeat?: number;
    /** Rotation in degrees. */
    rotate?: number;
    /** Lay the texture evenly over all sides (box projection in metres) instead of using the model's UVs. */
    project?: boolean;
}

/** An image used as texture, stored in the project (data URL, at most 1024 px). */
export interface ProjectTexture {
    id: string;
    name: string;
    src: string;
}

export type RoofType = 'flat' | 'shed' | 'gable' | 'hip' | 'pyramid';

/**
 * A roof on top of a storey's walls. Its footprint is the bounding rectangle
 * of the storey's outer walls; exterior walls rise up to the roof (gables
 * close by themselves), interior walls are cut off by the slopes.
 */
export interface Roof {
    type: RoofType;
    /** Pitch in degrees. */
    pitch: number;
    /** Overhang beyond the outer walls, in metres. */
    overhang: number;
    /** Direction of the ridge: along the longer side (auto) or along plan x / y. */
    ridge: 'auto' | 'x' | 'y';
    /** Shed roof: the high side is the other one. */
    flip?: boolean;
    color: string;
    /** Roof windows and dormers. */
    features?: RoofFeature[];
}

/**
 * A roof window, dormer or PV array, placed by a plan position on the roof:
 * it sits on the roof plane found there and faces down the slope.
 */
export interface RoofFeature {
    id: string;
    type: 'window' | 'dormer' | 'pv';
    /** Plan position: the window's centre, or the middle of the dormer's front wall. */
    x: number;
    y: number;
    /** Width along the eaves, metres. */
    width: number;
    /** Roof window / PV array: length up the slope, metres. */
    length?: number;
    /** Dormer: height of the front wall above the roof surface, metres. */
    frontHeight?: number;
    /** Dormer roof: shed (Schleppgaube) or gable (Satteldachgaube). */
    dormerRoof?: 'shed' | 'gable';
    /** Window contact datapoint (open/tilted shown like windows); PV array: its power (W). */
    stateId?: string;
    invert?: boolean;
    /** PV: modules lie landscape (long side along the eaves). */
    landscape?: boolean;
    /** PV: peak power of one module, watts. */
    panelWp?: number;
}

/**
 * Datapoints of the house's energy system, shown as an energy-flow card and
 * at the PV arrays. Powers in W (or kW with `inKw`).
 */
export type EnergyPointKind = 'pv' | 'grid' | 'battery' | 'house' | 'consumer';

/**
 * One power datapoint of the energy flow. Several of a kind add up (two PV
 * systems, two grid meters, two batteries); consumers (wallbox, heat pump …)
 * are part of the house and hang off it in the flow.
 */
export interface EnergyPoint {
    id: string;
    kind: EnergyPointKind;
    /** Free name, e.g. "PV Süd", "Wallbox". */
    name?: string;
    /** Own symbol in the flow (emoji). */
    icon?: string;
    /** Power (W, or kW with `inKw`). */
    stateId?: string;
    /** battery: state of charge, %. */
    socId?: string;
    /** Counts the other way round: grid + = feeding in, battery + = discharging, pv / consumer negative. */
    invert?: boolean;
}

export interface EnergyConfig {
    /**
     * The power datapoints as a free list (replaces the single fields below,
     * which older projects still have; `energyPoints` reads either).
     */
    points?: EnergyPoint[];
    /** PV production. */
    pvPower?: string;
    /** House consumption. */
    housePower?: string;
    /** Battery state of charge, %. */
    batterySoc?: string;
    /** Battery power: positive = charging. */
    batteryPower?: string;
    /** Grid power: positive = drawing from the grid. */
    gridPower?: string;
    /** The battery datapoint counts discharging as positive. */
    invertBattery?: boolean;
    /** The grid datapoint counts feeding in as positive. */
    invertGrid?: boolean;
    /** Power values are in kW. */
    inKw?: boolean;
    /** Hide the energy card in the 3D view. */
    hideCard?: boolean;
    /** W: from this power on a line of the flow shows moving energy (default 15). */
    flowMin?: number;
    /** Meter readings (counters) for energies per day/month and the charts. */
    meters?: EnergyMeter[];
    /** Own colour of the derived consumption in the charts (default: palette slot 1). */
    consumptionColor?: string;
    /** History instance with the meters' past values, e.g. "history.0" (empty: ioBroker's default). */
    historyInstance?: string;
}

export type MeterKind = 'pv' | 'import' | 'export' | 'other';

/** A counter that only grows (kWh or Wh), e.g. the grid meter's import register. */
export interface EnergyMeter {
    id: string;
    /** Free name, e.g. "Wärmepumpe", "PV Süd". */
    name: string;
    stateId: string;
    /** pv, import and export make up the household consumption; other meters are just compared. */
    kind: MeterKind;
    unit?: 'kWh' | 'Wh';
    /** Colour slot of the chart palette (2…8), kept when other meters come and go. */
    slot: number;
    /** Own colour (hex), instead of the slot's palette colour. */
    color?: string;
}

/**
 * normal: a storey of the building; basement: below the ground floor, under
 * the ground; outdoor: the garden at ground level, whose "rooms" are areas
 * such as terraces (bounded by invisible boundaries).
 */
export type FloorKind = 'normal' | 'basement' | 'outdoor';

export interface Floor {
    id: string;
    kind?: FloorKind;
    name: string;
    /** Clear storey height (floor top to ceiling); default height for new walls. */
    height: number;
    /** Thickness of the floor slab below this storey. */
    slab: number;
    nodes: Record<string, WallNode>;
    walls: Record<string, Wall>;
    rooms: Record<string, RoomMeta>;
    objects: Record<string, SceneObject>;
    background?: BackgroundImage;
    roof?: Roof;
}

export type FloorMaterial = 'plain' | 'wood' | 'tiles' | 'carpet' | 'stone';
export type GroundMaterial = 'plain' | 'grass' | 'gravel' | 'paving' | 'snow';
export type SkyMode = 'auto' | 'color' | 'day' | 'sunset' | 'night';

/** Look of the whole project; every field has a default (see projectStyle()). */
/** Camera of the view: tilts of the flights and what the view shows when it opens. */
export interface ViewSettings {
    /** Tilt from straight above (degrees) when a storey, a room or the whole building is shown. */
    floorTilt?: number;
    roomTilt?: number;
    buildingTilt?: number;
    /** Explosion view: tilt (degrees) and the air between the storeys (% of the automatic gap). */
    explodeTilt?: number;
    explodeSpacing?: number;
    /** Storeys and rooms: turn the camera so the plan fills the screen (default), or keep the direction it looks in. */
    keepDirection?: boolean;
    /** A label with its name at each storey (building and explosion view); tapped, it shows the storey. */
    floorLabels?: boolean;
    /** Hide the storey buttons at the right; a home button at the bottom shows the whole building. */
    hideFloorButtons?: boolean;
    /** @deprecated earlier form of floorLabels + hideFloorButtons */
    floorNav?: 'labels';
    /**
     * On opening: the building, then the storeys move apart (default) / only the building /
     * the explosion at once / one storey / a saved camera position.
     */
    start?: 'auto' | 'building' | 'explode' | 'floor' | 'camera';
    startFloorId?: string;
    startCamera?: { position: [number, number, number]; target: [number, number, number] };
}

export interface HomeScreen {
    mode?: '3d' | 'widgets';
    /** Heading of the widget start page (default: "Zuhause"). */
    title?: string;
    /** Opacity of the widget page's background in % (default 100); below it the 3D view shows through. */
    bgOpacity?: number;
    /** false: the 3D view behind a see-through background is not blurred. */
    bgBlur?: boolean;
    /** The registers (tabs) of the widget start page; the menu's title and icon name the tab. */
    pages?: HomePage[];
    /** Before registers: the only widget page (read as the first register). */
    menu?: MenuDef;
}

/** One register of the widget start page. */
export interface HomePage {
    id: string;
    menu: MenuDef;
}

export interface HealthSettings {
    /** Off: no status chip, no badges (the tile still says it is off). */
    enabled?: boolean;
    /** Battery percentage below which a battery counts as low (default 20). */
    battery?: number;
    /** Problem keys that are not reported. */
    ignore?: string[];
    /** What an ignored problem was ("Stehlampe – nicht erreichbar"), so the list stays readable. */
    ignoreLabels?: Record<string, string>;
    /** Kinds of problems that are reported (unset: all). */
    kinds?: ('adapter' | 'offline' | 'battery' | 'error')[];
    /** Minutes a problem must last before it is reported, per kind (default 2). */
    delay?: Partial<Record<'adapter' | 'offline' | 'battery' | 'error', number>>;
    /** Report only problems of system plan nodes (adapter, device, group) that have reporting on. */
    planOnly?: boolean;
    /** New problems are sent as notifications (default on; single nodes of the system plan can be muted). */
    notify?: boolean;
    /** Also a notification when a problem is over (default off). */
    notifySolved?: boolean;
}

export interface ProjectStyle {
    /** Camera of the view; not merged from defaults. */
    view?: ViewSettings;
    /** Energy system (PV, battery, grid); not merged from defaults. */
    energy?: EnergyConfig;
    /** Favourites menu, always shown (collapsible) in the 3D view. */
    favorites?: MenuDef & { hidden?: boolean };
    /** The start screen of the view: the 3D building (default) or a page of widgets; a storey widget leads into 3D, home leads back. */
    home?: HomeScreen;
    /** false: no ✎ to edit menus and favourites in the view (e.g. wall tablets). */
    menuEditInView?: boolean;
    /** System status: problems in the smart home (adapters, devices offline, low batteries); not merged from defaults. */
    health?: HealthSettings;
    /** Notifications from scripts behind a bell. */
    notifications?: NotificationSettings;
    wallInterior: string;
    wallExterior: string;
    floorColor: string;
    floorMaterial: FloorMaterial;
    /** Colour of the ceilings (the underside of the storey above), seen when walking through the house. */
    ceilingColor: string;
    groundColor: string;
    groundMaterial: GroundMaterial;
    sky: SkyMode;
    skyColor: string;
    /** Where north points in the floor plan, degrees clockwise from "up" (for the sun position). */
    northAngle: number;
    /** Weather effects: off, live from the daswetter adapter, or a fixed preset. */
    weather: WeatherMode;
    /** daswetter hour channel for live weather, e.g. daswetter.0.location_1.ForecastHourly.Current */
    weatherChannel?: string;
    /** Lying snow from Open-Meteo's modelled snow depth (sends the ioBroker location there). */
    snowOpenMeteo?: boolean;
    /** Datapoint for lying snow: boolean (snow yes/no) or depth in cm; takes priority over Open-Meteo. */
    snowStateId?: string;
    /** How opaque lying snow is, 0.2…1 (1: even a thin layer covers the ground completely). */
    snowDensity: number;
    /** Base light at night (0…1), so the house does not disappear in the dark; fades out by day. */
    nightLight: number;
}

export interface Project {
    version: 1;
    name: string;
    /** Ordered bottom to top. */
    floors: Floor[];
    /** Imported assets used by this project (built-in assets are not listed). */
    assets: Record<string, AssetMeta>;
    /** Images used as object textures. */
    textures?: Record<string, ProjectTexture>;
    style?: Partial<ProjectStyle>;
}

/** A wall-graph room detected from closed wall loops. */
export interface DetectedRoom {
    /** Polygon in plan coordinates, counter-clockwise in math orientation. */
    polygon: Vec2[];
    area: number;
    centroid: Vec2;
    /** Metadata matched via its anchor, if any. */
    meta?: RoomMeta;
}
