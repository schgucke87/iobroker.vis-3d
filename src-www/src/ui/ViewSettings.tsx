/**
 * The project's camera settings: how steep storeys, rooms and the building
 * are shown, and what the view shows when it opens (also a saved camera).
 */
import { useState } from 'react';
import type { ViewSettings } from '../model/types';
import { useEditor } from '../model/store';
import { currentCamera, DEFAULT_TILTS, showCamera } from '../view3d/Scene3D';
import { Section } from './Section';

const START_LABELS: Record<NonNullable<ViewSettings['start']>, string> = {
    auto: 'Gebäude, dann Explosionsdarstellung',
    building: 'Gebäude',
    explode: 'Explosionsdarstellung sofort',
    floor: 'Ein Stockwerk',
    camera: 'Gespeicherter Kamerapunkt',
};

function TiltField({ label, value, fallback, onChange }: { label: string; value: number | undefined; fallback: number; onChange: (v: number | undefined) => void }) {
    const v = value ?? fallback;
    return (
        <label className="field view-tilt">
            <span>{label}</span>
            <input type="range" min={0} max={80} step={1} value={v} onChange={e => onChange(Number(e.target.value))} />
            <span className="view-tilt-value">{v}°</span>
            <button className="small" title="Standard" disabled={value === undefined} onClick={() => onChange(undefined)}>
                ↺
            </button>
        </label>
    );
}

export function ViewSettingsField() {
    const view = useEditor(s => s.project.style?.view) ?? {};
    const floors = useEditor(s => s.project.floors);
    const [note, setNote] = useState<string | null>(null);
    const set = (patch: Partial<ViewSettings>) => {
        const next: ViewSettings = { ...view, ...patch };
        for (const k of Object.keys(next) as (keyof ViewSettings)[]) if (next[k] === undefined) delete next[k];
        useEditor.getState().updateStyle({ view: Object.keys(next).length ? next : undefined });
    };
    const labels = view.floorLabels ?? view.floorNav === 'labels';
    const hideButtons = view.hideFloorButtons ?? view.floorNav === 'labels';
    const start = view.start ?? 'auto';
    const startFloor = floors.find(f => f.id === view.startFloorId);
    const summary = `Stockwerk ${view.floorTilt ?? DEFAULT_TILTS.floor}° · Start: ${start === 'floor' && startFloor ? startFloor.name : START_LABELS[start]}`;

    return (
        <Section id="floor.view" icon="🎥" title="Ansicht & Kamera" summary={summary}>
            <div className="hint-small">Neigung gegenüber dem Blick senkrecht von oben (0° = Draufsicht). Die Kamera im Editor fliegt beim Ändern gleich neu hin.</div>
            <TiltField label="Stockwerk" value={view.floorTilt} fallback={DEFAULT_TILTS.floor} onChange={floorTilt => set({ floorTilt })} />
            <TiltField label="Raum" value={view.roomTilt} fallback={DEFAULT_TILTS.room} onChange={roomTilt => set({ roomTilt })} />
            <TiltField label="Gebäude" value={view.buildingTilt} fallback={DEFAULT_TILTS.building} onChange={buildingTilt => set({ buildingTilt })} />
            <TiltField label="Explosion" value={view.explodeTilt} fallback={DEFAULT_TILTS.explode} onChange={explodeTilt => set({ explodeTilt })} />
            <label className="field view-tilt">
                <span>Abstand Explosion</span>
                <input type="range" min={40} max={250} step={5} value={view.explodeSpacing ?? 100} onChange={e => set({ explodeSpacing: Number(e.target.value) })} />
                <span className="view-tilt-value">{view.explodeSpacing ?? 100} %</span>
                <button className="small" title="Standard" disabled={view.explodeSpacing === undefined} onClick={() => set({ explodeSpacing: undefined })}>
                    ↺
                </button>
            </label>
            <div className="hint-small">
                Der Abstand der Stockwerke in der Explosionsdarstellung wird aus der Neigung berechnet (100 % = gerade so, dass kein Stockwerk das darunter verdeckt).
            </div>
            <label className="field check">
                <input type="checkbox" checked={labels} onChange={e => set({ floorLabels: e.target.checked || undefined, floorNav: undefined })} />
                <span>Labels an den Stockwerken (antippen zeigt das Stockwerk)</span>
            </label>
            <label className="field check">
                <input type="checkbox" checked={hideButtons} onChange={e => set({ hideFloorButtons: e.target.checked || undefined, floorNav: undefined, floorLabels: labels || undefined })} />
                <span>Stockwerk-Buttons rechts ausblenden (Home-Button unten für das ganze Gebäude)</span>
            </label>
            <label className="field check">
                <input type="checkbox" checked={!!view.keepDirection} onChange={e => set({ keepDirection: e.target.checked || undefined })} />
                <span>Blickrichtung beibehalten (statt Stockwerk/Raum bildschirmfüllend zu drehen)</span>
            </label>

            <label className="field">
                <span>Beim Öffnen</span>
                <select value={start} onChange={e => set({ start: e.target.value === 'auto' ? undefined : (e.target.value as ViewSettings['start']) })}>
                    {(Object.keys(START_LABELS) as NonNullable<ViewSettings['start']>[]).map(k => (
                        <option key={k} value={k}>
                            {START_LABELS[k]}
                        </option>
                    ))}
                </select>
            </label>
            {start === 'floor' && (
                <label className="field">
                    <span>Stockwerk</span>
                    <select value={view.startFloorId ?? ''} onChange={e => set({ startFloorId: e.target.value || undefined })}>
                        <option value="">– wählen –</option>
                        {floors.map(f => (
                            <option key={f.id} value={f.id}>
                                {f.name}
                            </option>
                        ))}
                    </select>
                </label>
            )}
            {start === 'camera' && (
                <>
                    <div className="view-camera-buttons">
                        <button
                            onClick={() => {
                                const cam = currentCamera();
                                if (!cam) return setNote('Erst die 3D-Ansicht einblenden (2D | 3D oder 3D).');
                                set({ startCamera: cam });
                                setNote('Kamerapunkt gespeichert.');
                            }}
                        >
                            📷 Kamera speichern
                        </button>
                        <button disabled={!view.startCamera} onClick={() => view.startCamera && showCamera(view.startCamera)}>
                            👁 Anzeigen
                        </button>
                    </div>
                    <div className="hint-small">
                        {note ??
                            (view.startCamera
                                ? 'Die Ansicht öffnet genau mit diesem Blick auf das Gebäude.'
                                : 'Noch kein Kamerapunkt: in der 3D-Ansicht rechts „Gebäude“ wählen, den gewünschten Blick einstellen (drehen, zoomen), dann speichern.')}
                    </div>
                </>
            )}
        </Section>
    );
}
