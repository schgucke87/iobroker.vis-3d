import { useEffect, useRef, useState } from 'react';
import { useEditor } from '../model/store';
import { projectStyle, SKY_MODES } from '../model/style';
import { findWeatherChannels, WEATHER_MODES, type WeatherMode } from '../model/weather';
import { useConnection } from '../iobroker/connect';
import type { SkyMode } from '../model/types';
import { moonPhase, moonPhaseIcon, moonPhaseName } from '../model/sun';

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
    const phase = moonPhase(new Date());
    const skyIcon = (m: SkyMode) => (m === 'night' ? moonPhaseIcon(phase) : SKY_ICONS[m]);
    const backend = useConnection(s => s.backend);
    const [noChannel, setNoChannel] = useState(false);
    // live weather needs a daswetter channel: find one when none is stored yet
    useEffect(() => {
        if (style.weather !== 'live' || style.weatherChannel || !backend) return;
        let alive = true;
        void backend
            .listDatapoints()
            .then(list => {
                if (!alive) return;
                const found = findWeatherChannels(list.map(d => d.id));
                if (found.length) set({ weatherChannel: found[0] });
                else setNoChannel(true);
            })
            .catch(() => alive && setNoChannel(true));
        return () => {
            alive = false;
        };
    }, [style.weather, style.weatherChannel, backend, set]);
    const weathers = Object.keys(WEATHER_MODES) as WeatherMode[];
    return (
        <div className="viewer-quick" ref={ref}>
            <button className={open === 'sky' ? 'active' : ''} onClick={() => setOpen(open === 'sky' ? null : 'sky')} title="Tageszeit / Himmel">
                {skyIcon(style.sky)} <span className="label">{SKY_MODES[style.sky]}</span>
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
                                  {skyIcon(m)} {SKY_MODES[m]}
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
                    {open === 'sky' && (
                        <div className="hint-small">
                            Mond heute: {moonPhaseName(phase)} ({Math.round(phase.fraction * 100)} %)
                        </div>
                    )}
                    {open === 'weather' && noChannel && style.weather === 'live' && <div className="warn">Kein daswetter-Kanal gefunden.</div>}
                    <div className="hint-small">Nur für diese Ansicht – dauerhaft unter Bearbeiten → Gestaltung.</div>
                </div>
            )}
        </div>
    );
}
