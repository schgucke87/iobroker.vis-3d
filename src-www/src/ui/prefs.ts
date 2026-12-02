import { create } from 'zustand';

/**
 * How generous the click area around objects is, so small objects (spots,
 * sensors, plants) are easy to hit: in the 2D plan an extra margin in screen
 * pixels, in 3D a minimum size of the invisible hit box.
 */
export type HitArea = 'exact' | 'normal' | 'large' | 'xlarge';

export const HIT_AREAS: Record<HitArea, { label: string; px: number; min3d: number; pad3d: number }> = {
    exact: { label: 'Genau (nur das Objekt)', px: 0, min3d: 0, pad3d: 0 },
    normal: { label: 'Normal', px: 8, min3d: 0.25, pad3d: 0.04 },
    large: { label: 'Groß', px: 16, min3d: 0.45, pad3d: 0.08 },
    xlarge: { label: 'Sehr groß', px: 28, min3d: 0.7, pad3d: 0.14 },
};

const KEY = 'vis3d.hitArea';
const read = (): HitArea => {
    try {
        const v = localStorage.getItem(KEY);
        if (v && v in HIT_AREAS) return v as HitArea;
    } catch {
        /* storage blocked */
    }
    return 'normal';
};

export const usePrefs = create<{ hitArea: HitArea }>(() => ({ hitArea: read() }));

export function setHitArea(hitArea: HitArea) {
    try {
        localStorage.setItem(KEY, hitArea);
    } catch {
        /* storage blocked */
    }
    usePrefs.setState({ hitArea });
}

// ---------- graphics quality ----------

/** Graphics quality of this device: auto picks "low" on touch devices (phones, tablets). */
export type Quality = 'auto' | 'high' | 'low';

export const QUALITY_LABELS: Record<Quality, string> = {
    auto: 'Automatisch',
    high: 'Hoch',
    low: 'Sparsam (Handy/Tablet)',
};

export interface QualitySettings {
    /** Render resolution range (device pixels per CSS pixel). */
    dpr: [number, number];
    shadowMapSize: number;
    /** Lamps that really light the room at once (the nearest ones); all of them still glow. */
    lights: number;
    /** Share of rain and snow particles. */
    particles: number;
}

export const QUALITY: Record<'high' | 'low', QualitySettings> = {
    high: { dpr: [1, 2], shadowMapSize: 2048, lights: 12, particles: 1 },
    low: { dpr: [1, 1.5], shadowMapSize: 1024, lights: 6, particles: 0.45 },
};

const QKEY = 'vis3d.quality';
const readQuality = (): Quality => {
    try {
        const v = localStorage.getItem(QKEY);
        if (v && v in QUALITY_LABELS) return v as Quality;
    } catch {
        /* storage blocked */
    }
    return 'auto';
};

export const useQuality = create<{ quality: Quality }>(() => ({ quality: readQuality() }));

export function setQuality(quality: Quality) {
    try {
        localStorage.setItem(QKEY, quality);
    } catch {
        /* storage blocked */
    }
    useQuality.setState({ quality });
}

/** Touch-first devices are phones and tablets. */
const isTouchDevice = () => typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

export function resolveQuality(q: Quality): 'high' | 'low' {
    return q === 'auto' ? (isTouchDevice() ? 'low' : 'high') : q;
}

/** The current quality settings of this device. */
export function useQualitySettings(): QualitySettings & { level: 'high' | 'low' } {
    const q = useQuality(s => s.quality);
    const level = resolveQuality(q);
    return { ...QUALITY[level], level };
}
