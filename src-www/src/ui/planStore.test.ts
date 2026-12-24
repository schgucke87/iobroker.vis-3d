import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { SystemPlan } from '../model/systemPlan';

// ioBroker's file storage, shared by all screens
const files = new Map<string, string>();
/** When set: reading fails as a timeout or a restarting adapter would. */
const net = { down: false, writes: 0 };
vi.mock('../iobroker/connect', () => ({
    getBackend: () => ({
        files: {
            readText: async (f: string) => (net.down ? null : (files.get(f) ?? null)),
            readTextStrict: async (f: string) => {
                if (net.down) throw new Error('timeout');
                return files.get(f) ?? null;
            },
            writeText: async (f: string, t: string) => {
                net.writes++;
                files.set(f, t);
            },
        },
    }),
    useConnection: () => null,
}));

/** A screen: its own copy of the store (as another phone or browser would have). */
const screen = async () => {
    vi.resetModules();
    return import('./planStore');
};
const node = (id: string, x = 0) => ({ id, kind: 'device' as const, label: id, x, y: 0, w: 4, h: 2 });
const page = (id: string, title: string, nodes = [node(id + '-n')]) => ({ id, title, nodes, links: [] });
const stored = () => JSON.parse(files.get('system-plan.json') ?? 'null') as SystemPlan | null;
const titles = (p: SystemPlan | null) => p?.pages.map(x => x.title);

describe('system plan of two screens', () => {
    beforeEach(() => {
        net.down = false;
        net.writes = 0;
        files.clear();
        files.set('system-plan.json', JSON.stringify({ version: 1, pages: [page('sys', 'System')] }));
    });

    it('a screen with an old plan does not remove the page another screen added (the lost "EDV" tab)', async () => {
        const phone = await screen();
        await phone.loadStored();
        phone.usePlan.setState({ editing: true }); // left open in edit mode, asleep in the background
        const pc = await screen();
        await pc.loadStored();
        pc.setPlan(p => ({ ...p, pages: [...p.pages, page('edv', 'EDV')] }));
        await pc.flushPlan();
        expect(titles(stored())).toEqual(['System', 'EDV']);
        // the phone, still with the plan without EDV, moves a node
        phone.updateNode('sys', 'sys-n', { x: 7 });
        await phone.flushPlan();
        expect(titles(stored())).toEqual(['System', 'EDV']);
        expect(stored()!.pages[0].nodes[0].x).toBe(7);
        // and shows EDV now
        expect(titles(phone.usePlan.getState().plan)).toEqual(['System', 'EDV']);
    });

    it('a page removed on purpose stays removed, and is kept as an earlier version', async () => {
        const s = await screen();
        files.set('system-plan.json', JSON.stringify({ version: 1, pages: [page('sys', 'System'), page('edv', 'EDV')] }));
        await s.loadStored();
        s.setPlan(p => ({ ...p, pages: p.pages.filter(x => x.id !== 'edv') }));
        await s.flushPlan();
        expect(titles(stored())).toEqual(['System']);
        const h = await s.readHistory();
        expect(h[0].reason).toContain('EDV');
        expect(titles(h[0].plan)).toEqual(['System', 'EDV']);
        // and comes back from there
        await s.restoreVersion(h[0]);
        expect(titles(stored())).toEqual(['System', 'EDV']);
        expect(titles(s.usePlan.getState().plan)).toEqual(['System', 'EDV']);
        // the version before restoring is kept too
        expect(titles((await s.readHistory())[0].plan)).toEqual(['System']);
    });

    it('nothing read for a moment (no connection): the plan shown stays', async () => {
        const s = await screen();
        await s.loadStored();
        const keep = files.get('system-plan.json')!;
        files.delete('system-plan.json');
        await s.loadStored();
        expect(titles(s.usePlan.getState().plan)).toEqual(['System']);
        files.set('system-plan.json', keep);
    });

    it('the plan cannot be read just now: no "no plan yet", and a new plan does not replace the stored one (the lost "EDV" tab, 2nd)', async () => {
        files.set('system-plan.json', JSON.stringify({ version: 1, pages: [page('sys', 'System'), page('edv', 'EDV')] }));
        const s = await screen();
        net.down = true;
        await s.loadStored();
        // still "loading", with the note – not the start screen that offers a new plan
        expect(s.usePlan.getState().loaded).toBe(false);
        expect(s.usePlan.getState().readError).toBe(true);
        // a new plan made anyway (e.g. with "Vorschlag") is not written while the stored one cannot be read
        s.setPlan(p => ({ ...p, pages: [page('neu', 'System')] }));
        await s.flushPlan();
        expect(net.writes).toBe(0);
        expect(titles(stored())).toEqual(['System', 'EDV']);
        // readable again: both kept, nothing lost
        net.down = false;
        s.setPlan(p => p);
        await s.flushPlan();
        expect(stored()!.pages.map(p => p.id).sort()).toEqual(['edv', 'neu', 'sys']);
    });
});
