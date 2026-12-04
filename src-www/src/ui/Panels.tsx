import { HIT_AREAS, QUALITY, QUALITY_LABELS, resolveQuality, setHitArea, setQuality, useQuality, usePrefs, type HitArea, type Quality } from './prefs';
import { de, linked, PanelTitle, Section } from './Section';
import { ViewSettingsField } from './ViewSettings';
import { detectFromTemplate, useWallProposals } from '../editor2d/wallProposals';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { activeFloor, findAsset, floorElevations, selectedObjectIds, useEditor } from '../model/store';
import { MOUNT_LABELS } from './Library';
import { BehaviorList } from './Behaviors';
import { MenuDesigner, MenuIconField } from './MenuDesigner';
import { comfortHumidity, comfortTemp, TEMP_PRESETS, tempPresetFor } from '../model/roomSensors';
import { StateIdField } from './Datapoints';
import { detectRooms, wallSideRooms } from '../geometry/rooms';
import { ColorField } from './Style';
import { FLOOR_MATERIALS, projectStyle, SWATCHES } from '../model/style';
import { listMaterials, loadAsset, type ModelMaterial } from '../assets/assetStore';
import { imageFileToTexture, imageId, isDefaultTexture, isPattern, TEXTURE_PATTERNS, textureThumb } from '../assets/materialTextures';
import { surfaceTexture } from '../view3d/textures';
import { pointInPolygon } from '../geometry/vec';
import { computeWallGeometry } from '../geometry/walls';
import { readImageFile } from '../storage/local';
import type { FloorMaterial, GroundMaterial, MaterialTexture, MenuDef, RoomMeta, Opening, Vec2, Roof, RoofFeature, RoofType } from '../model/types';
import { HOUSE_ROOFS, isShapeId, parseShapeId, SHAPE_KINDS, shapeAssetId, shapeTop, type HouseRoof, type ShapeKind, type ShapeParams } from '../geometry/shapes';
import { defaultStair, defaultSteps, parseStairId, RAILINGS, STAIR_TYPES, stairAssetId, isStairId, type Railing, type StairParams, type StairType } from '../geometry/stairs';
import { DEFAULT_ROOF, ROOF_TYPES, roofFrame, roofTop, roomRoofs, type RoofFrame } from '../geometry/roof';
import { pvLayout, PV_DEFAULT_WP, PV_MODULE } from '../geometry/roofFeatures';

function NumberField(props: { label: string; value: number; step?: number; min?: number; unit?: string; onChange: (v: number) => void }) {
    return (
        <label className="field">
            <span>{props.label}</span>
            <span className="input-unit">
                <input
                    type="number"
                    step={props.step ?? 0.01}
                    min={props.min}
                    value={Number(props.value.toFixed(3))}
                    onChange={e => {
                        const v = parseFloat(e.target.value);
                        if (Number.isFinite(v)) props.onChange(v);
                    }}
                />
                {props.unit && <em>{props.unit}</em>}
            </span>
        </label>
    );
}

export function FloorPanel() {
    const project = useEditor(s => s.project);
    const activeId = useEditor(s => activeFloor(s).id);
    const focusFloorId = useEditor(s => s.focusFloorId);
    const s = useEditor.getState;
    const elevations = floorElevations(project);
    const floors = project.floors.map((f, i) => ({ f, i })).reverse();

    return (
        <div className="panel">
            <h3>Stockwerke</h3>
            <button className={`floor-item ${focusFloorId === null ? 'active' : ''}`} onClick={() => s().setFocusFloor(null)}>
                <span>🏠 Gesamtes Gebäude</span>
            </button>
            {floors.map(({ f, i }) => (
                <div key={f.id} className={`floor-item ${f.id === activeId ? 'active' : ''}`} onClick={() => s().setActiveFloor(f.id)}>
                    <span className="floor-name">
                        {f.kind === 'outdoor' ? '🌳 ' : f.kind === 'basement' ? '⬇ ' : ''}
                        {f.name}
                    </span>
                    <span className="floor-elev">{elevations[i] >= 0 ? '+' : ''}{elevations[i].toFixed(2).replace('.', ',')}</span>
                    <span className="floor-actions" onClick={e => e.stopPropagation()}>
                        <button title="Nach oben" disabled={i === project.floors.length - 1} onClick={() => s().moveFloor(f.id, 1)}>▲</button>
                        <button title="Nach unten" disabled={i === 0} onClick={() => s().moveFloor(f.id, -1)}>▼</button>
                    </span>
                </div>
            ))}
            <button className="add" onClick={() => s().addFloor()}>
                + Stockwerk hinzufügen
            </button>
            <button className="add" onClick={() => s().addAttic()} title="Neues Geschoss mit Kniestock-Außenwänden und Satteldach">
                + Dachboden mit Dach
            </button>
            <button className="add" onClick={() => s().addBasement()} title="Geschoss unter dem Erdgeschoss mit dessen Außenwänden">
                + Keller
            </button>
            <button className="add" onClick={() => s().addGarden()} title="Außenbereich auf Geländehöhe: Terrassen, Wege, Rasen als Bereiche">
                + Garten / Außenbereich
            </button>
        </div>
    );
}

export function PropertiesPanel() {
    const floor = useEditor(activeFloor);
    const selection = useEditor(s => s.selection);
    const multiCount = useEditor(s => s.multi.length);
    const settings = useEditor(s => s.settings);
    const floorsCount = useEditor(s => s.project.floors.length);
    const s = useEditor.getState;

    const rooms = useMemo(() => detectRooms(floor), [floor]);
    const geometry = useMemo(() => computeWallGeometry(floor), [floor]);
    const style = projectStyle(useEditor(st => st.project));
    const outdoor = floor.kind === 'outdoor';

    let content: React.ReactNode = null;
    if (selection?.kind === 'wall' && floor.walls[selection.id]?.boundary) {
        content = (
            <>
                <PanelTitle icon="┆">Bereichsgrenze</PanelTitle>
                <div className="hint-small">Unsichtbare Grenze: trennt Bereiche wie eine Wand, ist in 3D aber nicht zu sehen.</div>
                <button className="danger" onClick={() => s().deleteSelection()}>
                    Grenze löschen
                </button>
            </>
        );
    } else if (selection?.kind === 'wall' && floor.walls[selection.id]) {
        const w = floor.walls[selection.id];
        const fr = geometry.frames[w.id];
        content = (
            <>
                <PanelTitle icon="🧱">Wand</PanelTitle>
                <div className="info">
                    Länge {fr ? de(fr.length) : '–'} m · {w.openings.length} Öffnung(en)
                </div>
                <Section id="wall.size" icon="📏" title="Maße" summary={`${de(w.thickness * 100, 1)} cm stark · ${de(w.height)} m hoch`} defaultOpen>
                    <NumberField label="Stärke" unit="m" value={w.thickness} min={0.05} onChange={v => s().updateWall(w.id, { thickness: Math.max(0.05, v) })} />
                    <div className="presets">
                        {[0.115, 0.175, 0.24, 0.365].map(t => (
                            <button key={t} onClick={() => s().updateWall(w.id, { thickness: t })}>{(t * 100).toFixed(1).replace('.0', '').replace('.', ',')} cm</button>
                        ))}
                    </div>
                    <NumberField label="Höhe" unit="m" value={w.height} min={0.3} onChange={v => s().updateWall(w.id, { height: Math.max(0.3, v) })} />
                </Section>
                <Section id="wall.color" icon="🎨" title="Farbe" summary={w.colorLeft || w.colorRight ? 'eigene Farbe' : 'Standard'}>
                    <WallColors wallId={w.id} />
                </Section>
                <button className="danger" onClick={() => s().deleteSelection()}>Wand löschen</button>
            </>
        );
    } else if (selection?.kind === 'opening') {
        const o = floor.walls[selection.wallId]?.openings.find(x => x.id === selection.id);
        if (o) {
            const up = (patch: Partial<Opening>) => s().updateOpening(selection.wallId, o.id, patch);
            content = (
                <>
                    <PanelTitle icon={o.type === 'door' ? '🚪' : '🪟'}>{o.type === 'door' ? 'Tür' : 'Fenster'}</PanelTitle>
                    <Section id="opening.size" icon="📏" title="Maße & Lage" summary={`${de(o.width)} × ${de(o.height)} m${o.sill ? ` · Brüstung ${de(o.sill)} m` : ''}`} defaultOpen>
                        <NumberField label="Breite" unit="m" value={o.width} min={0.3} onChange={v => up({ width: Math.max(0.3, v) })} />
                        <NumberField label="Höhe" unit="m" value={o.height} min={0.2} onChange={v => up({ height: Math.max(0.2, v) })} />
                        <NumberField label="Brüstung" unit="m" value={o.sill} min={0} onChange={v => up({ sill: Math.max(0, v) })} />
                        <NumberField label="Position" unit="m" value={o.offset} onChange={v => up({ offset: v })} />
                    </Section>
                    <Section
                        id="opening.kind"
                        icon="↔"
                        title={o.type === 'door' ? 'Flügel & Anschlag' : 'Ausführung & Öffnung'}
                        summary={o.type === 'door' ? (o.leaves === 2 ? 'Zweiflügelig' : 'Einflügelig') : o.leaves === 2 ? 'Doppelfenster' : 'Einfach'}
                    >
                    <div className="field">
                        <span>{o.type === 'door' ? 'Flügel' : 'Ausführung'}</span>
                        <span className="chips">
                            <button className={o.leaves !== 2 ? 'active' : ''} onClick={() => up({ leaves: undefined })}>
                                {o.type === 'door' ? 'Einflügelig' : 'Einfach'}
                            </button>
                            <button className={o.leaves === 2 ? 'active' : ''} onClick={() => up({ leaves: 2 })}>
                                {o.type === 'door' ? 'Zweiflügelig' : 'Doppelfenster'}
                            </button>
                        </span>
                    </div>
                    <div className="field">
                        <span>Öffnungsrichtung</span>
                        <span className="row">
                            {o.leaves !== 2 && (
                                <button onClick={() => up({ hingeEnd: !o.hingeEnd || undefined })} title="Scharnier auf die andere Seite (DIN links/rechts)">
                                    ⇄ Anschlag
                                </button>
                            )}
                            <button onClick={() => up({ swingRight: !o.swingRight || undefined })} title="Öffnet zur anderen Wandseite (z. B. nach innen statt nach außen)">
                                ⇅ Seite
                            </button>
                        </span>
                    </div>
                    <div className="hint-small">
                        {o.type === 'door' ? 'Der Bogen im Grundriss zeigt, wohin die Tür aufgeht.' : 'Bestimmt, wie das Fenster in 3D aufgeht, wenn der Kontakt „offen“ meldet.'}
                    </div>
                    </Section>
                    <Section id="opening.contact" icon="📡" title={o.type === 'door' ? 'Türkontakt' : 'Fensterkontakt'} summary={linked(o.stateId)}>
                        <StateIdField label="Datenpunkt" value={o.stateId} roleHint="sensor" onChange={stateId => up({ stateId: stateId || undefined })} />
                        {o.stateId && (
                            <label className="field check">
                                <input type="checkbox" checked={!!o.invert} onChange={e => up({ invert: e.target.checked })} />
                                <span>Umkehren (wahr = geschlossen)</span>
                            </label>
                        )}
                    </Section>
                    {o.type === 'door' && (
                        <Section id="opening.lock" icon="🔑" title="Schloss & Türöffner" summary={linked(o.lockId, o.openerId)}>
                            <StateIdField label="Schloss" value={o.lockId} roleHint="switch.lock" onChange={lockId => up({ lockId: lockId || undefined })} />
                            {o.lockId && (
                                <label className="field check">
                                    <input type="checkbox" checked={!!o.lockInvert} onChange={e => up({ lockInvert: e.target.checked })} />
                                    <span>Umkehren (wahr = abgeschlossen)</span>
                                </label>
                            )}
                            <StateIdField label="Türöffner" value={o.openerId} roleHint="button" onChange={openerId => up({ openerId: openerId || undefined })} />
                            <div className="hint-small">
                                Schloss nach ioBroker-Standard (switch.lock): wahr = aufgeschlossen. Der Türöffner wird beim Drücken auf wahr und beim Loslassen auf falsch gesetzt.
                                In der Ansicht öffnet Antippen der Tür oder des Schloss-Symbols ein Menü mit Status, Abschließen/Aufschließen und Türöffner.
                            </div>
                            <DoorMenuFields o={o} up={up} />
                        </Section>
                    )}
                    {o.type === 'window' && (
                        <Section id="opening.blind" icon="🪟" title="Rollladen" summary={linked(o.blindId)}>
                            <StateIdField label="Position (0 = zu, 100 = offen)" value={o.blindId} roleHint="level.blind" onChange={blindId => up({ blindId: blindId || undefined })} />
                            {o.blindId && (
                                <label className="field check">
                                    <input type="checkbox" checked={!!o.blindInvert} onChange={e => up({ blindInvert: e.target.checked })} />
                                    <span>Umkehren (100 = geschlossen)</span>
                                </label>
                            )}
                            {o.blindId && (
                                <>
                                    <StateIdField label="Stopp (optional)" value={o.blindStopId} roleHint="button.stop" onChange={blindStopId => up({ blindStopId: blindStopId || undefined })} />
                                    <label className="field">
                                        <span>Antippen in der Ansicht</span>
                                        <select value={o.blindTap ?? 'menu'} onChange={e => up({ blindTap: e.target.value === 'toggle' ? 'toggle' : undefined })}>
                                            <option value="menu">Menü (Auf/Zu/Position)</option>
                                            <option value="toggle">Direkt auf/zu</option>
                                        </select>
                                    </label>
                                </>
                            )}
                        </Section>
                    )}
                    <button className="danger" onClick={() => s().deleteSelection()}>Löschen</button>
                </>
            );
        }
    } else if (selection?.kind === 'node' && floor.nodes[selection.id]) {
        const n = floor.nodes[selection.id];
        content = (
            <>
                <PanelTitle icon="⌖">Eckpunkt</PanelTitle>
                <NumberField label="X" unit="m" value={n.x} onChange={v => s().editFloor(f => void (f.nodes[n.id].x = v))} />
                <NumberField label="Y" unit="m" value={n.y} onChange={v => s().editFloor(f => void (f.nodes[n.id].y = v))} />
                <button className="danger" onClick={() => s().deleteSelection()}>Punkt und Wände löschen</button>
            </>
        );
    } else if (selection?.kind === 'room') {
        const room = rooms.find(r => pointInPolygon(selection.anchor, r.polygon));
        if (room) {
            content = (
                <>
                    <PanelTitle icon={outdoor ? '🌿' : '🏠'}>{room.meta?.name || (outdoor ? 'Bereich' : 'Raum')}</PanelTitle>
                    <div className="info">Fläche: {room.area.toFixed(2).replace('.', ',')} m²</div>
                    <Section id="room.main" icon="🏷" title="Name & ioBroker-Raum" summary={room.meta?.enumId ? room.meta.enumId.replace(/^enum\.rooms\./, '') : 'kein ioBroker-Raum'} defaultOpen>
                    <label className="field">
                        <span>Name</span>
                        <input value={room.meta?.name ?? ''} placeholder="Raum" onChange={e => s().updateRoom(selection.anchor, { name: e.target.value })} />
                    </label>
                    <label className="field">
                        <span>ioBroker-Raum</span>
                        <input value={room.meta?.enumId ?? ''} placeholder="enum.rooms.…" onChange={e => s().updateRoom(selection.anchor, { enumId: e.target.value || undefined })} />
                    </label>
                    </Section>
                    <Section
                        id="room.floor"
                        icon="🟫"
                        title="Boden"
                        summary={room.meta?.floorMaterial ? ((outdoor ? OUTDOOR_MATERIALS : FLOOR_MATERIALS) as Record<string, string>)[room.meta.floorMaterial] : 'Standard'}
                    >
                    <label className="field">
                        <span>Belag</span>
                        <select
                            value={room.meta?.floorMaterial ?? ''}
                            onChange={e => {
                                const floorMaterial = (e.target.value || undefined) as FloorMaterial | GroundMaterial | undefined;
                                // a fitting colour for the new surface (it can be changed below)
                                s().updateRoom(selection.anchor, { floorMaterial, floorColor: floorMaterial ? SURFACE_COLORS[floorMaterial] : undefined });
                            }}
                        >
                            <option value="">Standard ({outdoor ? 'Pflaster' : FLOOR_MATERIALS[style.floorMaterial]})</option>
                            {Object.entries(outdoor ? OUTDOOR_MATERIALS : FLOOR_MATERIALS).map(([m, label]) => (
                                <option key={m} value={m}>
                                    {label}
                                </option>
                            ))}
                        </select>
                    </label>
                    <ColorField
                        label="Farbe"
                        value={room.meta?.floorColor}
                        fallback={outdoor ? '#a39e94' : style.floorColor}
                        swatches={outdoor ? [...SWATCHES.ground, '#8b5e3c', '#b8b4ad'] : SWATCHES.floor}
                        onChange={floorColor => s().updateRoom(selection.anchor, { floorColor })}
                    />
                    </Section>
                    <Section id="room.climate" icon="🌡" title="Raumklima & Luft" summary={linked(room.meta?.temperatureId, room.meta?.humidityId, room.meta?.co2Id, room.meta?.particlesId)}>
                    <StateIdField
                        label="Temperatur"
                        value={room.meta?.temperatureId}
                        roleHint="value.temperature"
                        onChange={id => s().updateRoom(selection.anchor, { temperatureId: id || undefined })}
                    />
                    <StateIdField
                        label="Luftfeuchte"
                        value={room.meta?.humidityId}
                        roleHint="value.humidity"
                        onChange={id => s().updateRoom(selection.anchor, { humidityId: id || undefined })}
                    />
                    <StateIdField
                        label="CO₂ (ppm)"
                        value={room.meta?.co2Id}
                        roleHint="value.co2"
                        onChange={id => s().updateRoom(selection.anchor, { co2Id: id || undefined })}
                    />
                    <StateIdField
                        label="Feinstaub PM2.5 (µg/m³)"
                        value={room.meta?.particlesId}
                        roleHint="value.pm25"
                        onChange={id => s().updateRoom(selection.anchor, { particlesId: id || undefined })}
                    />
                    <ComfortFields anchor={selection.anchor} meta={room.meta} />
                    <div className="hint-small">
                        Werte erscheinen am Raum-Label mit Ampel. Temperatur und Luftfeuchte: grün im Wohlfühlbereich, gelb knapp daneben
                        (2 °C kälter / 3 °C wärmer, ±10 %), rot darüber hinaus. CO₂ grün unter 1000 ppm, gelb bis 2000, rot darüber;
                        PM2.5 grün bis 15 µg/m³, gelb bis 35, rot darüber.
                    </div>
                    </Section>
                    <Section id="room.sensors" icon="🚶" title="Melder" summary={linked(room.meta?.motionId, room.meta?.smokeId)}>
                    <StateIdField
                        label="Bewegungsmelder"
                        value={room.meta?.motionId}
                        roleHint="sensor.motion"
                        onChange={id => s().updateRoom(selection.anchor, { motionId: id || undefined })}
                    />
                    <StateIdField
                        label="Rauchmelder"
                        value={room.meta?.smokeId}
                        roleHint="sensor.alarm.fire"
                        onChange={id => s().updateRoom(selection.anchor, { smokeId: id || undefined })}
                    />
                    <div className="hint-small">
                        Bei Bewegung leuchtet der Boden des Raums blau und das Label zeigt 🚶; bei Rauchalarm blinkt der Raum rot und
                        das Label meldet „Rauchalarm“.
                    </div>
                    </Section>
                    <Section
                        id="room.menu"
                        icon="☰"
                        title="Menü am Raum-Label"
                        summary={room.meta?.menu?.items.length ? `${room.meta.menu.items.length} Elemente` : 'kein Menü'}
                    >
                        <RoomMenuProps anchor={selection.anchor} name={room.meta?.name || (outdoor ? 'Bereich' : 'Raum')} />
                    </Section>
                    {!floor.roof && (
                        <Section
                            id="room.roof"
                            icon="🏠"
                            title="Dach"
                            summary={room.meta?.roof ? `${ROOF_TYPES[room.meta.roof.type]}${room.meta.roof.type !== 'flat' ? ` · ${room.meta.roof.pitch}°` : ''}` : 'kein Dach'}
                        >
                            <RoomRoofProps anchor={selection.anchor} />
                        </Section>
                    )}
                </>
            );
        }
    } else if (selection?.kind === 'roofFeature' && floor.roof?.features?.some(f => f.id === selection.id)) {
        content = <RoofFeatureProps id={selection.id} />;
    } else if (selection?.kind === 'object' && floor.objects[selection.id] && multiCount > 0) {
        content = <MultiObjectProps />;
    } else if (selection?.kind === 'object' && floor.objects[selection.id]) {
        content = <ObjectProps id={selection.id} />;
    } else if (selection?.kind === 'background' && floor.background) {
        content = (
            <>
                <PanelTitle icon="🖼">Grundriss-Vorlage</PanelTitle>
                <BackgroundProps />
            </>
        );
    }

    return (
        <div className="panel">
            {content ?? (
                <>
                    <PanelTitle icon={outdoor ? '🌳' : floor.kind === 'basement' ? '⬇' : '🏢'}>{floor.name || (outdoor ? 'Außenbereich' : floor.kind === 'basement' ? 'Keller' : 'Stockwerk')}</PanelTitle>
                    <Section
                        id="floor.main"
                        icon="📏"
                        title={outdoor ? 'Außenbereich' : floor.kind === 'basement' ? 'Keller' : 'Stockwerk'}
                        summary={
                            outdoor
                                ? `${rooms.length} Bereiche`
                                : `${de(floor.height)} m Raumhöhe · ${Object.keys(floor.walls).length} Wände · ${rooms.length} Räume`
                        }
                        defaultOpen
                    >
                    <label className="field">
                        <span>Name</span>
                        <input value={floor.name} onChange={e => s().updateFloor(floor.id, { name: e.target.value })} />
                    </label>
                    {!outdoor && (
                        <NumberField label="Raumhöhe" unit="m" value={floor.height} min={0.5} onChange={v => s().updateFloor(floor.id, { height: Math.max(0.5, v) })} />
                    )}
                    <NumberField
                        label={outdoor ? 'Höhe der Flächen' : 'Deckenstärke'}
                        unit="m"
                        value={floor.slab}
                        min={0.02}
                        onChange={v => s().updateFloor(floor.id, { slab: Math.max(0.02, v) })}
                    />
                    <div className="info">
                        {outdoor
                            ? `${rooms.length} Bereiche`
                            : `${Object.keys(floor.walls).length} Wände · ${rooms.length} Räume`}
                    </div>
                    {outdoor && (
                        <div className="hint-small">
                            Mit dem Werkzeug <b>Bereich</b> (B) Flächen umranden, z. B. Terrassen, Wege oder Beete. Jede geschlossene Fläche ist ein Bereich
                            wie ein Raum: Name, Belag, ioBroker-Raum, Temperatur, Vorschläge. Mauern, Zäune o. Ä. mit dem Werkzeug Wand.
                        </div>
                    )}
                    <button className="danger" disabled={floorsCount <= 1} onClick={() => confirm(`Stockwerk „${floor.name}“ löschen?`) && s().removeFloor(floor.id)}>
                        Stockwerk löschen
                    </button>
                    </Section>

                    {!outdoor && <StairAdd />}
                    {!outdoor && (
                        <Section id="floor.roof" icon="🏠" title="Dach" summary={floor.roof ? `${ROOF_TYPES[floor.roof.type]}${floor.roof.type !== 'flat' ? ` · ${floor.roof.pitch}°` : ''}${floor.roof.features?.length ? ` · ${floor.roof.features.length} Elemente` : ''}` : 'kein Dach'}>
                            <RoofProps />
                        </Section>
                    )}

                    <Section id="floor.background" icon="🖼" title="Grundriss-Vorlage" summary={floor.background ? (floor.background.calibrated ? 'geladen, kalibriert' : 'geladen') : 'keine'}>
                    {floor.background ? (
                        <BackgroundProps />
                    ) : (
                        <button
                            onClick={async () => {
                                const img = await readImageFile();
                                // assume roughly 2 cm per pixel until calibrated
                                s().updateFloor(floor.id, {
                                    background: { src: img.src, x: 0, y: 0, scale: 0.02, pxWidth: img.width, pxHeight: img.height, opacity: 0.5, visible: true },
                                });
                                s().setTool('calibrate');
                            }}
                        >
                            Bild laden …
                        </button>
                    )}
                    </Section>

                    <Section id="floor.newWalls" icon="✏" title="Zeichnen" summary={`Wände ${de(settings.wallThickness * 100, 1)} cm · Raster ${de(settings.grid * 100, 1)} cm${settings.snap ? ' · Fangen' : ''}`}>
                    <NumberField label="Wandstärke" unit="m" value={settings.wallThickness} min={0.05} onChange={v => s().updateSettings({ wallThickness: Math.max(0.05, v) })} />
                    <NumberField label="Raster" unit="m" value={settings.grid} min={0.01} onChange={v => s().updateSettings({ grid: Math.max(0.01, v) })} />
                    <label className="field check">
                        <input type="checkbox" checked={settings.snap} onChange={e => s().updateSettings({ snap: e.target.checked })} />
                        <span>Fangen (Shift hält es temporär aus)</span>
                    </label>
                    </Section>
                    <ViewSettingsField />
                    <HitAreaField />
                </>
            )}
        </div>
    );
}

/** How big the click area around (small) objects is, in 2D and 3D. */
function HitAreaField() {
    const hitArea = usePrefs(st => st.hitArea);
    const quality = useQuality(st => st.quality);
    return (
        <Section id="floor.controls" icon="🖱" title="Bedienung & Grafik" summary={`Klickfläche ${HIT_AREAS[hitArea].label} · Grafik ${QUALITY_LABELS[quality]}`}>
            <label className="field">
                <span>Klickfläche Objekte</span>
                <select value={hitArea} onChange={e => setHitArea(e.target.value as HitArea)}>
                    {(Object.keys(HIT_AREAS) as HitArea[]).map(k => (
                        <option key={k} value={k}>
                            {HIT_AREAS[k].label}
                        </option>
                    ))}
                </select>
            </label>
            <div className="hint-small">Vergrößert den Bereich, in dem ein Klick ein Objekt trifft – hilfreich bei kleinen Objekten wie Spots oder Sensoren. Gilt für Grundriss und 3D.</div>
            <QualityField />
        </Section>
    );
}

/** Graphics quality of this device (phones and tablets: economical by default). */
export function QualityField() {
    const quality = useQuality(st => st.quality);
    const level = resolveQuality(quality);
    return (
        <>
            <label className="field">
                <span>Grafikqualität</span>
                <select value={quality} onChange={e => setQuality(e.target.value as Quality)}>
                    {(Object.keys(QUALITY_LABELS) as Quality[]).map(k => (
                        <option key={k} value={k}>
                            {QUALITY_LABELS[k]}
                            {k === 'auto' ? ` (${level === 'low' ? 'sparsam' : 'hoch'})` : ''}
                        </option>
                    ))}
                </select>
            </label>
            <div className="hint-small">
                Sparsam: geringere Auflösung, einfachere Schatten, bis zu {QUALITY.low.lights} statt {QUALITY.high.lights} gleichzeitig leuchtende Lampen (die nächstgelegenen;
                alle anderen glühen weiter), weniger Regen/Schnee. Gilt nur für dieses Gerät.
            </div>
        </>
    );
}

function ObjectProps({ id }: { id: string }) {
    const floor = useEditor(activeFloor);
    const project = useEditor(s => s.project);
    const s = useEditor.getState;
    const o = floor.objects[id];
    const asset = findAsset(project, o.assetId);
    const up = (patch: Parameters<ReturnType<typeof s>['updateObject']>[1]) => s().updateObject(id, patch);
    const deg = Math.round((o.rotation * 180) / Math.PI);
    const dims = asset ? asset.size.map((v, i) => v * o.scale[i]) : [0, 0, 0];
    const stair = isStairId(o.assetId);
    const proportional = useEditor(st => st.settings.proportional);
    const setProportional = (v: boolean) => s().updateSettings({ proportional: v });
    /** the common factor when all axes are scaled alike (else the mean) */
    const uniform = (o.scale[0] + o.scale[1] + o.scale[2]) / 3;
    const setDim = (axis: number, value: number) => {
        if (!asset || !(value > 0)) return;
        const scale = [...o.scale] as [number, number, number];
        if (proportional) {
            // keep the proportions: every axis changes by the same factor
            const f = value / asset.size[axis] / o.scale[axis];
            up({ scale: scale.map(v => v * f) as [number, number, number] });
            return;
        }
        scale[axis] = value / asset.size[axis];
        up({ scale });
    };
    const scaleBy = (f: number) => up({ scale: o.scale.map(v => v * f) as [number, number, number] });
    const setUniform = (target: number) => scaleBy(target / uniform);
    return (
        <>
            <PanelTitle icon={stair ? '🪜' : isShapeId(o.assetId) ? (parseShapeId(o.assetId)?.kind === 'house' ? '🏘' : '✎') : '📦'}>{o.name || asset?.name || 'Objekt'}</PanelTitle>
            <div className="info">{asset ? `${asset.name} · ${MOUNT_LABELS[asset.mount]}` : 'Modell fehlt'}</div>
            <Section id="object.main" icon="📍" title="Name & Lage" summary={`${de(o.x)} / ${de(o.y)} m${o.elevation ? ` · ${de(o.elevation)} m hoch` : ''} · ${deg}°`} defaultOpen>
            <label className="field">
                <span>Name</span>
                <input value={o.name ?? ''} placeholder={asset?.name} onChange={e => up({ name: e.target.value || undefined })} />
            </label>
            <NumberField label="X" unit="m" value={o.x} onChange={v => up({ x: v })} />
            <NumberField label="Y" unit="m" value={o.y} onChange={v => up({ y: v })} />
            <NumberField label="Höhe über Boden" unit="m" value={o.elevation} min={0} onChange={v => up({ elevation: Math.max(0, v) })} />
            <NumberField label="Drehung" unit="°" step={5} value={deg} onChange={v => up({ rotation: (v * Math.PI) / 180 })} />
            <div className="row">
                <button onClick={() => s().rotateSelection(90)} title="R">↺ 90°</button>
                <button onClick={() => s().rotateSelection(-90)}>↻ 90°</button>
                {!isStairId(o.assetId) && (
                    <button className={o.mirror ? 'active' : ''} onClick={() => up({ mirror: !o.mirror || undefined })} title="Links/rechts spiegeln (M)">
                        ⇋ Spiegeln
                    </button>
                )}
            </div>
            </Section>
            {stair && <StairProps id={id} />}
            {isShapeId(o.assetId) && <ShapeProps id={id} />}
            {!stair && (
                <Section id="object.behaviors" icon="⚙" title="Verhalten (ioBroker)" summary={o.behaviors?.length ? `${o.behaviors.length} Verhalten` : 'keine'} defaultOpen>
                    <BehaviorList behaviors={o.behaviors ?? []} onChange={behaviors => up({ behaviors })} />
                </Section>
            )}
            <ObjectColors id={id} />
            <ObjectTextures id={id} />
            {!stair && (
                <Section id="object.size" icon="📐" title="Größe" summary={`${dims.map(v => de(v)).join(' × ')} m`}>
                    <label className="field check">
                        <input type="checkbox" checked={proportional} onChange={e => setProportional(e.target.checked)} />
                        <span>🔗 Proportional (Seitenverhältnis beibehalten)</span>
                    </label>
                    {(['Breite', 'Höhe', 'Tiefe'] as const).map((label, i) => (
                        <NumberField key={label} label={label} unit="m" value={dims[i]} min={0.01} onChange={v => setDim(i, v)} />
                    ))}
                    {proportional && (
                        <NumberField label="Größe" unit="%" step={5} value={Math.round(uniform * 100)} min={1} onChange={v => v > 0 && setUniform(v / 100)} />
                    )}
                    <div className="row">
                        {[0.5, 0.75, 1.25, 1.5].map(f => (
                            <button key={f} onClick={() => scaleBy(f)} title="Alle Maße gleichmäßig">
                                {f < 1 ? '−' : '+'}
                                {Math.round(Math.abs(f - 1) * 100)} %
                            </button>
                        ))}
                    </div>
                    <button disabled={o.scale.every(v => v === 1)} onClick={() => up({ scale: [1, 1, 1] })}>
                        Originalgröße
                    </button>
                </Section>
            )}
            <GizmoModes />
            <div className="row">
                <button onClick={() => s().setObjectsHidden([id], true)} title="Ausblenden (H) – „Alle einblenden“ oben holt es zurück">
                    👁 Ausblenden
                </button>
            </div>
            <div className="row">
                <button onClick={() => s().duplicateObject(id)} title="Strg+D">Duplizieren</button>
                <button className="danger" onClick={() => s().deleteSelection()}>Löschen</button>
            </div>
        </>
    );
}

/** A sketched object: what it is, how high, the rim and its filling. */
function ShapeProps({ id }: { id: string }) {
    const floor = useEditor(activeFloor);
    const s = useEditor.getState;
    const o = floor.objects[id];
    const p = parseShapeId(o.assetId);
    if (!p) return null;
    const set = (patch: Partial<ShapeParams>) => s().updateObject(id, { assetId: shapeAssetId({ ...p, ...patch }) });
    const h = p.h * o.scale[1];
    const house = p.kind === 'house';
    const summary = house
        ? `${HOUSE_ROOFS[p.roof ?? 'gable']} · ${de(shapeTop(p) * o.scale[1], 1)} m hoch`
        : `${SHAPE_KINDS[p.kind].label} · ${de(h)} m hoch`;
    return (
        <Section id="object.shape" icon={house ? '🏘' : '✎'} title={house ? 'Haus' : 'Skizze'} summary={summary} defaultOpen>
            <label className="field">
                <span>Art</span>
                <select
                    value={p.kind}
                    onChange={e => {
                        const kind = e.target.value as ShapeKind;
                        if (kind === 'frame') set({ kind, t: p.t ?? 0.12, fill: p.fill ?? 0.08 });
                        else if (kind === 'house') set({ kind, roof: p.roof ?? 'gable', pitch: p.pitch ?? 35, h: Math.max(p.h, 2.5) });
                        else set({ kind });
                    }}
                >
                    {(Object.keys(SHAPE_KINDS) as ShapeKind[]).map(k => (
                        <option key={k} value={k}>
                            {SHAPE_KINDS[k].label}
                        </option>
                    ))}
                </select>
            </label>
            <div className="hint-small">{SHAPE_KINDS[p.kind].hint}</div>
            <NumberField label={house ? 'Traufhöhe' : 'Höhe'} unit="m" step={house ? 0.1 : 0.05} min={0.01} value={h} onChange={v => v > 0 && set({ h: v / o.scale[1] })} />
            {house && (
                <>
                    <div className="field">
                        <span>Geschosse</span>
                        <span className="row tight">
                            {[1, 2, 3].map(n => (
                                <button key={n} className={Math.abs(h - n * 2.9) < 0.01 ? 'active' : ''} onClick={() => set({ h: (n * 2.9) / o.scale[1] })} title={`Traufhöhe ${de(n * 2.9, 1)} m`}>
                                    {n}
                                </button>
                            ))}
                        </span>
                    </div>
                    <label className="field">
                        <span>Dach</span>
                        <select value={p.roof ?? 'gable'} onChange={e => set({ roof: e.target.value as HouseRoof })}>
                            {(Object.keys(HOUSE_ROOFS) as HouseRoof[]).map(r => (
                                <option key={r} value={r}>
                                    {HOUSE_ROOFS[r]}
                                </option>
                            ))}
                        </select>
                    </label>
                    {p.roof !== 'flat' && (
                        <>
                            <NumberField label="Dachneigung" unit="°" step={5} min={5} value={p.pitch ?? 35} onChange={v => set({ pitch: Math.min(60, Math.max(5, v)) })} />
                            <button onClick={() => set({ turn: !p.turn || undefined })}>⟲ First drehen</button>
                        </>
                    )}
                </>
            )}
            {p.kind === 'frame' && (
                <>
                    <NumberField label="Randstärke" unit="m" step={0.01} min={0.02} value={p.t ?? 0.12} onChange={v => v > 0 && set({ t: v })} />
                    <label className="field check">
                        <input type="checkbox" checked={p.fill !== undefined} onChange={e => set({ fill: e.target.checked ? 0.08 : undefined })} />
                        <span>Gefüllt (Erde, Wasser, Sand)</span>
                    </label>
                    {p.fill !== undefined && (
                        <NumberField label="Füllung unter dem Rand" unit="m" step={0.01} min={0} value={p.fill} onChange={v => set({ fill: Math.max(0, Math.min(v, h)) })} />
                    )}
                </>
            )}
            <div className="hint-small">
                {house
                    ? 'Das Dach liegt über dem umgebenden Rechteck des Grundrisses; Fassade und Dachfarbe unter „Farben“.'
                    : 'Die Form zeichnest du im 2D-Plan mit dem Werkzeug „Skizze“ (S); Farben unter „Farben“.'}
            </div>
        </Section>
    );
}

function BackgroundProps() {
    const floor = useEditor(activeFloor);
    const s = useEditor.getState;
    const bg = floor.background!;
    const up = (patch: Partial<typeof bg>) => s().updateFloor(floor.id, { background: { ...bg, ...patch } });
    return (
        <>
            <label className="field check">
                <input type="checkbox" checked={bg.visible} onChange={e => up({ visible: e.target.checked })} />
                <span>Anzeigen</span>
            </label>
            <label className="field">
                <span>Deckkraft</span>
                <input type="range" min={0.05} max={1} step={0.05} value={bg.opacity} onChange={e => up({ opacity: parseFloat(e.target.value) })} />
            </label>
            <div className="info">Breite im Plan: {(bg.pxWidth * bg.scale).toFixed(2).replace('.', ',')} m</div>
            <div className="row">
                <button onClick={() => s().setTool('calibrate')}>Maßstab kalibrieren</button>
                <button onClick={() => s().setTool('background')}>Verschieben</button>
            </div>
            <WallDetection calibrated={!!bg.calibrated} />
            <button className="danger" onClick={() => s().updateFloor(floor.id, { background: undefined })}>Vorlage entfernen</button>
        </>
    );
}

function WallDetection({ calibrated }: { calibrated: boolean }) {
    const busy = useWallProposals(s => s.busy);
    const count = useWallProposals(s => s.proposals.length);
    const error = useWallProposals(s => s.error);
    return (
        <>
            <button onClick={() => void detectFromTemplate()} disabled={busy}>
                {busy ? 'Erkenne Wände …' : '🧱 Wände erkennen'}
            </button>
            <div className="hint-small">
                {calibrated
                    ? 'Sucht gerade Wände (schraffiert, gefüllt oder als Doppellinie) samt Fenstern im Bild. Das Ergebnis erscheint als Vorschlag im Grundriss.'
                    : 'Bitte zuerst den Maßstab kalibrieren – die Erkennung braucht ihn, um Wände von Text und Maßlinien zu unterscheiden.'}
                {count > 0 && ` ${count} Wände erkannt – im Grundriss prüfen und übernehmen.`}
                {error && ` ${error}`}
            </div>
        </>
    );
}

/** Colours of the two sides of a wall, labelled with the room on that side (or "außen"). */
function WallColors({ wallId }: { wallId: string }) {
    const floor = useEditor(activeFloor);
    const style = projectStyle(useEditor(s => s.project));
    const sides = useMemo(() => {
        const frames = computeWallGeometry(floor).frames;
        return wallSideRooms(frames, detectRooms(floor))[wallId];
    }, [floor, wallId]);
    const w = floor.walls[wallId];
    if (!w || !sides) return null;
    const s = useEditor.getState;
    const label = (room: typeof sides.left) => (room ? `Seite ${room.meta?.name ?? 'Raum'}` : 'Außenseite');
    const side = (key: 'colorLeft' | 'colorRight', room: typeof sides.left) => (
        <ColorField
            label={label(room)}
            value={w[key]}
            fallback={room ? style.wallInterior : style.wallExterior}
            swatches={SWATCHES.wall}
            onChange={c => s().updateWall(wallId, { [key]: c })}
        />
    );
    return (
        <>
            {side('colorLeft', sides.left)}
            {side('colorRight', sides.right)}
        </>
    );
}

/** Colours of the model's materials, grouped by material name. */
function ObjectColors({ id }: { id: string }) {
    const floor = useEditor(activeFloor);
    const o = floor.objects[id];
    const [materials, setMaterials] = useState<ModelMaterial[] | null>(null);
    useEffect(() => {
        let alive = true;
        setMaterials(null);
        void loadAsset(o.assetId).then(proto => alive && setMaterials(proto ? listMaterials(proto) : []));
        return () => {
            alive = false;
        };
    }, [o.assetId]);
    if (!materials?.length) return null;

    // materials with the same name (e.g. the four handles of a wardrobe) are coloured together
    const groups = new Map<string, ModelMaterial[]>();
    for (const m of materials) groups.set(m.name, [...(groups.get(m.name) ?? []), m]);
    const set = (list: ModelMaterial[], color: string | undefined) => {
        const materialColors = { ...(o.materialColors ?? {}) };
        for (const m of list) {
            if (color) materialColors[m.index] = color;
            else delete materialColors[m.index];
        }
        useEditor.getState().updateObject(id, { materialColors: Object.keys(materialColors).length ? materialColors : undefined });
    };
    const custom = Object.keys(o.materialColors ?? {}).length;
    return (
        <Section id="object.colors" icon="🎨" title="Farben" summary={`${groups.size} ${groups.size === 1 ? 'Material' : 'Materialien'}${custom ? ` · ${custom} angepasst` : ''}`}>
            {[...groups].map(([name, list]) => (
                <ColorField
                    key={name}
                    label={name}
                    value={o.materialColors?.[list[0].index]}
                    fallback={list[0].color}
                    onChange={c => set(list, c)}
                />
            ))}
            {o.materialColors && (
                <button className="small" onClick={() => useEditor.getState().updateObject(id, { materialColors: undefined })}>
                    Alle Farben zurücksetzen
                </button>
            )}
        </Section>
    );
}

/** Hook: the model's materials (null while loading). */
function useModelMaterials(assetId: string) {
    const [materials, setMaterials] = useState<ModelMaterial[] | null>(null);
    useEffect(() => {
        let alive = true;
        setMaterials(null);
        void loadAsset(assetId).then(proto => alive && setMaterials(proto ? listMaterials(proto) : []));
        return () => {
            alive = false;
        };
    }, [assetId]);
    return materials;
}

/** Textures of the model's materials: keep, remove or replace them (pattern or own image), repeat and turn them. */
function ObjectTextures({ id }: { id: string }) {
    const floor = useEditor(activeFloor);
    const images = useEditor(s => s.project.textures);
    const o = floor.objects[id];
    const materials = useModelMaterials(o.assetId);
    const [busy, setBusy] = useState(false);
    if (!materials?.length) return null;

    const groups = new Map<string, ModelMaterial[]>();
    for (const m of materials) groups.set(m.name, [...(groups.get(m.name) ?? []), m]);
    const own = materials.filter(m => m.texture).length;
    const changed = Object.keys(o.materialTextures ?? {}).length;
    const set = (list: ModelMaterial[], t: MaterialTexture | undefined) =>
        useEditor.getState().setMaterialTexture(
            id,
            list.map(m => m.index),
            t && !isDefaultTexture(t) ? t : undefined,
        );
    const upload = (list: ModelMaterial[], current: MaterialTexture) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.onchange = async () => {
            const file = input.files?.[0];
            if (!file) return;
            setBusy(true);
            try {
                const img = await imageFileToTexture(file);
                const st = useEditor.getState();
                st.beginGesture();
                const tid = st.addTexture(img);
                set(list, { ...current, src: `img:${tid}` });
                st.endGesture();
            } catch (e) {
                alert(e instanceof Error ? e.message : String(e));
            } finally {
                setBusy(false);
            }
        };
        input.click();
    };

    return (
        <Section
            id="object.textures"
            icon="🧱"
            title="Texturen"
            summary={`${own ? `${own} im Modell` : 'keine im Modell'}${changed ? ` · ${changed} angepasst` : ''}`}
        >
            {[...groups].map(([name, list]) => {
                const m = list[0];
                const t = o.materialTextures?.[m.index] ?? {};
                const img = imageId(t.src);
                const color = o.materialColors?.[m.index] ?? m.color;
                const preview =
                    t.src === 'none' ? null
                    : isPattern(t.src) ? (surfaceTexture(t.src, color)?.texture.image as HTMLCanvasElement | undefined)?.toDataURL() ?? null
                    : img ? (images?.[img]?.src ?? null)
                    : textureThumb(m.texture);
                const value = t.src ?? (m.texture ? '' : 'none');
                const active = value !== 'none';
                return (
                    <div key={name} className="texture-field">
                        <div className="texture-head">
                            <span className="texture-thumb" style={preview ? { backgroundImage: `url(${preview})` } : { background: color }} />
                            <span className="texture-name" title={name}>{name}</span>
                        </div>
                        <select
                            value={value}
                            disabled={busy}
                            onChange={e => {
                                const v = e.target.value;
                                if (v === 'upload') upload(list, t);
                                else set(list, { ...t, src: v === '' ? undefined : v === 'none' && !m.texture ? undefined : v });
                            }}
                        >
                            {m.texture && <option value="">Textur des Modells</option>}
                            <option value="none">{m.texture ? 'Ohne Textur (nur Farbe)' : 'Keine Textur'}</option>
                            <optgroup label="Muster (in der Farbe des Materials)">
                                {Object.entries(TEXTURE_PATTERNS).map(([k, label]) => (
                                    <option key={k} value={k}>
                                        {label}
                                    </option>
                                ))}
                            </optgroup>
                            {images && Object.keys(images).length > 0 && (
                                <optgroup label="Eigene Bilder">
                                    {Object.values(images).map(im => (
                                        <option key={im.id} value={`img:${im.id}`}>
                                            {im.name}
                                        </option>
                                    ))}
                                </optgroup>
                            )}
                            <option value="upload">{busy ? 'Bild wird geladen …' : 'Bild hochladen …'}</option>
                        </select>
                        {active && (
                            <>
                                <NumberField label="Kachelung" value={t.repeat ?? 1} step={0.1} min={0.05} unit="×" onChange={v => set(list, { ...t, repeat: v > 0 ? v : 1 })} />
                                <NumberField label="Drehung" value={t.rotate ?? 0} step={15} unit="°" onChange={v => set(list, { ...t, rotate: ((v % 360) + 360) % 360 || undefined })} />
                                <label className="field check" title="Ignoriert die Abwicklung des Modells und legt die Textur auf jeder Seite gleich groß auf (1 Kachel ≈ 1 m bzw. Mustergröße)">
                                    <input type="checkbox" checked={!!t.project} onChange={e => set(list, { ...t, project: e.target.checked || undefined })} />
                                    <span>Gleichmäßig auflegen (in Metern)</span>
                                </label>
                            </>
                        )}
                    </div>
                );
            })}
            {o.materialTextures && (
                <button className="small" onClick={() => set(materials, undefined)}>
                    Alle Texturen zurücksetzen
                </button>
            )}
        </Section>
    );
}

/** Typical colour per surface, used when the surface of a room or area is changed. */
const SURFACE_COLORS: Record<string, string | undefined> = {
    wood: '#a8754a',
    tiles: '#d9d2c7',
    stone: '#b8b4ad',
    carpet: '#7d8a99',
    paving: '#a39e94',
    gravel: '#c9bfa8',
    grass: '#6f9e4f',
    snow: '#f4f6f8',
    plain: undefined,
};

/** Surfaces for garden areas. */
const OUTDOOR_MATERIALS: Record<string, string> = {
    paving: 'Pflaster',
    wood: 'Holzterrasse',
    stone: 'Natursteinplatten',
    tiles: 'Terrassenfliesen',
    gravel: 'Kies',
    grass: 'Rasen',
    plain: 'Einfarbig',
};

/** Storey a stair from this floor leads to: the next one up (gardens do not count). */
function storeyAbove(project: ReturnType<typeof useEditor.getState>['project'], floorId: string) {
    const el = floorElevations(project);
    const i = project.floors.findIndex(f => f.id === floorId);
    let best = -1;
    project.floors.forEach((f, k) => {
        if (k === i || f.kind === 'outdoor' || el[k] <= el[i] + 0.5) return;
        if (best < 0 || el[k] < el[best]) best = k;
    });
    return best >= 0 ? { floor: project.floors[best], height: el[best] - el[i] } : null;
}

/** Adds a stair (or loft ladder) to the active storey, leading up to the next storey. */
function StairAdd() {
    const project = useEditor(s => s.project);
    const floor = useEditor(activeFloor);
    const s = useEditor.getState;
    const above = storeyAbove(project, floor.id);
    const add = (type: StairType) => {
        const height = above?.height ?? floor.height + floor.slab;
        const xs = Object.values(floor.nodes).map(n => n.x);
        const ys = Object.values(floor.nodes).map(n => n.y);
        const cx = xs.length ? (Math.min(...xs) + Math.max(...xs)) / 2 : 0;
        const cy = ys.length ? (Math.min(...ys) + Math.max(...ys)) / 2 : 0;
        const id = s().addObject({ assetId: stairAssetId(defaultStair(type, height)), x: cx, y: cy, elevation: 0, rotation: 0, scale: [1, 1, 1] });
        s().select({ kind: 'object', id });
    };
    if (floor.kind === 'outdoor') return null;
    return (
        <Section id="floor.stairs" icon="🪜" title="Treppe hinzufügen" summary={above ? `ins ${above.floor.name}` : 'kein Stockwerk darüber'}>
            <div className="row">
                <button onClick={() => add('straight')} disabled={!above} title={above ? `Treppe ins ${above.floor.name}` : 'Kein Stockwerk darüber'}>
                    + Treppe
                </button>
                <button onClick={() => add('loft')} disabled={!above} title={above ? `Bodentreppe ins ${above.floor.name}` : 'Kein Stockwerk darüber'}>
                    + Dachbodentreppe
                </button>
            </div>
            <div className="hint-small">
                {above
                    ? `Führt ins ${above.floor.name}; dort entsteht automatisch die Deckenöffnung. Art, Stufen und Maße in den Eigenschaften der Treppe.`
                    : 'Zuerst ein Stockwerk oder einen Dachboden darüber anlegen.'}
            </div>
        </Section>
    );
}

/** How objects are moved in the 3D view. */
function GizmoModes() {
    const gizmo = useEditor(st => st.gizmo);
    const proportional = useEditor(st => st.settings.proportional);
    const s = useEditor.getState;
    const modes = { none: 'Box', translate: 'Pfeile', rotate: 'Drehen', free: 'Frei ziehen' } as Record<string, string>;
    return (
        <Section id="object.gizmo" icon="✥" title="In 3D bewegen" summary={`${modes[gizmo] ?? gizmo}${proportional ? ' · proportional' : ''}`}>
            <div className="row">
                <button className={gizmo === 'none' ? 'active' : ''} onClick={() => useEditor.setState({ gizmo: 'none' })} title="Markieren und an der Box ziehen: Ecken/Kanten = Größe, oben = Höhe, Pfeil = anheben">
                    ⬚ Box
                </button>
                <button className={gizmo === 'translate' ? 'active' : ''} onClick={() => s().setGizmo('translate')} title="Pfeile zum Verschieben (auch in der Höhe)">
                    ✥ Pfeile
                </button>
                <button className={gizmo === 'rotate' ? 'active' : ''} onClick={() => s().setGizmo('rotate')} title="Ring zum Drehen">
                    ⟳ Drehen
                </button>
                <button className={gizmo === 'free' ? 'active' : ''} onClick={() => s().setGizmo('free')} title="Objekte mit der Maus frei über den Boden ziehen (G)">
                    ✋ Frei ziehen
                </button>
            </div>
            {gizmo === 'free' && <div className="hint-small">Objekt in der 3D-Ansicht anfassen und ziehen – markierte Objekte wandern gemeinsam. Umschalt beim Ziehen: ohne Raster.</div>}
            {(gizmo === 'none' || gizmo === 'free') && (
                <div className="hint-small">
                    Box in 3D: weiße Ecken = Breite und Tiefe, schwarze Kanten = eine Richtung, weiß oben = Höhe, schwarzer Pfeil = anheben. Die gegenüberliegende Seite
                    bleibt stehen.
                </div>
            )}
            <label className="field check">
                <input type="checkbox" checked={proportional} onChange={e => s().updateSettings({ proportional: e.target.checked })} />
                <span>🔗 Proportional (Seitenverhältnis beibehalten)</span>
            </label>
        </Section>
    );
}

/** Several objects selected (Shift/Ctrl+click): colour, move, hide, delete together. */
function MultiObjectProps() {
    const project = useEditor(st => st.project);
    const floor = useEditor(activeFloor);
    const ids = useEditor(useShallow(st => selectedObjectIds(st)));
    const s = useEditor.getState;
    const objects = ids.map(id => floor.objects[id]).filter(Boolean);
    const [materials, setMaterials] = useState<Record<string, ModelMaterial[]> | null>(null);
    const assetKey = [...new Set(objects.map(o => o.assetId))].sort().join('|');
    useEffect(() => {
        let alive = true;
        const assetIds = assetKey.split('|').filter(Boolean);
        void Promise.all(assetIds.map(a => loadAsset(a).then(p => [a, p ? listMaterials(p) : []] as const))).then(list => alive && setMaterials(Object.fromEntries(list)));
        return () => {
            alive = false;
        };
    }, [assetKey]);

    // material names shared by the selected objects (e.g. "Holz" of a table and its chairs)
    const names = new Map<string, number>();
    for (const o of objects) for (const n of new Set((materials?.[o.assetId] ?? []).map(m => m.name))) names.set(n, (names.get(n) ?? 0) + 1);
    const paint = (color: string | undefined, onlyName?: string) =>
        s().editFloor(f => {
            for (const id of ids) {
                const o = f.objects[id];
                const mats = materials?.[o?.assetId ?? ''] ?? [];
                if (!o) continue;
                const mc = { ...(o.materialColors ?? {}) };
                for (const m of mats) {
                    if (onlyName !== undefined && m.name !== onlyName) continue;
                    if (color) mc[m.index] = color;
                    else delete mc[m.index];
                }
                o.materialColors = Object.keys(mc).length ? mc : undefined;
            }
        });
    const first = objects[0];
    const firstColor = (name?: string) => {
        const m = (materials?.[first?.assetId ?? ''] ?? []).find(x => name === undefined || x.name === name);
        return m ? (first.materialColors?.[m.index] ?? m.color) : '#cccccc';
    };
    return (
        <>
            <PanelTitle icon="▦">{objects.length} Objekte ausgewählt</PanelTitle>
            <div className="hint-small">
                {objects.map(o => o.name ?? findAsset(project, o.assetId)?.name ?? 'Objekt').join(', ')}
                <br />
                Umschalt/Strg+Klick fügt hinzu oder entfernt. Ziehen verschiebt alle gemeinsam.
            </div>
            <div className="row">
                <button onClick={() => s().rotateSelection(90)} title="Jedes um 90° drehen (R)">↺ 90°</button>
                <button onClick={() => s().rotateSelection(-90)}>↻ 90°</button>
                <button onClick={() => s().editFloor(f => ids.forEach(id => f.objects[id] && (f.objects[id].mirror = !f.objects[id].mirror || undefined)))} title="Jedes spiegeln (M)">
                    ⇋ Spiegeln
                </button>
            </div>
            <Section id="multi.color" icon="🎨" title="Farbe für alle" summary={materials ? `${[...names].filter(([, c]) => c > 1).length} gemeinsame Materialien` : 'lädt …'} defaultOpen>
            {materials ? (
                <>
                    <ColorField label="Gesamtes Objekt" value={undefined} fallback={firstColor()} swatches={SWATCHES.floor} onChange={c => paint(c)} />
                    {[...names]
                        .filter(([, count]) => count > 1)
                        .map(([name, count]) => (
                            <ColorField key={name} label={`${name} (${count}×)`} value={undefined} fallback={firstColor(name)} onChange={c => paint(c, name)} />
                        ))}
                    <button className="small" onClick={() => paint(undefined)}>
                        Farben aller zurücksetzen
                    </button>
                </>
            ) : (
                <div className="hint-small">Lade Materialien …</div>
            )}
            </Section>
            <GizmoModes />
            <div className="row">
                <button onClick={() => s().setObjectsHidden(ids, true)} title="Alle ausgewählten ausblenden (H)">
                    👁 Ausblenden
                </button>
                <button onClick={() => s().select(null)}>Auswahl aufheben</button>
                <button className="danger" onClick={() => s().deleteSelection()}>
                    Löschen
                </button>
            </div>
        </>
    );
}

/** Parameters of a selected stair. */
function StairProps({ id }: { id: string }) {
    const project = useEditor(st => st.project);
    const floor = useEditor(activeFloor);
    const s = useEditor.getState;
    const o = floor.objects[id];
    const p = parseStairId(o.assetId)!;
    const set = (patch: Partial<StairParams>) => s().updateObject(id, { assetId: stairAssetId({ ...p, ...patch }) });
    const above = storeyAbove(project, floor.id);
    const rise = p.height / p.steps;
    const cm = (m: number) => `${(m * 100).toLocaleString('de-DE', { maximumFractionDigits: 1 })} cm`;
    const pace = 2 * rise + p.going;
    return (
        <Section id="object.stair" icon="🪜" title={p.type === 'loft' ? 'Dachbodentreppe' : 'Treppe'} summary={`${STAIR_TYPES[p.type]} · ${p.steps} Steigungen`} defaultOpen>
            <label className="field">
                <span>Art</span>
                <select
                    value={p.type}
                    onChange={e => {
                        const type = e.target.value as StairType;
                        const d = defaultStair(type, p.height);
                        set({ type, width: d.width, going: d.going, steps: d.steps, railing: type === 'loft' ? 'none' : p.railing });
                    }}
                >
                    {(Object.keys(STAIR_TYPES) as StairType[]).map(t => (
                        <option key={t} value={t}>
                            {STAIR_TYPES[t]}
                        </option>
                    ))}
                </select>
            </label>
            <NumberField label="Höhe (Geschoss)" unit="m" value={p.height} min={0.5} onChange={v => set({ height: Math.max(0.5, v) })} />
            {above && Math.abs(above.height - p.height) > 0.005 && (
                <button onClick={() => set({ height: above.height, steps: defaultSteps(above.height, p.type) })}>An Geschosshöhe anpassen ({above.height.toFixed(2).replace('.', ',')} m)</button>
            )}
            <NumberField label="Steigungen" value={p.steps} min={3} onChange={v => set({ steps: Math.max(3, Math.min(40, Math.round(v))) })} />
            <NumberField label={p.type === 'spiral' ? 'Stufenlänge' : 'Laufbreite'} unit="m" value={p.width} min={0.4} onChange={v => set({ width: Math.max(0.4, v) })} />
            {p.type !== 'spiral' && p.type !== 'loft' && (
                <NumberField label="Auftritt" unit="m" value={p.going} min={0.15} onChange={v => set({ going: Math.max(0.15, Math.min(0.4, v)) })} />
            )}
            {p.type !== 'loft' && (
                <label className="field">
                    <span>Geländer</span>
                    <select value={p.railing} onChange={e => set({ railing: e.target.value as Railing })}>
                        {(Object.keys(RAILINGS) as Railing[]).map(r => (
                            <option key={r} value={r}>
                                {RAILINGS[r]}
                            </option>
                        ))}
                    </select>
                </label>
            )}
            <div className="hint-small">
                Steigung {cm(rise)}
                {p.type !== 'loft' && p.type !== 'spiral' && ` · Auftritt ${cm(p.going)} · Schrittmaß ${cm(pace)}`}
                {p.type !== 'loft' && p.type !== 'spiral' && (pace < 0.59 || pace > 0.65) && ' – bequem sind 59–65 cm (2 Steigungen + 1 Auftritt)'}
                {p.type !== 'loft' && rise > 0.21 && ' – die Steigung ist sehr steil'}
            </div>
        </Section>
    );
}

const ROOF_COLORS = ['#8e4636', '#a8553a', '#5c3b30', '#3f4247', '#5f6670', '#7d8a99', '#4f6b4a'];

/** Roof of the active storey. */
function RoofProps() {
    const floor = useEditor(activeFloor);
    const s = useEditor.getState;
    const roof = floor.roof;
    const set = (patch: Partial<Roof> | null) => s().updateFloor(floor.id, { roof: patch === null ? undefined : { ...(roof ?? DEFAULT_ROOF), ...patch } });
    const frame = useMemo(() => (roof ? roofFrame(floor) : null), [floor, roof]);
    return (
        <RoofFields roof={roof} set={set} frame={frame} features>
            <div className="hint-small">
                Außenwände wachsen bis unters Dach (Giebel), Innenwände werden an der Schräge abgeschnitten. Für einen Dachboden ein eigenes Geschoss mit niedriger Raumhöhe (Kniestock) anlegen.
            </div>
        </RoofFields>
    );
}

/** Roof on a single room: a garden shed, a garage, a carport, an annex. */
/** Comfort ranges of a room for the traffic lights: a kind of room (or automatic by the name) or own values. */
function ComfortFields({ anchor, meta }: { anchor: Vec2; meta: RoomMeta | undefined }) {
    const comfort = meta?.comfort;
    const temp = comfortTemp(meta);
    const hum = comfortHumidity(meta);
    const auto = tempPresetFor(meta?.name);
    const preset = comfort?.temp ? TEMP_PRESETS.find(p => p.range[0] === comfort.temp![0] && p.range[1] === comfort.temp![1]) : undefined;
    const set = (patch: Partial<NonNullable<RoomMeta['comfort']>>) => {
        const next = { ...comfort, ...patch };
        if (!next.temp) delete next.temp;
        if (!next.humidity) delete next.humidity;
        useEditor.getState().updateRoom(anchor, { comfort: next.temp || next.humidity ? next : undefined });
    };
    const range = (label: string, unit: string, value: [number, number], step: number, onChange: (r: [number, number]) => void) => (
        <div className="field comfort-range">
            <span>{label}</span>
            <input
                type="number"
                step={step}
                value={value[0]}
                onChange={e => {
                    const v = parseFloat(e.target.value);
                    if (Number.isFinite(v)) onChange([v, Math.max(v, value[1])]);
                }}
            />
            <span className="unit">bis</span>
            <input
                type="number"
                step={step}
                value={value[1]}
                onChange={e => {
                    const v = parseFloat(e.target.value);
                    if (Number.isFinite(v)) onChange([Math.min(value[0], v), v]);
                }}
            />
            <span className="unit">{unit}</span>
        </div>
    );
    return (
        <>
            <label className="field comfort-select">
                <span>Wohlfühlbereich (Ampel)</span>
                <select
                    value={!comfort?.temp ? '' : preset ? preset.name : 'custom'}
                    onChange={e => {
                        const p = TEMP_PRESETS.find(x => x.name === e.target.value);
                        if (e.target.value === '') set({ temp: undefined, humidity: undefined });
                        else if (p) set({ temp: [...p.range] });
                    }}
                >
                    <option value="">
                        Automatisch ({auto.name}, {auto.range[0]}–{auto.range[1]} °C)
                    </option>
                    {TEMP_PRESETS.map(p => (
                        <option key={p.name} value={p.name}>
                            {p.name} ({p.range[0]}–{p.range[1]} °C)
                        </option>
                    ))}
                    {comfort?.temp && !preset && <option value="custom">Eigener Bereich</option>}
                </select>
            </label>
            {range('Temperatur', '°C', temp, 0.5, temp => set({ temp }))}
            {range('Luftfeuchte', '%', hum, 5, humidity => set({ humidity }))}
        </>
    );
}

/** The menu that opens when the room label is tapped in the view (designed like an object menu). */
function RoomMenuProps({ anchor, name }: { anchor: Vec2; name: string }) {
    const [open, setOpen] = useState(false);
    const floor = useEditor(activeFloor);
    const meta = useMemo(() => detectRooms(floor).find(r => pointInPolygon(anchor, r.polygon))?.meta, [floor, anchor]);
    const menu: MenuDef = meta?.menu ?? { title: '', cols: 3, items: [] };
    const update = (patch: Partial<MenuDef>) => useEditor.getState().updateRoom(anchor, { menu: { ...menu, ...patch } });
    return (
        <>
            <label className="field">
                <span>Titel</span>
                <input value={menu.title} placeholder={name} onChange={e => update({ title: e.target.value })} />
            </label>
            <MenuIconField value={menu.icon} onChange={icon => update({ icon })} />
            <div className="hint-small">
                {menu.items.length ? `${menu.items.length} Elemente` : 'Noch leer'} · öffnet sich in der Ansicht beim Antippen des Raum-Labels ({menu.icon || '☰'}). Schalter,
                Taster, Messwerte, Regler, Thermostat, Texte und Kamerabilder.
            </div>
            <button className="primary" onClick={() => setOpen(true)}>
                ☰ Menü gestalten …
            </button>
            {menu.items.length > 0 && (
                <button className="danger" onClick={() => useEditor.getState().updateRoom(anchor, { menu: undefined })}>
                    Menü entfernen
                </button>
            )}
            {open && (
                <MenuDesigner
                    heading={`Menü: ${menu.title || name}`}
                    menu={{ ...menu, title: menu.title || name }}
                    onChange={patch => update(patch)}
                    onClose={() => setOpen(false)}
                />
            )}
        </>
    );
}

function RoomRoofProps({ anchor }: { anchor: Vec2 }) {
    const floor = useEditor(activeFloor);
    const s = useEditor.getState;
    const room = useMemo(() => detectRooms(floor).find(r => pointInPolygon(anchor, r.polygon)), [floor, anchor]);
    const roof = room?.meta?.roof;
    const set = (patch: Partial<Roof> | null) =>
        s().updateRoom(anchor, { roof: patch === null ? undefined : { ...(roof ?? { ...DEFAULT_ROOF, pitch: 30, overhang: 0.3 }), ...patch } });
    const frame = useMemo(() => roomRoofs(floor).find(r => r.roomId === room?.meta?.id)?.frame ?? null, [floor, room]);
    return (
        <RoofFields roof={roof} set={set} frame={frame}>
            <div className="hint-small">
                Ein eigenes Dach nur über diesem Raum – z. B. Gartenhaus, Garage oder Anbau. Es liegt auf den Wänden des Raums
                (Traufe = höchste Wand) und deckt das Rechteck um ihre Außenseiten; die Wände wachsen bis unters Dach.
                {roof && !frame && ' Der Raum braucht dafür echte Wände (keine Bereichsgrenzen).'}
            </div>
        </RoofFields>
    );
}

function RoofFields({
    roof,
    set,
    frame,
    features,
    children,
}: {
    roof: Roof | undefined;
    set: (patch: Partial<Roof> | null) => void;
    frame: RoofFrame | null;
    /** Roof windows, dormers and PV (storey roofs). */
    features?: boolean;
    children?: ReactNode;
}) {
    const s = useEditor.getState;
    return (
        <>
            <label className="field">
                <span>Dachform</span>
                <select value={roof?.type ?? ''} onChange={e => set(e.target.value ? { type: e.target.value as RoofType } : null)}>
                    <option value="">Kein Dach</option>
                    {(Object.keys(ROOF_TYPES) as RoofType[]).map(t => (
                        <option key={t} value={t}>
                            {ROOF_TYPES[t]}
                        </option>
                    ))}
                </select>
            </label>
            {roof && (
                <>
                    {roof.type !== 'flat' && (
                        <NumberField label="Neigung" unit="°" step={5} min={0} value={roof.pitch} onChange={v => set({ pitch: Math.min(75, Math.max(0, v)) })} />
                    )}
                    <NumberField label="Dachüberstand" unit="m" step={0.05} min={0} value={roof.overhang} onChange={v => set({ overhang: Math.max(0, v) })} />
                    {(roof.type === 'gable' || roof.type === 'shed') && (
                        <label className="field">
                            <span>First</span>
                            <select value={roof.ridge} onChange={e => set({ ridge: e.target.value as Roof['ridge'] })}>
                                <option value="auto">entlang der langen Seite</option>
                                <option value="x">waagerecht im Plan</option>
                                <option value="y">senkrecht im Plan</option>
                            </select>
                        </label>
                    )}
                    {roof.type === 'shed' && (
                        <label className="field check">
                            <input type="checkbox" checked={!!roof.flip} onChange={e => set({ flip: e.target.checked })} />
                            <span>Hohe Seite gegenüber</span>
                        </label>
                    )}
                    <ColorField label="Farbe" value={roof.color} fallback={roof.color} swatches={ROOF_COLORS} onChange={c => c && set({ color: c })} />
                    {features && (
                        <>
                            <div className="row wrap">
                                {roof.type !== 'flat' && (
                                    <>
                                        <button onClick={() => s().addRoofFeature('window')}>+ Dachfenster</button>
                                        <button onClick={() => s().addRoofFeature('dormer')}>+ Gaube</button>
                                    </>
                                )}
                                <button onClick={() => s().addRoofFeature('pv')}>+ PV-Anlage</button>
                            </div>
                            {(roof.features?.length ?? 0) > 0 && (
                                <div className="hint-small">
                                    {roof.features!.length} Dachfenster/Gauben/PV-Felder – im Grundriss anklicken zum Bearbeiten, ziehen zum Verschieben.
                                </div>
                            )}
                        </>
                    )}
                    {frame && (
                        <div className="info">
                            Firsthöhe {(roofTop(frame) - frame.base).toFixed(2).replace('.', ',')} m über den Wänden · Traufe auf {frame.base.toFixed(2).replace('.', ',')} m
                        </div>
                    )}
                    {children}
                </>
            )}
        </>
    );
}

/** A PV array: its field on the roof, the modules in it and an optional power datapoint. */
function PvProps({ f, up }: { f: RoofFeature; up: (patch: Partial<RoofFeature>) => void }) {
    const s = useEditor.getState;
    const layout = pvLayout(f);
    const g = PV_MODULE.gap;
    // resize the field to a number of modules
    const fit = (cols: number, rows: number) =>
        up({ width: Math.round((Math.max(1, cols) * (layout.mw + g) + 0.01) * 100) / 100, length: Math.round((Math.max(1, rows) * (layout.ml + g) + 0.01) * 100) / 100 });
    return (
        <>
            <PanelTitle icon="☀">PV-Anlage</PanelTitle>
            <div className="info">
                {layout.count} Module ({layout.cols} × {layout.rows}) · {layout.kwp.toFixed(2).replace('.', ',')} kWp
            </div>
            <Section id="pv.modules" icon="▦" title="Module" summary={`${layout.cols} × ${layout.rows} · ${f.landscape ? 'quer' : 'hoch'} · ${f.panelWp ?? PV_DEFAULT_WP} Wp`} defaultOpen>
            <NumberField label="Module nebeneinander" step={1} min={1} value={layout.cols} onChange={v => fit(Math.round(v), layout.rows)} />
            <NumberField label="Reihen" step={1} min={1} value={layout.rows} onChange={v => fit(layout.cols, Math.round(v))} />
            <label className="field">
                <span>Ausrichtung</span>
                <select
                    value={f.landscape ? 'landscape' : 'portrait'}
                    onChange={e => {
                        const landscape = e.target.value === 'landscape';
                        // keep the number of modules, swap their size
                        const mw = landscape ? PV_MODULE.long : PV_MODULE.short;
                        const ml = landscape ? PV_MODULE.short : PV_MODULE.long;
                        up({ landscape, width: Math.round((layout.cols * (mw + g) + 0.01) * 100) / 100, length: Math.round((layout.rows * (ml + g) + 0.01) * 100) / 100 });
                    }}
                >
                    <option value="portrait">Hochformat</option>
                    <option value="landscape">Querformat</option>
                </select>
            </label>
            <NumberField label="Leistung je Modul" unit="Wp" step={5} min={50} value={f.panelWp ?? PV_DEFAULT_WP} onChange={v => up({ panelWp: Math.max(50, Math.round(v)) })} />
            </Section>
            <Section id="pv.position" icon="📍" title="Lage" summary={`${de(f.x)} / ${de(f.y)} m`}>
                <NumberField label="X" unit="m" value={f.x} onChange={v => up({ x: v })} />
                <NumberField label="Y" unit="m" value={f.y} onChange={v => up({ y: v })} />
            </Section>
            <Section id="pv.power" icon="⚡" title="Leistung" summary={f.stateId ? 'eigener Datenpunkt' : 'Gesamtleistung'}>
            <StateIdField label="Leistung dieses Feldes (W)" value={f.stateId} roleHint="value.power" onChange={stateId => up({ stateId: stateId || undefined })} />
            <div className="hint-small">
                Optional, z. B. ein String des Wechselrichters. Ohne Datenpunkt zeigt das erste PV-Feld die Gesamtleistung aus Gestaltung → Energiefluss.
            </div>
            </Section>
            <button className="danger" onClick={() => s().deleteSelection()}>
                Löschen
            </button>
        </>
    );
}

/** A roof window, dormer or PV array. */
function RoofFeatureProps({ id }: { id: string }) {
    const floor = useEditor(activeFloor);
    const s = useEditor.getState;
    const f = floor.roof?.features?.find(x => x.id === id);
    if (!f) return null;
    const up = (patch: Parameters<ReturnType<typeof s>['updateRoofFeature']>[1]) => s().updateRoofFeature(id, patch);
    if (f.type === 'pv') return <PvProps f={f} up={up} />;
    return (
        <>
            <PanelTitle icon={f.type === 'window' ? '🪟' : '🏠'}>{f.type === 'window' ? 'Dachfenster' : 'Gaube'}</PanelTitle>
            <Section id="roofFeature.size" icon="📏" title="Maße & Lage" summary={`${de(f.width)} m breit · ${de(f.x)} / ${de(f.y)} m`} defaultOpen>
            {f.type === 'dormer' && (
                <label className="field">
                    <span>Form</span>
                    <select value={f.dormerRoof ?? 'shed'} onChange={e => up({ dormerRoof: e.target.value as 'shed' | 'gable' })}>
                        <option value="shed">Schleppgaube</option>
                        <option value="gable">Satteldachgaube</option>
                    </select>
                </label>
            )}
            <NumberField label="Breite" unit="m" step={0.05} min={0.3} value={f.width} onChange={v => up({ width: Math.max(0.3, v) })} />
            {f.type === 'window' ? (
                <NumberField label="Länge" unit="m" step={0.05} min={0.3} value={f.length ?? 1.18} onChange={v => up({ length: Math.max(0.3, v) })} />
            ) : (
                <NumberField label="Fronthöhe" unit="m" step={0.05} min={0.5} value={f.frontHeight ?? 1.3} onChange={v => up({ frontHeight: Math.max(0.5, v) })} />
            )}
            <NumberField label="X" unit="m" value={f.x} onChange={v => up({ x: v })} />
            <NumberField label="Y" unit="m" value={f.y} onChange={v => up({ y: v })} />
            </Section>
            <Section id="roofFeature.contact" icon="📡" title="Fensterkontakt" summary={linked(f.stateId)}>
                <StateIdField label="Datenpunkt" value={f.stateId} roleHint="sensor" onChange={stateId => up({ stateId: stateId || undefined })} />
                {f.stateId && (
                    <label className="field check">
                        <input type="checkbox" checked={!!f.invert} onChange={e => up({ invert: e.target.checked })} />
                        <span>Umkehren (wahr = geschlossen)</span>
                    </label>
                )}
            </Section>
            <button className="danger" onClick={() => s().deleteSelection()}>
                Löschen
            </button>
        </>
    );
}

/** Door: own elements for the door menu (below status, lock and opener) and the symbol of its badge. */
function DoorMenuFields({ o, up }: { o: Opening; up: (patch: Partial<Opening>) => void }) {
    const [open, setOpen] = useState(false);
    const menu: MenuDef = o.menu ?? { title: '', cols: 2, items: [] };
    const update = (patch: Partial<MenuDef>) => up({ menu: { ...menu, ...patch } });
    return (
        <>
            <MenuIconField value={menu.icon} onChange={icon => update({ icon })} />
            <div className="hint-small">
                {menu.items.length ? `${menu.items.length} eigene Elemente` : 'Keine eigenen Elemente'} – z. B. Kamera an der Haustür, Klingel, Licht im Eingang. Sie
                erscheinen im Tür-Menü unter Schloss und Türöffner; das Symbol zeigt am Schloss, dass es mehr gibt (ohne Schloss steht es allein über der Tür).
            </div>
            <button className="primary" onClick={() => setOpen(true)}>
                ☰ Eigene Elemente gestalten …
            </button>
            {menu.items.length > 0 && (
                <button className="danger" onClick={() => up({ menu: undefined })}>
                    Eigene Elemente entfernen
                </button>
            )}
            {open && (
                <MenuDesigner
                    heading="Tür-Menü: eigene Elemente"
                    intro="Status, Abschließen/Aufschließen und Türöffner stehen automatisch oben im Menü; hier kommt alles darunter."
                    menu={{ ...menu, title: menu.title || 'Tür' }}
                    onChange={patch => update(patch)}
                    onClose={() => setOpen(false)}
                />
            )}
        </>
    );
}
