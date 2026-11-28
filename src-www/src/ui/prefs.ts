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
