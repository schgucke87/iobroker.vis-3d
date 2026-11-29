import { useEffect, useRef, useState } from 'react';
import { useEditor } from '../model/store';
import { projectStyle, SKY_MODES } from '../model/style';
import { WEATHER_MODES, type WeatherMode } from '../model/weather';
import type { SkyMode } from '../model/types';

const SKY_ICONS: Record<SkyMode, string> = { auto: '🕐', day: '☀', sunset: '🌇', night: '🌙', color: '◻' };
const WEATHER_ICONS: Record<WeatherMode, string> = {
    off: '⊘',
    live: '📡',
    sunny: '☀',
    cloudy: '⛅',
    overcast: '☁',
    rain: '🌧',
    heavyrain: '🌧',
    storm: '⛈',
    snow: '🌨',
    fog: '🌫',
};

/**
 * Viewer: switch time of day and weather on the spot (e.g. to look at the house at night or in the snow).
 * The viewer does not save, so this only changes what this screen shows until it is reloaded.
 */
export function ViewerQuick() {
    const project = useEditor(s => s.project);
    const style = projectStyle(project);
    const [open, setOpen] = useState<'sky' | 'weather' | null>(null);
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!open) return;
        const close = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(null);
        window.addEventListener('pointerdown', close);
        return () => window.removeEventListener('pointerdown', close);
    }, [open]);
    const set = useEditor.getState().updateStyle;
    const weathers = (Object.keys(WEATHER_MODES) as WeatherMode[]).filter(m => m !== 'live' || !!style.weatherChannel);
    return (
        <div className="viewer-quick" ref={ref}>
            <button className={open === 'sky' ? 'active' : ''} onClick={() => setOpen(open === 'sky' ? null : 'sky')} title="Tageszeit / Himmel">
                {SKY_ICONS[style.sky]} <span className="label">{SKY_MODES[style.sky]}</span>
            </button>
            <button className={open === 'weather' ? 'active' : ''} onClick={() => setOpen(open === 'weather' ? null : 'weather')} title="Wetter">
                {WEATHER_ICONS[style.weather]} <span className="label">{style.weather === 'off' ? 'Wetter' : WEATHER_MODES[style.weather]}</span>
            </button>
            {open && (
                <div className={`quick-menu ${open}`}>
                    {open === 'sky'
                        ? (Object.keys(SKY_MODES) as SkyMode[]).map(m => (
                              <button
                                  key={m}
                                  className={style.sky === m ? 'active' : ''}
                                  onClick={() => {
                                      set({ sky: m });
                                      setOpen(null);
                                  }}
                              >
                                  {SKY_ICONS[m]} {SKY_MODES[m]}
                              </button>
                          ))
                        : weathers.map(m => (
                              <button
                                  key={m}
                                  className={style.weather === m ? 'active' : ''}
                                  onClick={() => {
                                      set({ weather: m });
                                      setOpen(null);
                                  }}
                              >
                                  {WEATHER_ICONS[m]} {WEATHER_MODES[m]}
                              </button>
                          ))}
                    <div className="hint-small">Nur für diese Ansicht – dauerhaft unter Bearbeiten → Gestaltung.</div>
                </div>
            )}
        </div>
    );
}
