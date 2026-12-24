import { useEffect } from 'react';
import { create } from 'zustand';
import { getBackend, useConnection } from '../iobroker/connect';
import { mergePlans, parsePlan, type PlanNode, type PlanPage, type SystemPlan } from '../model/systemPlan';

/**
 * The system plan's store and storage: its own file in ioBroker's file
 * storage (else the browser). Kept apart from the plan view, so the system
 * status can read the plan without loading the editor.
 */

const PLAN_FILE = 'system-plan.json';
const PLAN_LOCAL = 'vis3d.systemPlan';
/** Earlier versions of the plan (newest first), to get one back. */
const HISTORY_FILE = 'system-plan-history.json';
const HISTORY_LOCAL = 'vis3d.systemPlanHistory';
const HISTORY_MAX = 30;
/** A version is kept at least this often while the plan changes, and always before a page goes. */
const HISTORY_EVERY = 6 * 3600 * 1000;

export interface PlanVersion {
    ts: number;
    reason: string;
    plan: SystemPlan;
}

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

async function readText(file: string, local: string): Promise<string | null> {
    const files = getBackend()?.files;
    return files ? await files.readText(file) : localStorage.getItem(local);
}
async function writeText(file: string, local: string, text: string) {
    const files = getBackend()?.files;
    if (files) await files.writeText(file, text);
    else localStorage.setItem(local, text);
}

/** The plan as stored. */
export async function readPlan(): Promise<SystemPlan | null> {
    try {
        return parsePlan(await readText(PLAN_FILE, PLAN_LOCAL));
    } catch {
        return null;
    }
}

/** The stored version this screen's plan started from (to merge with another screen's changes). */
let base: SystemPlan | null = null;

export async function readHistory(): Promise<PlanVersion[]> {
    try {
        const v = JSON.parse((await readText(HISTORY_FILE, HISTORY_LOCAL)) ?? '[]') as PlanVersion[];
        return Array.isArray(v) ? v.filter(e => e && typeof e.ts === 'number' && parsePlan(JSON.stringify(e.plan))) : [];
    } catch {
        return [];
    }
}

/** Keeps `plan` as an earlier version: always when `force`, else at most every few hours. */
async function remember(plan: SystemPlan | null, reason: string, force: boolean) {
    if (!plan?.pages.length) return;
    const list = await readHistory();
    if (list[0] && JSON.stringify(list[0].plan) === JSON.stringify(plan)) return;
    if (!force && list[0] && Date.now() - list[0].ts < HISTORY_EVERY) return;
    const next = [{ ts: Date.now(), reason, plan }, ...list].slice(0, HISTORY_MAX);
    await writeText(HISTORY_FILE, HISTORY_LOCAL, JSON.stringify(next));
}

const pageIds = (p: SystemPlan | null) => new Set((p?.pages ?? []).map(x => x.id));

let saveTimer: ReturnType<typeof setTimeout> | undefined;
let saving: Promise<void> = Promise.resolve();
function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
        saving = saving.then(save, save);
    }, 800);
}

async function save() {
    const mine = usePlan.getState().plan;
    if (!mine) return;
    try {
        // what another screen saved meanwhile is merged in, not overwritten
        const stored = await readPlan();
        const changedElsewhere = stored && JSON.stringify(stored) !== JSON.stringify(base);
        const plan = changedElsewhere ? mergePlans(base, mine, stored) : mine;
        // a page of the stored plan goes: that version is kept first
        const lost = [...pageIds(stored)].filter(id => !pageIds(plan).has(id));
        if (lost.length) await remember(stored, `vor dem Entfernen von „${stored!.pages.filter(p => lost.includes(p.id)).map(p => p.title).join('“, „')}“`, true);
        else await remember(stored, 'regelmäßige Sicherung', false);
        await writeText(PLAN_FILE, PLAN_LOCAL, JSON.stringify(plan));
        base = plan;
        const cur = usePlan.getState();
        // changes made while this was being written stay (and are written next)
        if (cur.plan === mine) {
            const pageId = plan.pages.some(p => p.id === cur.pageId) ? cur.pageId : (plan.pages[0]?.id ?? null);
            usePlan.setState({ plan, dirty: false, pageId });
        } else if (changedElsewhere) {
            usePlan.setState({ plan: mergePlans(mine, cur.plan!, plan) });
        }
    } catch {
        /* stays dirty: written with the next change */
    }
}

/** Puts the plan back to an earlier version (the current one is kept as a version first). */
export async function restoreVersion(v: PlanVersion) {
    // the stored plan when this screen has not loaded it (e.g. importing in the editor)
    const st = usePlan.getState();
    await remember(st.loaded && st.plan ? st.plan : await readPlan(), v.reason.startsWith('Import') ? 'vor dem Import' : 'vor dem Zurückholen eines früheren Stands', true);
    // the restored version replaces the stored one as it is: nothing merged back in
    base = await readPlan();
    usePlan.setState({ plan: v.plan, loaded: true, dirty: true, selected: null, pageId: v.plan.pages[0]?.id ?? null });
    clearTimeout(saveTimer);
    saving = saving.then(async () => {
        try {
            await writeText(PLAN_FILE, PLAN_LOCAL, JSON.stringify(v.plan));
            base = v.plan;
            if (usePlan.getState().plan === v.plan) usePlan.setState({ dirty: false });
        } catch {
            scheduleSave();
        }
    });
    await saving;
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

/** Reads the stored plan into the store, unless this screen has changes of its own or is being edited. */
export async function loadStored(alive: () => boolean = () => true) {
    const st = usePlan.getState();
    if (st.dirty || (st.editing && st.loaded)) return;
    const plan = await readPlan();
    if (!alive()) return;
    const cur = usePlan.getState();
    if (cur.dirty || (cur.editing && cur.loaded)) return;
    // nothing read (no connection for a moment): the plan shown stays
    if (!plan && cur.loaded && cur.plan) return;
    base = plan;
    const pageId = plan?.pages.some(p => p.id === cur.pageId) ? cur.pageId : (plan?.pages[0]?.id ?? null);
    if (JSON.stringify(plan) !== JSON.stringify(cur.plan) || !cur.loaded) usePlan.setState({ plan, loaded: true, pageId });
}

/** Waits until the changes are written (tests, before leaving). */
export async function flushPlan() {
    if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = undefined;
        saving = saving.then(save, save);
    }
    await saving;
}

let reloadNow: (() => Promise<void>) | null = null;
/** Loads the stored plan now (e.g. before editing starts). */
export const reloadPlan = () => reloadNow?.() ?? Promise.resolve();

/** Loads the plan when the plan is shown, and again now and then (another screen may have changed it). */
export function usePlanLoader(enabled = true) {
    const backend = useConnection(s => s.backend);
    useEffect(() => {
        if (!backend || !enabled) return;
        let alive = true;
        const load = () => loadStored(() => alive);
        reloadNow = load;
        // back on screen (a phone kept the app asleep): at once, not with the next minute
        const onVisible = () => document.visibilityState === 'visible' && void load();
        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener('focus', onVisible);
        void load();
        const t = setInterval(load, 60000);
        return () => {
            alive = false;
            clearInterval(t);
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener('focus', onVisible);
            if (reloadNow === load) reloadNow = null;
        };
    }, [backend, enabled]);
}
