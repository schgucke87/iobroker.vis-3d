import type { MenuItem } from '../model/types';
import { DEFAULT_WEATHER_BASE, weatherBase, weatherFieldId, WEATHER_SENSORS, type WeatherSensor } from '../model/weatherStation';
import { useConnection } from '../iobroker/connect';
import { StateIdField } from './Datapoints';

const SENSOR_ORDER: WeatherSensor[] = ['temp', 'humidity', 'wind', 'rain', 'pressure', 'dewpoint', 'pm25', 'illumination'];

/** Settings of the weather station element: script folder, station sensors, history instance. */
export function WeatherItemProps({ item: i, onChange }: { item: MenuItem; onChange: (p: Partial<MenuItem>) => void }) {
    const base = weatherBase(i);
    const probe = weatherFieldId(i, 'current_weather_text');
    const found = useConnection(s => (probe ? probe in s.values : false));
    const setId = (k: WeatherSensor, v: string) => {
        const ids = { ...(i.weatherIds ?? {}) };
        if (v) ids[k] = v;
        else delete ids[k];
        onChange({ weatherIds: Object.keys(ids).length ? ids : undefined });
    };
    return (
        <>
            <label className="field compact">
                <span>Skript-Ordner</span>
                <input
                    value={i.weatherBase ?? ''}
                    placeholder={DEFAULT_WEATHER_BASE}
                    onChange={e => onChange({ weatherBase: e.target.value.trim() || undefined })}
                />
            </label>
            {base && <div className="hint-small">{found ? `✓ Wetterskript gefunden (${base}…)` : `Unter ${base} wurden (noch) keine Werte des Wetterskripts gefunden.`}</div>}
            {SENSOR_ORDER.map(k => {
                const d = WEATHER_SENSORS[k];
                const fallback = d.field && base ? base + d.field : '';
                return (
                    <div key={k}>
                        <StateIdField label={d.label} value={i.weatherIds?.[k]} roleHint={d.role} onChange={v => setId(k, v)} />
                        {!i.weatherIds?.[k] && fallback && <div className="hint-small">leer = {fallback}</div>}
                    </div>
                );
            })}
            <label className="field check">
                <input type="checkbox" checked={!!i.weatherBackground} onChange={e => onChange({ weatherBackground: e.target.checked || undefined })} />
                <span>Hintergrund passend zum Wetter</span>
            </label>
            <label className="field compact">
                <span>History-Instanz</span>
                <input value={i.historyInstance ?? ''} placeholder="Standard (Systemeinstellungen)" onChange={e => onChange({ historyInstance: e.target.value.trim() || undefined })} />
            </label>
            <div className="hint-small">
                Die Kachel zeigt die Werte deines Wetterskripts (Ist-Wetter, Prognose, Warnungen, Regenmengen) und die Messwerte der Station. Ein
                Tipp darauf öffnet den Verlauf aus dem History-Adapter – dafür bei den Sensoren die Aufzeichnung aktivieren. Regen wird aus einem
                Zähler berechnet (z. B. rain_today oder RAIN_COUNTER), Rücksetzungen werden erkannt. „-“ als Datenpunkt blendet einen Wert aus. Größe:
                3×2 zeigt alles, 2×2 das Wichtigste, 1×1 Symbol und Temperatur.
            </div>
        </>
    );
}
