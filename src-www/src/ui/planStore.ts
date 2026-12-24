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
    /** The stored plan could not be read just now (not: there is none); tried again shortly. */
    readError?: boolean;
}

export const usePlan = create<PlanState>(() => ({ plan: null, loaded: false, pageId: null, editing: false, selected: null, dirty: false }));

/** A stored file: null only when it is not there; throws when it cannot be read just now. */
async function readText(file: string, local: string): Promise<string | null> {
    const files = getBackend()?.files;
    if (!files) return localStorage.getItem(local);
    return files.readTextStrict ? await files.readTextStrict(file) : await files.readText(file);
}
async function writeText(file: string, local: string, text: string) {
    const files = getBackend()?.files;
    if (files) await files.writeText(file, text);
    else localStorage.setItem(local, text);
}

/** The plan as stored; null when there is none; throws when it cannot be read just now. */
async function readStored(): Promise<SystemPlan | null> {
    const text = await readText(PLAN_FILE, PLAN_LOCAL);
    if (text === null) return null;
    const plan = parsePlan(text);
    // there, but not a plan (half written?): not "no plan"
    if (!plan && text.trim()) throw new Error('Systemplan-Datei nicht lesbar');
    return plan;
}

/** The plan as stored (null when there is none or it cannot be read). */
export async function readPlan(): Promise<SystemPlan | null> {
    try {
        return await readStored();
    } catch {
        return null;
    }
}

/** The stored version this screen's plan started from (to merge with another screen's changes). */
let base: SystemPlan | null = null;

/** The earlier versions; throws when they cannot be read just now. */
async function readHistoryStrict(): Promise<PlanVersion[]> {
    const text = await readText(HISTORY_FILE, HISTORY_LOCAL);
    if (text === null) return [];
    const v = JSON.parse(text) as PlanVersion[];
    return Array.isArray(v) ? v.filter(e => e && typeof e.ts === 'number' && parsePlan(JSON.stringify(e.plan))) : [];
}

export async function readHistory(): Promise<PlanVersion[]> {
    try {
        return await readHistoryStrict();
    } catch {
        return [];
    }
}

/** Keeps `plan` as an earlier version: always when `force`, else at most every few hours. */
async function remember(plan: SystemPlan | null, reason: string, force: boolean) {
    if (!plan?.pages.length) return;
    let list: PlanVersion[];
    try {
        list = await readHistoryStrict();
    } catch {
        return; // not readable just now: not replaced by a list with this version only
    }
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
        // what another screen saved meanwhile is merged in, not overwritten;
        // not readable just now: nothing written (tried again shortly)
        const stored = await readStored();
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
        // stays dirty: written with the next change, or shortly
        setTimeout(() => usePlan.getState().dirty && scheduleSave(), 5000);
    }
}

/** Puts the plan back to an earlier version (the current one is kept as a version first). */
export async function restoreVersion(v: PlanVersion) {
    // the stored plan when this screen has not loaded it (e.g. importing in the editor)
    const st = usePlan.getState();
    await remember(st.loaded && st.plan ? st.plan : await readPlan(), v.reason.startsWith('Import') ? 'vor dem Import' : 'vor dem Zurückholen eines früheren Stands', true);
    st.readError && usePlan.setState({ readError: false });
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
    let plan: SystemPlan | null;
    try {
        plan = await readStored();
        // "no plan" at the first look: asked once more (right after start the connection may still be settling)
        if (!plan && !usePlan.getState().loaded) {
            await new Promise(r => setTimeout(r, 1500));
            plan = await readStored();
        }
    } catch {
        // not readable just now: never "no plan yet" (a new one would replace the stored one)
        if (!alive()) return;
        usePlan.setState({ readError: true });
        clearTimeout(retryTimer);
        retryTimer = setTimeout(() => void loadStored(alive), 5000);
        return;
    }
    if (!alive()) return;
    const cur = usePlan.getState();
    if (cur.dirty || (cur.editing && cur.loaded)) return;
    // nothing there although this screen shows a plan: the plan shown stays
    if (!plan && cur.loaded && cur.plan) return;
    base = plan;
    const pageId = plan?.pages.some(p => p.id === cur.pageId) ? cur.pageId : (plan?.pages[0]?.id ?? null);
    if (JSON.stringify(plan) !== JSON.stringify(cur.plan) || !cur.loaded || cur.readError) usePlan.setState({ plan, loaded: true, pageId, readError: false });
}
let retryTimer: ReturnType<typeof setTimeout> | undefined;

/** A link within vis-3d (view ↔ editor) in the same window, after waiting changes are written. */
export async function goSameWindow(e: { preventDefault(): void; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; button?: number }, href: string) {
    // a middle click or Ctrl/Cmd click still opens a tab on purpose
    if (e.ctrlKey || e.metaKey || e.shiftKey || (e.button ?? 0) !== 0) return;
    e.preventDefault();
    await flushPlan().catch(() => undefined);
    location.href = href;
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
