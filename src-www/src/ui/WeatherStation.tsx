/**
 * Weather station: a tile with the current weather of a local forecast
 * script (icon, text, temperature, wind, rain, forecast, warnings) and a
 * window with the history of the station's sensors (one chart per measure).
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import type { MenuItem } from '../model/types';
import { getBackend, useConnection } from '../iobroker/connect';
import { bucketEnergies, periodOf, RANGES, seriesColor, toSamples, type Period, type RangeKind } from '../model/meters';
import {
    activeWarnings,
    chartSensors,
    formatWeather,
    lineStep,
    nearestPoint,
    numberValue,
    pointStats,
    segments,
    toPoints,
    valueAxis,
    weatherFieldId,
    weatherSensorId,
    weatherCondition,
    weatherForecasts,
    type WeatherForecast,
    WEATHER_CHARTS,
    WEATHER_SENSORS,
    type Point,
    type WeatherChart,
    type WeatherField,
    type WeatherSensor,
} from '../model/weatherStation';

const HOUR = 3600000;

function useWeatherValues(i: MenuItem) {
    const values = useConnection(s => s.values);
    const field = (f: WeatherField) => {
        const id = weatherFieldId(i, f);
        return id ? values[id]?.val : undefined;
    };
    const sensor = (k: WeatherSensor) => {
        const id = weatherSensorId(i, k);
        return id ? numberValue(values[id]?.val) : undefined;
    };
    return { field, sensor };
}

const text = (v: unknown) => (v === undefined || v === null ? '' : String(v).trim());

// ---------------------------------------------------------------- tile

export function WeatherTile({ item: i, live }: { item: MenuItem; live: boolean }) {
    const { field, sensor } = useWeatherValues(i);
    const [open, setOpen] = useState(false);
    const icon = text(field('current_weather_icon')) || i.icon || '🌤️';
    const desc = text(field('current_weather_text'));
    const temp = sensor('temp');
    const feels = numberValue(field('wind_chill'));
    const hum = sensor('humidity');
    const wind = sensor('wind');
    const dir = text(field('wind_direction_text'));
    const pressure = sensor('pressure');
    const rainToday = sensor('rain');
    const rainRate = numberValue(field('rain_rate'));
    const fcText = text(field('forecast_text'));
    const fcIcon = text(field('forecast_icon'));
    const rainProb = numberValue(field('rain_probability'));
    const warnings = activeWarnings(field);
    const forecasts = weatherForecasts(field);
    const tempTrend = text(field('temp_trend_icon'));
    const pTrend = text(field('pressure_trend_symbol'));
    const nightMin = numberValue(field('night_min_temp'));
    const air = text(field('air_quality_text'));
    const airIcon = text(field('air_quality_icon'));
    const style = (i.color ? { '--accent-item': i.color } : {}) as CSSProperties;
    const cond = i.weatherBackground ? weatherCondition(field('current_weather_icon'), desc) : undefined;
    const size = i.w >= 3 && i.h >= 2 ? 'large' : i.h >= 2 ? 'medium' : i.w >= 2 ? 'wide' : 'small';
    const canOpen = live && !!getBackend()?.getHistory;
    const tall = i.h >= 3 && size !== 'small';
    /** 2×2: forecast in two short lines, warnings as symbols at the top. */
    const square = size === 'medium' && !tall;

    const facts = [
        hum !== undefined && { k: 'hum', icon: '💧', text: formatWeather(hum, 'humidity'), title: 'Luftfeuchte' },
        wind !== undefined && { k: 'wind', icon: '🌬️', text: `${formatWeather(wind, 'wind')}${dir ? ` ${dir}` : ''}`, title: 'Wind' },
        pressure !== undefined && { k: 'p', icon: pTrend || '⏲', text: formatWeather(pressure, 'pressure'), title: 'Luftdruck (Tendenz 3 h)' },
        rainToday !== undefined && {
            k: 'rain',
            icon: '☔',
            text: `${formatWeather(rainToday, 'rain')} heute${rainRate ? ` · ${rainRate.toLocaleString('de-DE')} mm/h` : ''}`,
            title: 'Regen heute',
        },
        size === 'large' && !(tall && forecasts.some(f => f.key === 'night')) && nightMin !== undefined && { k: 'night', icon: '🌙', text: `Nacht min. ${formatWeather(nightMin, 'temp')}`, title: 'Tiefstwert der Nacht' },
        size === 'large' && air && { k: 'air', icon: airIcon || '🍃', text: `Luft ${air}`, title: 'Luftqualität' },
    ].filter((f): f is { k: string; icon: string; text: string; title: string } => !!f);

    const body = (
        <>
            <div className="mi-wx-now">
                <span className="mi-wx-icon" aria-hidden>
                    {icon}
                </span>
                <div className="mi-wx-main">
                    <span className="mi-wx-temp">
                        {formatWeather(temp, 'temp')}
                        {tempTrend && size !== 'small' && !square && <span className="mi-wx-trend">{tempTrend}</span>}
                    </span>
                    {size !== 'small' && <span className="mi-wx-desc">{desc || i.label}</span>}
                    {size === 'large' && feels !== undefined && temp !== undefined && Math.abs(feels - temp) >= 1 && (
                        <span className="mi-wx-sub">gefühlt {formatWeather(feels, 'temp')}</span>
                    )}
                </div>
                {(canOpen || (square && warnings.length > 0)) && size !== 'small' && (
                    <span className="mi-wx-side">
                        {canOpen && <span className="mi-wx-open" title="Verlauf als Diagramm">📊</span>}
                        {square &&
                            warnings.map(w => (
                                <span key={w.label} className="mi-wx-warn-icon" title={`Warnung: ${w.label}`} role="status" aria-label={`Warnung: ${w.label}`}>
                                    {w.icon}
                                </span>
                            ))}
                    </span>
                )}
            </div>
            {size !== 'small' && size !== 'wide' && facts.length > 0 && (
                <div className="mi-wx-facts">
                    {facts.slice(0, size === 'large' ? (i.h >= 3 ? 6 : 4) : 2).map(f => (
                        <span key={f.k} title={f.title}>
                            <span aria-hidden>{f.icon}</span> {f.text}
                        </span>
                    ))}
                </div>
            )}
            {tall && forecasts.length > 0 && <ForecastList list={forecasts} compact={i.w < 3} />}
            {square && forecasts.length > 0 && <SquareForecast list={forecasts} nightMin={nightMin} />}
            {size !== 'small' && !square && ((fcText && size === 'large' && !tall) || warnings.length > 0) && (
                <div className="mi-wx-foot">
                    {size === 'large' && !tall && fcText && (
                        <span className="mi-wx-forecast" title="Prognose (Luftdrucktendenz)">
                            <span aria-hidden>{fcIcon}</span> {fcText}
                            {rainProb !== undefined && rainProb > 0 && <span className="mi-wx-prob"> · 🌧 {rainProb} %</span>}
                        </span>
                    )}
                    {warnings.length > 0 && (
                        <span className="mi-wx-warn" role="status">
                            {warnings.map(w => (
                                <span key={w.label}>
                                    <span aria-hidden>{w.icon}</span> {w.label}
                                </span>
                            ))}
                        </span>
                    )}
                </div>
            )}
        </>
    );

    return (
        <>
            <div
                className={`menu-item mi-weather ${size}${warnings.length ? ' warn' : ''}${canOpen ? ' clickable' : ''}${cond ? ` wx-bg wx-${cond}` : ''}`}
                style={style}
                role={canOpen ? 'button' : undefined}
                tabIndex={canOpen ? 0 : undefined}
                title={size === 'small' ? [desc, warnings.map(w => w.label).join(', ')].filter(Boolean).join(' · ') : undefined}
                onClick={() => canOpen && setOpen(true)}
                onKeyDown={e => canOpen && (e.key === 'Enter' || e.key === ' ') && setOpen(true)}
            >
                {body}
            </div>
            {open && createPortal(<WeatherChartsDialog item={i} onClose={() => setOpen(false)} />, document.body)}
        </>
    );
}

/** 2×2 tile: the forecast in one line, evening and night as symbols below. */
function SquareForecast({ list, nightMin }: { list: WeatherForecast[]; nightMin?: number }) {
    const next = list.find(f => f.key === 'next');
    const later = list.filter(f => f.key === 'evening' || f.key === 'night');
    return (
        <div className="mi-wx-sq">
            {next && (
                <span className="mi-wx-sq-next" title={`Prognose: ${next.text}${next.details.length ? ` · ${next.details.join(' · ')}` : ''}`}>
                    <span aria-hidden>{next.icon}</span> {next.text}
                </span>
            )}
            {(later.length > 0 || (next && next.details.length > 0)) && (
                <span className="mi-wx-sq-later">
                    {next?.details[0] && <span>{next.details[0]}</span>}
                    {later.map(f => (
                        <span key={f.key} title={`${f.label}: ${f.text}${f.details.length ? ` · ${f.details.join(' · ')}` : ''}`}>
                            {f.label} {f.icon}
                            {f.key === 'night' && nightMin !== undefined ? ` ${Math.round(nightMin)}°` : ''}
                        </span>
                    ))}
                </span>
            )}
        </div>
    );
}

/** The script's forecasts side by side (tile, history window). */
function ForecastList({ list, compact = false, wide = false }: { list: WeatherForecast[]; compact?: boolean; wide?: boolean }) {
    return (
        <div className={`wx-fc${compact ? ' compact' : ''}${wide ? ' wide' : ''}`}>
            {(compact ? list.filter(f => f.key !== 'temp') : list).map(f => (
                <div key={f.key} className="wx-fc-item" title={`${f.label}: ${f.text}${f.details.length ? ` · ${f.details.join(' · ')}` : ''}`}>
                    <span className="wx-fc-label">{f.label}</span>
                    <span className="wx-fc-icon" aria-hidden>
                        {f.icon}
                    </span>
                    <span className="wx-fc-text">{f.text}</span>
                    {f.details.length > 0 && <span className="wx-fc-detail">{f.details.join(' · ')}</span>}
                </div>
            ))}
        </div>
    );
}

// ---------------------------------------------------------------- history window

const PREF = 'vis3d.weatherCharts';
function loadPrefs(): { range: RangeKind; hidden: WeatherChart[] } {
    try {
        const v = JSON.parse(localStorage.getItem(PREF) ?? '{}');
        return { range: RANGES.some(r => r.kind === v.range) ? v.range : 'day', hidden: Array.isArray(v.hidden) ? v.hidden : [] };
    } catch {
        return { range: 'day', hidden: [] };
    }
}

interface SeriesData {
    key: WeatherSensor;
    /** Mean per step (lines) … */
    avg: Point[];
    /** … and the lowest / highest per step (band). */
    min: Point[];
    max: Point[];
    /** rain: amount per bucket. */
    sums?: (number | undefined)[];
    error?: string;
}

async function loadSeries(i: MenuItem, key: WeatherSensor, period: Period): Promise<SeriesData> {
    const b = getBackend();
    const id = weatherSensorId(i, key)!;
    const def = WEATHER_SENSORS[key];
    const instance = i.historyInstance?.trim() || undefined;
    if (!b?.getHistory) throw new Error('Diese Verbindung liefert keine Verlaufsdaten.');
    if (def.counter) {
        const raw = await b.getHistory(id, { start: period.start - Math.max(period.step, 6 * HOUR), end: period.end, step: period.step, instance, aggregate: 'max' });
        return { key, avg: [], min: [], max: [], sums: bucketEnergies(toSamples(raw), period.buckets, Date.now(), period.step) };
    }
    const step = lineStep(period.kind);
    const q = (aggregate: 'average' | 'min' | 'max') => b.getHistory!(id, { start: period.start, end: period.end, step, instance, aggregate }).then(r => toPoints(r, period.start, period.end));
    const [avg, min, max] = await Promise.all([q('average'), def.band ? q('min') : Promise.resolve([]), def.band ? q('max') : Promise.resolve([])]);
    return { key, avg, min, max };
}

export function WeatherChartsDialog({ item: i, onClose }: { item: MenuItem; onClose: () => void }) {
    const initial = useMemo(loadPrefs, []);
    const [range, setRange] = useState<RangeKind>(initial.range);
    const [offset, setOffset] = useState(0);
    const [hidden, setHidden] = useState<WeatherChart[]>(initial.hidden);
    const [hover, setHover] = useState<number | null>(null);
    useEffect(() => {
        try {
            localStorage.setItem(PREF, JSON.stringify({ range, hidden }));
        } catch {
            /* storage blocked */
        }
    }, [range, hidden]);
    useEffect(() => {
        const close = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
        window.addEventListener('keydown', close);
        return () => window.removeEventListener('keydown', close);
    }, [onClose]);

    const period = useMemo(() => periodOf(range, new Date(), offset), [range, offset]);
    const charts = WEATHER_CHARTS.filter(c => chartSensors(i, c.chart).length);
    const shownCharts = charts.filter(c => !hidden.includes(c.chart));
    const sensors = shownCharts.flatMap(c => chartSensors(i, c.chart));
    const key = `${range}|${period.start}|${sensors.map(k => weatherSensorId(i, k)).join(',')}|${i.historyInstance ?? ''}`;
    const [data, setData] = useState<{ key: string; series: Partial<Record<WeatherSensor, SeriesData>> } | null>(null);

    useEffect(() => {
        let gone = false;
        Promise.all(
            sensors.map(k =>
                loadSeries(i, k, period).catch(e => ({ key: k, avg: [], min: [], max: [], error: String((e as Error)?.message ?? e) }) as SeriesData),
            ),
        ).then(list => {
            if (!gone) setData({ key, series: Object.fromEntries(list.map(s => [s.key, s])) });
        });
        return () => {
            gone = true;
        };
    }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

    const loading = data?.key !== key;
    const live = useConnection(st => st.values);
    const forecasts = weatherForecasts(f => {
        const id = weatherFieldId(i, f);
        return id ? live[id]?.val : undefined;
    });

    return (
        <div className="modal-backdrop" onPointerDown={e => e.target === e.currentTarget && onClose()}>
            <div className="modal energy-charts weather-charts" role="dialog" aria-label="Wetter-Verlauf">
                <header>
                    <h2>🌦️ {i.label || 'Wetter'} – Verlauf</h2>
                    <button className="ai-close" onClick={onClose} title="Schließen">
                        ×
                    </button>
                </header>
                {forecasts.length > 0 && <ForecastList list={forecasts} wide />}
                <div className="ec-controls">
                    <div className="ec-seg" role="tablist">
                        {RANGES.map(r => (
                            <button
                                key={r.kind}
                                className={r.kind === range ? 'active' : ''}
                                onClick={() => {
                                    setRange(r.kind);
                                    setOffset(0);
                                }}
                            >
                                {r.label}
                            </button>
                        ))}
                    </div>
                    <div className="ec-nav">
                        <button onClick={() => setOffset(o => o - 1)} title="Zurück">
                            ‹
                        </button>
                        <span className="ec-title">{period.title}</span>
                        <button onClick={() => setOffset(o => o + 1)} disabled={offset >= 0} title="Weiter">
                            ›
                        </button>
                        {offset !== 0 && <button onClick={() => setOffset(0)}>Aktuell</button>}
                    </div>
                </div>
                <div className="ec-series">
                    {charts.map(c => {
                        const on = !hidden.includes(c.chart);
                        return (
                            <button
                                key={c.chart}
                                className={`ec-chip ${on ? 'on' : ''}`}
                                aria-pressed={on}
                                onClick={() => setHidden(h => (on ? [...h, c.chart] : h.filter(x => x !== c.chart)))}
                                title={on ? 'Ausblenden' : 'Einblenden'}
                            >
                                <span className="series-swatch" style={{ background: on ? seriesColor(WEATHER_SENSORS[chartSensors(i, c.chart)[0]].slot) : 'transparent', borderColor: seriesColor(WEATHER_SENSORS[chartSensors(i, c.chart)[0]].slot) }} />
                                <span className="ec-chip-name">{c.title}</span>
                            </button>
                        );
                    })}
                </div>
                {!charts.length && <div className="ec-empty">Keine Messwerte verknüpft – in den Einstellungen des Wetter-Elements die Sensoren der Wetterstation wählen.</div>}
                <div className="wx-charts" onPointerLeave={() => setHover(null)}>
                    {shownCharts.map(c => (
                        <section key={c.chart} className="wx-chart">
                            {loading ? (
                                <>
                                    <ChartHead title={`${c.title} · ${c.unit}`} />
                                    <div className="loading">Lade Verlauf …</div>
                                </>
                            ) : (
                                <WeatherChartView
                                    chart={c.chart}
                                    title={c.title}
                                    unit={c.unit}
                                    period={period}
                                    series={chartSensors(i, c.chart).map(k => data!.series[k]).filter((s): s is SeriesData => !!s)}
                                    hover={hover}
                                    setHover={setHover}
                                    instance={i.historyInstance}
                                />
                            )}
                        </section>
                    ))}
                </div>
            </div>
        </div>
    );
}

function ChartHead({ title, children }: { title: string; children?: React.ReactNode }) {
    return (
        <div className="wx-chart-head">
            <h3>{title}</h3>
            <div className="wx-readout">{children}</div>
        </div>
    );
}

function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
    const box = useRef<HTMLDivElement>(null);
    const [width, setWidth] = useState(640);
    useLayoutEffect(() => {
        const el = box.current;
        if (!el) return;
        const ro = new ResizeObserver(() => setWidth(el.clientWidth));
        ro.observe(el);
        setWidth(el.clientWidth);
        return () => ro.disconnect();
    }, []);
    return [box, width];
}

const fmtTime = (t: number, kind: RangeKind) => {
    const d = new Date(t);
    const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
    const dm = `${d.getDate()}.${d.getMonth() + 1}.`;
    return kind === 'day' ? `${hm} Uhr` : kind === 'year' ? dm : `${dm} ${hm}`;
};

function WeatherChartView({
    chart,
    title,
    unit,
    period,
    series,
    hover,
    setHover,
    instance,
}: {
    chart: WeatherChart;
    title: string;
    unit: string;
    period: Period;
    series: SeriesData[];
    hover: number | null;
    setHover: (t: number | null) => void;
    instance?: string;
}) {
    const [box, width] = useWidth();
    const H = 150;
    const pad = { l: 46, r: 10, t: 10, b: 22 };
    const pw = Math.max(50, width - pad.l - pad.r);
    const ph = H - pad.t - pad.b;
    const span = period.end - period.start;
    const x = (t: number) => pad.l + ((t - period.start) / span) * pw;
    const tAt = (px: number) => period.start + ((px - pad.l) / pw) * span;
    const isRain = chart === 'rain';
    const error = series.find(s => s.error)?.error;

    // value range
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of series) {
        for (const p of [...s.avg, ...s.min, ...s.max]) {
            lo = Math.min(lo, p.val);
            hi = Math.max(hi, p.val);
        }
        for (const v of s.sums ?? []) if (v !== undefined) {
            lo = Math.min(lo, 0);
            hi = Math.max(hi, v);
        }
    }
    const empty = !Number.isFinite(hi);
    const def = WEATHER_CHARTS.find(c => c.chart === chart)!;
    const { bottom, top, step, ticks } = valueAxis(lo, hi, def.span, def.zero);
    const y = (v: number) => pad.t + ph - ((v - bottom) / (top - bottom)) * ph;
    const fmtTick = (v: number) => v.toLocaleString('de-DE', { maximumFractionDigits: step < 1 ? (step < 0.1 ? 2 : 1) : 0, useGrouping: false });

    const maxGap = lineStep(period.kind) * 3.5;
    const reach = lineStep(period.kind) * 1.5;

    // readout: the hovered moment, else the period's figures
    const main = series[0];
    let readout: React.ReactNode = null;
    if (!empty && main) {
        if (isRain) {
            const sums = main.sums ?? [];
            const bi = hover !== null ? period.buckets.findIndex(b => hover >= b.start && hover < b.end) : -1;
            if (bi >= 0) readout = (
                <>
                    <span className="wx-when">{period.buckets[bi].title}</span> <b>{formatWeather(sums[bi], 'rain')}</b>
                </>
            );
            else {
                const known = sums.filter((v): v is number => v !== undefined);
                readout = (
                    <>
                        Summe <b>{formatWeather(known.reduce((a, b) => a + b, 0), 'rain')}</b>
                    </>
                );
            }
        } else if (hover !== null) {
            const rows = series
                .map(s => ({ s, p: nearestPoint(s.avg, hover, reach) }))
                .filter(r => r.p);
            readout = rows.length ? (
                <>
                    <span className="wx-when">{fmtTime(rows[0].p!.ts, period.kind)}</span>
                    {rows.map(r => (
                        <span key={r.s.key} className="wx-read">
                            {series.length > 1 && <span className="series-swatch" style={{ background: seriesColor(WEATHER_SENSORS[r.s.key].slot) }} />}
                            {series.length > 1 && <span className="wx-read-name">{WEATHER_SENSORS[r.s.key].label}</span>}
                            <b>{formatWeather(r.p!.val, r.s.key)}</b>
                        </span>
                    ))}
                </>
            ) : null;
        } else {
            const st = pointStats(main.avg, main.min, main.max);
            readout = (
                <>
                    <span className="wx-stat">
                        min <b>{formatWeather(st.min, main.key)}</b>
                    </span>
                    <span className="wx-stat">
                        Ø <b>{formatWeather(st.avg, main.key)}</b>
                    </span>
                    <span className="wx-stat">
                        max <b>{formatWeather(st.max, main.key)}</b>
                    </span>
                </>
            );
        }
    }

    // x axis labels: the period's buckets, thinned out
    const labelEvery = Math.ceil(period.buckets.length / Math.max(1, Math.floor(pw / 34)));
    const now = Date.now();

    const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
        const r = e.currentTarget.getBoundingClientRect();
        const px = e.clientX - r.left;
        if (px < pad.l || px > pad.l + pw) return setHover(null);
        setHover(Math.min(now, tAt(px)));
    };

    return (
        <>
            <ChartHead title={`${title} · ${unit}`}>{readout}</ChartHead>
            {series.length > 1 && (
                <div className="wx-legend">
                    {series.map(s => (
                        <span key={s.key}>
                            <span className="series-swatch" style={{ background: seriesColor(WEATHER_SENSORS[s.key].slot) }} />
                            {WEATHER_SENSORS[s.key].label}
                        </span>
                    ))}
                    {series.some(s => s.min.length) && <span className="wx-legend-band">Fläche: Tiefst- bis Höchstwert</span>}
                </div>
            )}
            {error && empty ? (
                <div className="error">{error}</div>
            ) : empty ? (
                <div className="ec-empty wx-empty">
                    Keine Verlaufsdaten für diesen Zeitraum – ist für {series.map(s => WEATHER_SENSORS[s.key].label).join(' und ')} die Aufzeichnung im History-Adapter
                    {instance ? ` (${instance})` : ''} aktiviert?
                </div>
            ) : (
                <div className="ec-chart wx-plot" ref={box}>
                    <svg width={width} height={H} role="img" aria-label={`${title} ${period.title}`} onPointerMove={onMove} onPointerDown={onMove}>
                        {ticks.map(t => (
                            <g key={t}>
                                <line x1={pad.l} x2={pad.l + pw} y1={y(t)} y2={y(t)} className={t === 0 && bottom < 0 ? 'ec-base' : t === bottom ? 'ec-base' : 'ec-grid'} />
                                <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" className="ec-axis">
                                    {fmtTick(t)}
                                </text>
                            </g>
                        ))}
                        {period.buckets.map((b, bi) =>
                            bi % labelEvery === 0 ? (
                                <text key={b.start} x={isRain ? (x(b.start) + x(b.end)) / 2 : x(b.start)} y={H - 6} textAnchor={isRain ? 'middle' : 'start'} className="ec-axis">
                                    {b.label}
                                </text>
                            ) : null,
                        )}
                        {isRain
                            ? (main?.sums ?? []).map((v, bi) => {
                                  if (v === undefined || v <= 0) return null;
                                  const b = period.buckets[bi];
                                  const col = x(b.end) - x(b.start);
                                  const bw = Math.max(1, col * 0.7);
                                  const bx = x(b.start) + (col - bw) / 2;
                                  const h = Math.max(1, y(bottom) - y(v));
                                  const yt = y(bottom) - h;
                                  const r = Math.min(4, bw / 2, h);
                                  const active = hover !== null && hover >= b.start && hover < b.end;
                                  return (
                                      <path
                                          key={b.start}
                                          d={`M${bx},${y(bottom)}V${yt + r}Q${bx},${yt} ${bx + r},${yt}H${bx + bw - r}Q${bx + bw},${yt} ${bx + bw},${yt + r}V${y(bottom)}Z`}
                                          fill={seriesColor(WEATHER_SENSORS.rain.slot)}
                                          opacity={hover === null || active ? 1 : 0.55}
                                      />
                                  );
                              })
                            : series.map(s => {
                                  const color = seriesColor(WEATHER_SENSORS[s.key].slot);
                                  const band =
                                      s.min.length && s.max.length
                                          ? segments(s.max, maxGap).map((seg, si) => {
                                                const lows = seg.map(p => nearestPoint(s.min, p.ts, reach) ?? p);
                                                const d = `M${seg.map(p => `${x(p.ts)},${y(p.val)}`).join('L')}L${lows
                                                    .slice()
                                                    .reverse()
                                                    .map(p => `${x(p.ts)},${y(p.val)}`)
                                                    .join('L')}Z`;
                                                return <path key={`b${si}`} d={d} fill={color} opacity={0.16} />;
                                            })
                                          : null;
                                  return (
                                      <g key={s.key}>
                                          {band}
                                          {segments(s.avg, maxGap).map((seg, si) =>
                                              seg.length === 1 ? (
                                                  <circle key={si} cx={x(seg[0].ts)} cy={y(seg[0].val)} r={2} fill={color} />
                                              ) : (
                                                  <path key={si} d={`M${seg.map(p => `${x(p.ts).toFixed(1)},${y(p.val).toFixed(1)}`).join('L')}`} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                                              ),
                                          )}
                                      </g>
                                  );
                              })}
                        {hover !== null && !isRain && (
                            <>
                                <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + ph} className="wx-cross" />
                                {series.map(s => {
                                    const p = nearestPoint(s.avg, hover, reach);
                                    return p ? <circle key={s.key} cx={x(p.ts)} cy={y(p.val)} r={4} fill={seriesColor(WEATHER_SENSORS[s.key].slot)} className="wx-dot" /> : null;
                                })}
                            </>
                        )}
                        {hover !== null && isRain && (() => {
                            const b = period.buckets.find(b => hover >= b.start && hover < b.end);
                            return b ? <rect x={x(b.start)} y={pad.t} width={x(b.end) - x(b.start)} height={ph} className="ec-hover" /> : null;
                        })()}
                    </svg>
                </div>
            )}
        </>
    );
}
