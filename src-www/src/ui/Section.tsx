/**
 * Foldable sections for the side bars (design tab, properties): icon, title
 * and a short summary of what is set; open state per section id, remembered
 * in the browser – an opened "Rollladen" stays open for the next window.
 */
import type { ReactNode } from 'react';
import { create } from 'zustand';

const KEY = 'vis3d.sections';

function load(): Record<string, boolean> {
    try {
        const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
        return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch {
        return {};
    }
}

const useSections = create<Record<string, boolean>>(() => load());

function toggle(id: string, open: boolean) {
    useSections.setState({ [id]: !open });
    try {
        localStorage.setItem(KEY, JSON.stringify(useSections.getState()));
    } catch {
        /* storage blocked */
    }
}

export function Section(props: { id: string; icon: string; title: string; summary?: string; defaultOpen?: boolean; children: ReactNode }) {
    const stored = useSections(s => s[props.id]);
    const open = stored ?? !!props.defaultOpen;
    return (
        <section className={`style-section ${open ? 'open' : ''}`}>
            <button className="style-section-head" aria-expanded={open} onClick={() => toggle(props.id, open)}>
                <span className="ss-icon">{props.icon}</span>
                <span className="ss-text">
                    <span className="ss-title">{props.title}</span>
                    {props.summary && <span className="ss-summary">{props.summary}</span>}
                </span>
                <span className="ss-chev">{open ? '▾' : '▸'}</span>
            </button>
            {open && <div className="style-section-body">{props.children}</div>}
        </section>
    );
}

/** Title of a properties panel: what is selected. */
export function PanelTitle({ icon, children }: { icon: string; children: ReactNode }) {
    return (
        <h3 className="panel-title">
            <span className="ss-icon">{icon}</span>
            {children}
        </h3>
    );
}

/** "Datenpunkt verknüpft", "2 von 3 verknüpft", "nicht verknüpft". */
export function linked(...ids: (string | undefined)[]): string {
    const n = ids.filter(Boolean).length;
    if (!n) return 'nicht verknüpft';
    if (ids.length === 1) return 'verknüpft';
    return n === ids.length ? 'alle verknüpft' : `${n} von ${ids.length} verknüpft`;
}

/** 2,40 */
export const de = (v: number, digits = 2) => v.toLocaleString('de-DE', { maximumFractionDigits: digits });
