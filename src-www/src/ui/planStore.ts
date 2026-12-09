import { useEffect } from 'react';
import { create } from 'zustand';
import { getBackend, useConnection } from '../iobroker/connect';
import { parsePlan, type PlanNode, type PlanPage, type SystemPlan } from '../model/systemPlan';

/**
 * The system plan's store and storage: its own file in ioBroker's file
 * storage (else the browser). Kept apart from the plan view, so the system
 * status can read the plan without loading the editor.
 */

const PLAN_FILE = 'system-plan.json';
const PLAN_LOCAL = 'vis3d.systemPlan';

export type Selection = { type: 'node' | 'link'; id: string } | null;

interface PlanState {
    plan: SystemPlan | null;
    loaded: boolean;
    pageId: string | null;
    editing: boolean;
    selected: Selection;
    /** Changes not yet written. */
    dirty: boolean;
}

export const usePlan = create<PlanState>(() => ({ plan: null, loaded: false, pageId: null, editing: false, selected: null, dirty: false }));

async function readPlan(): Promise<SystemPlan | null> {
    const files = getBackend()?.files;
    try {
        return parsePlan(files ? await files.readText(PLAN_FILE) : localStorage.getItem(PLAN_LOCAL));
    } catch {
        return null;
    }
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
        const plan = usePlan.getState().plan;
        if (!plan) return;
        const text = JSON.stringify(plan);
        const files = getBackend()?.files;
        try {
            if (files) await files.writeText(PLAN_FILE, text);
            else localStorage.setItem(PLAN_LOCAL, text);
            usePlan.setState({ dirty: false });
        } catch {
            /* stays dirty: written with the next change */
        }
    }, 800);
}

/** Changes the plan and stores it. */
export function setPlan(fn: (p: SystemPlan) => SystemPlan) {
    const cur = usePlan.getState().plan ?? { version: 1 as const, pages: [] };
    usePlan.setState({ plan: fn(cur), dirty: true });
    scheduleSave();
}

export function updatePage(pageId: string, fn: (p: PlanPage) => PlanPage) {
    setPlan(plan => ({ ...plan, pages: plan.pages.map(p => (p.id === pageId ? fn(p) : p)) }));
}

export const updateNode = (pageId: string, id: string, patch: Partial<PlanNode>) =>
    updatePage(pageId, p => ({ ...p, nodes: p.nodes.map(n => (n.id === id ? { ...n, ...patch } : n)) }));

export function deleteNode(pageId: string, id: string) {
    updatePage(pageId, p => ({ ...p, nodes: p.nodes.filter(n => n.id !== id), links: p.links.filter(l => l.from !== id && l.to !== id) }));
    usePlan.setState({ selected: null });
}

/** Loads the plan when the plan is shown, and again now and then (another screen may have changed it). */
export function usePlanLoader(enabled = true) {
    const backend = useConnection(s => s.backend);
    useEffect(() => {
        if (!backend || !enabled) return;
        let alive = true;
        const load = async () => {
            const st = usePlan.getState();
            if (st.dirty || (st.editing && st.loaded)) return;
            const plan = await readPlan();
            if (!alive) return;
            const cur = usePlan.getState();
            if (cur.dirty || (cur.editing && cur.loaded)) return;
            const pageId = plan?.pages.some(p => p.id === cur.pageId) ? cur.pageId : (plan?.pages[0]?.id ?? null);
            if (JSON.stringify(plan) !== JSON.stringify(cur.plan) || !cur.loaded) usePlan.setState({ plan, loaded: true, pageId });
        };
        void load();
        const t = setInterval(load, 60000);
        return () => {
            alive = false;
            clearInterval(t);
        };
    }, [backend, enabled]);
}
