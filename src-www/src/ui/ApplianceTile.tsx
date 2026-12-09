import { useEffect, useState, type CSSProperties } from 'react';
import { useStateValue } from '../iobroker/connect';
import { APPLIANCE_TYPES, applianceView, formatEnd, formatRemaining, PHASE_TEXT, type AppliancePhase } from '../model/appliance';
import type { MenuItem } from '../model/types';

const PHASE_COLOR: Partial<Record<AppliancePhase, string>> = {
    done: '#2e9d5b',
    pause: '#d08a1c',
    wait: '#5f86b8',
    off: '#8a8f98',
};

/** Re-renders every `ms` so the end time and remaining time stay current. */
function useNow(ms: number) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const t = setInterval(() => setNow(Date.now()), ms);
        return () => clearInterval(t);
    }, [ms]);
    return now;
}

const R = 42;
const CIRC = 2 * Math.PI * R;

/**
 * Washing machine, dryer, dishwasher: a ring with the progress (or a turning
 * drum while it runs without progress), the remaining time large, the end
 * time and the program. 1×1 shows only the icon and the remaining time.
 */
export function ApplianceTile({ item: i }: { item: MenuItem }) {
    const status = useStateValue(i.stateId || undefined);
    const remaining = useStateValue(i.remainingId || undefined);
    const progress = useStateValue(i.progressId || undefined);
    const program = useStateValue(i.programId || undefined);
    const now = useNow(20000);
    const v = applianceView(i, { status, remaining, progress, program }, now);
    const type = APPLIANCE_TYPES[i.appliance ?? 'washer'];
    const icon = i.icon || type.icon;
    const tint = PHASE_COLOR[v.phase] ?? i.color;
    const style = (tint ? { '--accent-item': tint } : {}) as CSSProperties;
    const frac = v.progress ?? 0;
    const active = v.phase === 'run' || v.phase === 'pause' || v.phase === 'wait';
    const big = v.remaining !== null && active ? formatRemaining(v.remaining) : PHASE_TEXT[v.phase];
    const sub = [
        active && v.phase !== 'run' ? PHASE_TEXT[v.phase] : '',
        active && v.progress !== null ? `${Math.round(frac * 100)} %` : '',
        v.endsAt ? `fertig ${formatEnd(v.endsAt, now)}` : '',
    ]
        .filter(Boolean)
        .join(' · ');
    const compact = i.w < 2;

    const ring = (
        <div className={`mi-app-ring${v.phase === 'run' && v.progress === null ? ' spin' : ''}`}>
            <svg viewBox="0 0 100 100">
                <circle className="track" cx="50" cy="50" r={R} />
                {v.progress !== null ? (
                    <circle className="bar" cx="50" cy="50" r={R} strokeDasharray={`${CIRC * frac} ${CIRC}`} transform="rotate(-90 50 50)" />
                ) : v.phase === 'run' ? (
                    <circle className="bar drum" cx="50" cy="50" r={R} strokeDasharray={`${CIRC * 0.18} ${CIRC * 0.07}`} />
                ) : null}
            </svg>
            <span className={`mi-app-icon${v.phase === 'run' ? ' running' : ''}`}>{v.phase === 'done' ? '✓' : icon}</span>
        </div>
    );

    if (compact)
        return (
            <div className={`menu-item mi-appliance compact ph-${v.phase}`} style={style} title={`${i.label}: ${PHASE_TEXT[v.phase]}${v.program ? ` · ${v.program}` : ''}${sub ? ` · ${sub}` : ''}`}>
                {i.h > 1 ? ring : <span className={`mi-app-icon${v.phase === 'run' ? ' running' : ''}`}>{v.phase === 'done' ? '✓' : icon}</span>}
                <span className="mi-app-big">{big}</span>
                <span className="mi-label">{i.label}</span>
            </div>
        );

    return (
        <div className={`menu-item mi-appliance ph-${v.phase}${i.h > 1 ? ' tall' : ''}`} style={style}>
            {ring}
            <div className="mi-app-text">
                <span className="mi-label">{i.label}</span>
                <span className="mi-app-big">{big}</span>
                {sub && <span className="mi-app-sub">{sub}</span>}
                {v.program && active && <span className="mi-app-sub program">{v.program}</span>}
            </div>
        </div>
    );
}
