import { describe, expect, it } from 'vitest';
import type { HealthSource, Problem } from './health';
import { adminInstanceUrl, datapointStatus, widgetCells, widgetNodeSize, planLinkUrl, ALL_ADAPTERS, edgePoint, nodeCovers, planCovers, planMutes, linkRoute, mergePlans, problemDeviceId, uncoveredProblems, linkPath, linkStatus, nodeState, pageStates, parsePlan, suggestPage, type PlanContext, type PlanPage } from './systemPlan';

const sources: HealthSource[] = [
    { id: 'zigbee.0.a.available', kind: 'reachable', title: 'A', deviceId: 'zigbee.0.a' },
    { id: 'zigbee.0.a.battery', kind: 'battery', title: 'A', deviceId: 'zigbee.0.a' },
    { id: 'zigbee.0.b.available', kind: 'reachable', title: 'B', deviceId: 'zigbee.0.b' },
    { id: 'system.adapter.zigbee.0.alive', kind: 'alive', title: 'Zigbee', instance: 'zigbee.0' },
    { id: 'system.adapter.hue.0.alive', kind: 'alive', title: 'Hue', instance: 'hue.0' },
];
const instances = [
    { id: 'zigbee.0', name: 'Zigbee', enabled: true, mode: 'daemon' },
    { id: 'hue.0', name: 'Hue', enabled: true, mode: 'daemon' },
    { id: 'web.0', name: 'Web', enabled: true, mode: 'daemon' },
];
const alive = (v: boolean) => ({ val: v, ack: true, ts: 0 });
const offline: Problem = { key: 'offline:zigbee.0.b', kind: 'offline', title: 'B', detail: 'Nicht erreichbar', deviceId: 'zigbee.0.b', sourceId: 'zigbee.0.b.available' };
const hueDown: Problem = { key: 'adapter:hue.0', kind: 'adapter', title: 'Hue', detail: 'Adapter läuft nicht', sourceId: 'system.adapter.hue.0.alive' };

const ctx = (problems: Problem[]): PlanContext => ({
    problems,
    sources,
    instances,
    connected: true,
    values: { 'system.adapter.zigbee.0.alive': alive(true), 'system.adapter.hue.0.alive': alive(!problems.includes(hueDown)), 'system.adapter.web.0.alive': alive(true) },
});

const node = (id: string, extra: object) => ({ id, x: 0, y: 0, w: 8, h: 3, ...extra }) as PlanPage['nodes'][number];

describe('nodeState', () => {
    it('adapters: one instance and all of them', () => {
        expect(nodeState(node('a', { kind: 'adapter', instance: 'zigbee.0' }), ctx([]))).toMatchObject({ status: 'ok', text: 'läuft' });
        expect(nodeState(node('a', { kind: 'adapter', instance: 'hue.0' }), ctx([hueDown]))).toMatchObject({ status: 'error' });
        expect(nodeState(node('a', { kind: 'adapter', instance: ALL_ADAPTERS }), ctx([hueDown]))).toMatchObject({ status: 'error', text: '2/3 laufen · aus: hue.0' });
        expect(nodeState(node('a', { kind: 'adapter', instance: ALL_ADAPTERS }), ctx([]))).toMatchObject({ status: 'ok', text: '3/3 laufen' });
    });

    it('all adapters: not green while one is down or has no value', () => {
        // alive false, but not reported (waiting time, ignored)
        const quiet = ctx([]);
        quiet.values['system.adapter.hue.0.alive'] = alive(false);
        expect(nodeState(node('a', { kind: 'adapter', instance: ALL_ADAPTERS }), quiet)).toMatchObject({ status: 'warn', text: '2/3 laufen · aus: hue.0' });
        // no alive value: counted apart, still ok
        const none = ctx([]);
        delete none.values['system.adapter.web.0.alive'];
        expect(nodeState(node('a', { kind: 'adapter', instance: ALL_ADAPTERS }), none)).toMatchObject({ status: 'ok', text: '2/3 laufen · ohne Status: web.0' });
    });

    it('problems no node shows', () => {
        const stray: Problem = { key: 'offline:alias.0.nas', kind: 'offline', title: 'Speicher', detail: 'Nicht erreichbar', sourceId: 'alias.0.netz.nas.reachable' };
        const plan = { version: 1 as const, pages: [{ id: 'p', title: 'P', links: [], nodes: [node('g', { kind: 'group', prefix: 'zigbee.0' }), node('a', { kind: 'adapter', instance: ALL_ADAPTERS })] }] };
        expect(uncoveredProblems(plan, [offline, hueDown, stray])).toEqual([stray]);
        expect(problemDeviceId(stray)).toBe('alias.0.netz.nas');
        expect(problemDeviceId(offline)).toBe('zigbee.0.b');
        expect(nodeCovers(node('d', { kind: 'device', deviceId: problemDeviceId(stray) }), stray)).toBe(true);
    });

    it('devices and groups', () => {
        expect(nodeState(node('d', { kind: 'device', deviceId: 'zigbee.0.b' }), ctx([offline]))).toMatchObject({ status: 'error', text: 'Nicht erreichbar' });
        expect(nodeState(node('d', { kind: 'device', deviceId: 'zigbee.0.a' }), ctx([offline]))).toMatchObject({ status: 'ok' });
        expect(nodeState(node('g', { kind: 'group', prefix: 'zigbee.0' }), ctx([offline]))).toMatchObject({ status: 'error', text: '2 Geräte · 1 offline' });
    });

    it('hosts: datapoint or the connection', () => {
        const c = ctx([]);
        c.values['ping.0.ccu'] = alive(false);
        expect(nodeState(node('h', { kind: 'host', stateId: 'ping.0.ccu' }), c).status).toBe('error');
        expect(nodeState(node('h', { kind: 'host', stateId: 'ping.0.ccu', invert: true }), c).status).toBe('ok');
        expect(nodeState(node('h', { kind: 'host' }), { ...c, connected: false }).status).toBe('error');
    });
});

describe('pageStates', () => {
    it('greys out what depends on a failed node', () => {
        const page: PlanPage = {
            id: 'p',
            title: 'x',
            nodes: [node('hue', { kind: 'adapter', instance: 'hue.0', label: 'Hue' }), node('dev', { kind: 'device', deviceId: 'zigbee.0.b' }), node('w', { kind: 'widget' })],
            links: [
                { id: 'l1', from: 'hue', to: 'dev' },
                { id: 'l2', from: 'dev', to: 'w' },
            ],
        };
        const s = pageStates(page, ctx([hueDown, offline]));
        expect(s.hue.status).toBe('error');
        expect(s.dev).toMatchObject({ status: 'blocked', cause: 'Hue' });
        expect(s.w.status).toBe('none');
        expect(linkStatus(page.links[0], s)).toBe('blocked');
        const s2 = pageStates(page, ctx([offline]));
        expect(linkStatus(page.links[0], s2)).toBe('broken');
    });
});

describe('helpers', () => {
    it('suggests ioBroker, all adapters, a column per category and the adapters with devices', () => {
        const typed = instances.map(i => ({ ...i, type: i.id === 'zigbee.0' ? 'hardware' : 'lighting' }));
        const p = suggestPage({ sources, instances: typed });
        expect(p.nodes.map(n => `${n.kind}:${n.instance ?? n.prefix ?? n.label}`)).toEqual([
            'host:ioBroker',
            'adapter:*',
            'label:Smarthome & Funk',
            'adapter:zigbee.0',
            'group:zigbee.0',
        ]);
        expect(p.links).toHaveLength(4);
    });

    it('splits a long column while there is room, and keeps big categories apart', () => {
        const many = Array.from({ length: 8 }, (_, k) => ({ id: `a${k}.0`, name: `A${k}`, enabled: true, mode: 'daemon', type: 'hardware' }));
        const src = many.map(i => ({ id: `${i.id}.d.available`, kind: 'reachable' as const, title: 'x', deviceId: `${i.id}.d` }));
        const heads = suggestPage({ sources: src, instances: many }).nodes.filter(n => n.kind === 'label').map(n => n.label);
        expect(heads).toEqual(['Smarthome & Funk', 'Smarthome & Funk (2)', 'Smarthome & Funk (3)', 'Smarthome & Funk (4)']);
    });

    it('routes lines at right angles', () => {
        // a column: down the spine left of the indented node, then into its side
        expect(linkPath({ x: 0, y: 0, w: 10, h: 2 }, { x: 2, y: 4, w: 8, h: 2 })).toEqual([
            { x: 1, y: 2 },
            { x: 1, y: 5 },
            { x: 2, y: 5 },
        ]);
        // a row below: the bus halfway between
        expect(linkPath({ x: 10, y: 0, w: 8, h: 2 }, { x: 0, y: 6, w: 10, h: 2 })).toEqual([
            { x: 14, y: 2 },
            { x: 14, y: 4 },
            { x: 5, y: 4 },
            { x: 5, y: 6 },
        ]);
        // side by side: straight
        expect(linkPath({ x: 0, y: 0, w: 4, h: 2 }, { x: 6, y: 0, w: 4, h: 2 })).toEqual([
            { x: 4, y: 1 },
            { x: 6, y: 1 },
        ]);
    });

    it('clips lines at the box border', () => {
        expect(edgePoint({ x: 0, y: 0, w: 4, h: 2 }, { x: 10, y: 1 })).toEqual({ x: 4, y: 1 });
    });

    it('reads stored plans tolerantly', () => {
        expect(parsePlan('kaputt')).toBeNull();
        expect(parsePlan(JSON.stringify({ pages: [{ id: 'p', title: 'A', nodes: [{ id: 'n', kind: 'quatsch' }, { id: 'm', kind: 'host' }], links: 'x' }] }))?.pages[0]).toMatchObject({
            nodes: [{ id: 'm' }],
            links: [],
        });
    });
});

describe('planCovers', () => {
    const battery: Problem = { key: 'battery:hm.0.x', kind: 'battery', title: 'X', detail: 'Batterie 5 %', deviceId: 'hm-rpc.0.x', sourceId: 'hm-rpc.0.x.0.LOW_BAT' };
    const page = (nodes: PlanPage['nodes']): PlanPage => ({ id: 'p', title: 'P', nodes, links: [] });
    const plan = (nodes: PlanPage['nodes']) => ({ version: 1 as const, pages: [page(nodes)] });
    it('only problems of nodes in the plan', () => {
        const pl = plan([node('a', { kind: 'adapter', instance: 'hue.0' }), node('g', { kind: 'group', prefix: 'zigbee.0' })]);
        expect(planCovers(pl, hueDown)).toBe(true);
        expect(planCovers(pl, offline)).toBe(true);
        expect(planCovers(pl, battery)).toBe(false);
        expect(planCovers(null, hueDown)).toBe(false);
    });
    it('all adapters, single devices, widgets do not count', () => {
        expect(planCovers(plan([node('a', { kind: 'adapter', instance: ALL_ADAPTERS })]), hueDown)).toBe(true);
        expect(planCovers(plan([node('a', { kind: 'adapter', instance: ALL_ADAPTERS })]), offline)).toBe(false);
        expect(planCovers(plan([node('d', { kind: 'device', deviceId: 'hm-rpc.0.x' })]), battery)).toBe(true);
        expect(planCovers(plan([node('w', { kind: 'widget' }), node('h', { kind: 'host' })]), hueDown)).toBe(false);
    });
    it('a node with reporting off reports nothing, another node still can', () => {
        expect(planCovers(plan([node('g', { kind: 'group', prefix: 'zigbee.0', noReport: true })]), offline)).toBe(false);
        expect(planCovers(plan([node('g', { kind: 'group', prefix: 'zigbee.0', noReport: true }), node('d', { kind: 'device', deviceId: 'zigbee.0.b' })]), offline)).toBe(true);
    });
    it('nodeCovers matches what the node shows', () => {
        expect(nodeCovers(node('a', { kind: 'adapter', instance: 'zigbee.0' }), hueDown)).toBe(false);
        expect(nodeCovers(node('g', { kind: 'group', prefix: 'hue.0' }), hueDown)).toBe(false);
    });
});

describe('node links', () => {
    it('opens web addresses only', () => {
        expect(planLinkUrl('192.168.1.20')).toBe('http://192.168.1.20/');
        expect(planLinkUrl('fritz.box/login')).toBe('http://fritz.box/login');
        expect(planLinkUrl('https://homematic.local:8181')).toBe('https://homematic.local:8181/');
        expect(planLinkUrl('javascript:alert(1)')).toBeNull();
        expect(planLinkUrl('  ')).toBeNull();
        expect(planLinkUrl(undefined)).toBeNull();
    });
    it('builds the admin page of an instance', () => {
        expect(adminInstanceUrl('zigbee.0', { protocol: 'http:', hostname: '192.168.1.5' })).toBe('http://192.168.1.5:8081/#tab-instances/config/system.adapter.zigbee.0');
    });
});

describe('widget nodes', () => {
    const cell = { w: 96, h: 72, gap: 8 };
    it('span as many menu cells as fit the node', () => {
        expect(widgetCells({ w: 5, h: 4 }, cell)).toEqual({ w: 1, h: 1 });
        expect(widgetCells({ w: 10, h: 8 }, cell)).toEqual({ w: 2, h: 2 });
        expect(widgetCells({ w: 15, h: 8 }, cell)).toEqual({ w: 3, h: 2 });
        expect(widgetCells({ w: 2, h: 2 }, cell)).toEqual({ w: 1, h: 1 });
    });
    it('a node for a widget size gives that size back', () => {
        for (const [w, h] of [[1, 1], [2, 1], [2, 2], [3, 2], [4, 4]]) expect(widgetCells(widgetNodeSize(w, h, cell), cell)).toEqual({ w, h });
    });
});

describe('device node with any datapoint', () => {
    const at = (val: unknown) => ({ val, ack: true, ts: 0, lc: 0 }) as never;
    it('reads yes/no, numbers and status texts', () => {
        expect(datapointStatus(at(true))).toEqual({ status: 'ok', text: 'ok' });
        expect(datapointStatus(at(false))).toEqual({ status: 'error', text: 'gestört' });
        expect(datapointStatus(at(true), true).status).toBe('error');
        expect(datapointStatus(at('online'))).toEqual({ status: 'ok', text: 'online' });
        expect(datapointStatus(at('Offline'))).toEqual({ status: 'error', text: 'Offline' });
        expect(datapointStatus(at(0)).status).toBe('error');
        expect(datapointStatus(at('12'))).toEqual({ status: 'ok', text: '12' });
        expect(datapointStatus(undefined).status).toBe('unknown');
    });
    it('shows the datapoint without a device', () => {
        const ctx = { problems: [], sources: [], instances: [], values: { 'ping.0.nas': at(false) }, connected: true } as PlanContext;
        const n = { id: 'd', kind: 'device' as const, x: 0, y: 0, w: 8, h: 3, stateId: 'ping.0.nas' };
        expect(nodeState(n, ctx)).toMatchObject({ status: 'error', text: 'gestört' });
        expect(nodeState({ ...n, stateId: undefined }, ctx).text).toBe('kein Gerät gewählt');
    });
});

describe('planMutes', () => {
    const node = (extra: object) => ({ id: 'n', x: 0, y: 0, w: 4, h: 2, ...extra });
    const plan = (nodes: object[]) => ({ version: 1 as const, pages: [{ id: 'p', title: 'P', links: [], nodes }] }) as never;
    const lamp: Problem = { key: 'offline:hue.0.lampe', kind: 'offline', title: 'Lampe', detail: 'x', deviceId: 'hue.0.lampe', sourceId: 'hue.0.lampe.reachable' };
    it('mutes the problems of a node with notifications off', () => {
        expect(planMutes(plan([node({ kind: 'device', deviceId: 'hue.0.lampe' })]), lamp)).toBe(false);
        expect(planMutes(plan([node({ kind: 'device', deviceId: 'hue.0.lampe', noNotify: true })]), lamp)).toBe(true);
        expect(planMutes(plan([node({ kind: 'group', prefix: 'hue.0', noNotify: true })]), lamp)).toBe(true);
        expect(planMutes(plan([node({ kind: 'group', prefix: 'zigbee.0', noNotify: true })]), lamp)).toBe(false);
        // a host's own status datapoint
        const host: Problem = { key: 'offline:plan:ping.0.nas', kind: 'offline', title: 'NAS', detail: 'x', sourceId: 'ping.0.nas' };
        expect(planMutes(plan([node({ kind: 'host', stateId: 'ping.0.nas', noNotify: true })]), host)).toBe(true);
        expect(planMutes(null, lamp)).toBe(false);
    });
});

describe('line routes', () => {
    // a parent and two children right beside it, stacked: like a music server and its players
    const server = { x: 2, y: 1, w: 9, h: 3 };
    const bad = { x: 13, y: 6, w: 6, h: 3 };
    const garten = { x: 13, y: 11, w: 6, h: 3 };
    it('hangs children beside the parent on a shared trunk, entering from the side', () => {
        const a = linkRoute(server, bad);
        const b = linkRoute(server, garten);
        expect(a.points).toEqual([{ x: 6.5, y: 4 }, { x: 6.5, y: 5 }, { x: 12, y: 5 }, { x: 12, y: 7.5 }, { x: 13, y: 7.5 }]);
        expect(b.points).toEqual([{ x: 6.5, y: 4 }, { x: 6.5, y: 5 }, { x: 12, y: 5 }, { x: 12, y: 12.5 }, { x: 13, y: 12.5 }]);
        // nothing of the line to Garten runs through Bad
        const inside = (p: { x: number; y: number }, n: typeof bad) => p.x > n.x && p.x < n.x + n.w && p.y > n.y && p.y < n.y + n.h;
        expect(b.points.some(p => inside(p, bad))).toBe(false);
        expect(a.bend).toMatchObject({ axis: 'x', value: 12 });
        // the trunk moved
        expect(linkRoute(server, bad, 1, { bend: 11.5 }).points[2]).toEqual({ x: 11.5, y: 5 });
    });
    it('angled and straight lines, sides chosen by hand', () => {
        // angled: from the parent's bottom into the child's top, the middle part movable
        const angled = linkRoute(server, bad, 1, { route: 'angled' });
        expect(angled.points).toEqual([{ x: 6.5, y: 4 }, { x: 6.5, y: 5 }, { x: 16, y: 5 }, { x: 16, y: 6 }]);
        expect(linkRoute(server, bad, 1, { route: 'angled', bend: 4.5 }).points[1]).toEqual({ x: 6.5, y: 4.5 });
        // right side into the left side: the middle part is vertical
        const sides = linkRoute(server, bad, 1, { fromSide: 'right', toSide: 'left' });
        expect(sides.points).toEqual([{ x: 11, y: 2.5 }, { x: 12, y: 2.5 }, { x: 12, y: 7.5 }, { x: 13, y: 7.5 }]);
        expect(sides.bend?.axis).toBe('x');
        // bottom into the left side: one corner
        expect(linkRoute(server, bad, 1, { fromSide: 'bottom', toSide: 'left' }).points).toEqual([{ x: 6.5, y: 4 }, { x: 6.5, y: 7.5 }, { x: 13, y: 7.5 }]);
        // straight from border to border
        expect(linkRoute(server, bad, 1, { route: 'straight' }).points).toHaveLength(2);
        expect(linkRoute(server, bad, 1, { route: 'straight', fromSide: 'right', toSide: 'top' }).points).toEqual([{ x: 11, y: 2.5 }, { x: 16, y: 6 }]);
    });
});

describe('merging plans of two screens', () => {
    const page = (id: string, nodes: string[] = [], title = id) => ({ id, title, nodes: nodes.map(n => ({ id: n, kind: 'device' as const, label: n, x: 0, y: 0, w: 4, h: 2 })), links: [] as { id: string; from: string; to: string }[] });
    const plan = (...pages: ReturnType<typeof page>[]) => ({ version: 1 as const, pages });
    it('keeps a page another screen added meanwhile (the lost "EDV" tab)', () => {
        const base = plan(page('system', ['a']));
        const theirs = plan(page('system', ['a']), page('edv', ['x']));
        // this screen still had the old plan and moved a node
        const mine = plan({ ...page('system', ['a']), nodes: [{ ...page('system', ['a']).nodes[0], x: 5 }] });
        const r = mergePlans(base, mine, theirs);
        expect(r.pages.map(p => p.id)).toEqual(['system', 'edv']);
        expect(r.pages[0].nodes[0].x).toBe(5);
    });
    it('a page removed on one side stays removed, unless the other changed it', () => {
        const base = plan(page('system'), page('edv', ['x']));
        expect(mergePlans(base, plan(page('system')), base).pages.map(p => p.id)).toEqual(['system']);
        expect(mergePlans(base, base, plan(page('system'))).pages.map(p => p.id)).toEqual(['system']);
        // removed there, but changed here: kept
        expect(mergePlans(base, plan(page('system'), page('edv', ['x', 'y'])), plan(page('system'))).pages.map(p => p.id)).toEqual(['system', 'edv']);
    });
    it('the same page changed on both screens: both nodes, the title of this screen', () => {
        const base = plan(page('system', ['a']));
        const mine = plan(page('system', ['a', 'b'], 'Haus'));
        const theirs = plan(page('system', ['a', 'c']));
        const r = mergePlans(base, mine, theirs);
        expect(r.pages[0].nodes.map(n => n.id).sort()).toEqual(['a', 'b', 'c']);
        expect(r.pages[0].title).toBe('Haus');
        // a line to a node removed on the other screen goes with it
        const withLink = { ...page('system', ['a', 'b']), links: [{ id: 'l', from: 'a', to: 'b' }] };
        const r2 = mergePlans(plan(page('system', ['a', 'b'])), plan(withLink), plan(page('system', ['a'])));
        expect(r2.pages[0].links).toEqual([]);
    });
    it('nothing changed elsewhere: this screen as it is; no file yet: this screen', () => {
        const base = plan(page('system', ['a']));
        const mine = plan(page('system', ['a', 'b']), page('neu'));
        expect(mergePlans(base, mine, base)).toEqual(mine);
        expect(mergePlans(null, mine, null)).toEqual(mine);
    });
});

describe('Unraid widget in the plan', () => {
    const tower = node('tower', { kind: 'widget', item: { id: 'u', kind: 'unraid', label: 'Tower', x: 0, y: 0, w: 4, h: 3 } });
    const other = node('nas', { kind: 'widget', item: { id: 'u2', kind: 'unraid', label: 'NAS', unraidInstance: 'unraid.1', x: 0, y: 0, w: 4, h: 3 } });
    const thermo = node('th', { kind: 'widget', item: { id: 't', kind: 'thermostat', label: 'Bad', x: 0, y: 0, w: 2, h: 2 } });
    const hot: Problem = { key: 'unraid:unraid.0.array.disks.disk2:temp', kind: 'error', title: 'Tower: Disk 2', detail: 'Zu heiß: 58 °C', sourceId: 'unraid.0.array.disks.disk2.temp' };
    const stopped: Problem = { key: 'unraid:unraid.0:array', kind: 'error', title: 'Tower: Array', detail: 'Array gestoppt', sourceId: 'unraid.0.array.state' };
    const adapterDown: Problem = { key: 'adapter:unraid.0', kind: 'adapter', title: 'Unraid', detail: 'Adapter läuft nicht', sourceId: 'system.adapter.unraid.0.alive' };
    const plan = (...nodes: PlanPage['nodes']) => ({ version: 1 as const, pages: [{ id: 'p', title: 'EDV', nodes, links: [] }] });

    it('covers its own server and adapter (default unraid.0), not another instance; other widgets cover nothing', () => {
        expect(nodeCovers(tower, hot)).toBe(true);
        expect(nodeCovers(tower, stopped)).toBe(true);
        expect(nodeCovers(tower, adapterDown)).toBe(true);
        expect(nodeCovers(other, hot)).toBe(false);
        expect(nodeCovers(tower, hueDown)).toBe(false);
        expect(nodeCovers(thermo, hot)).toBe(false);
    });
    it('"only what the plan covers": Unraid problems are reported with the widget alone; not with "do not report"', () => {
        expect(planCovers(plan(tower), hot)).toBe(true);
        expect(uncoveredProblems(plan(tower), [hot, hueDown])).toEqual([hueDown]);
        expect(planCovers(plan(thermo), hot)).toBe(false);
        expect(planCovers(plan({ ...tower, noReport: true }), hot)).toBe(false);
        expect(planMutes(plan({ ...tower, noNotify: true }), hot)).toBe(true);
    });
    it('yellow for a disk or an alert, red when the server is gone; only red greys what hangs on it', () => {
        expect(nodeState(tower, ctx([])).status).toBe('ok');
        expect(nodeState(tower, ctx([hot]))).toMatchObject({ status: 'warn', text: '1 Problem' });
        expect(nodeState(tower, ctx([hot, stopped])).status).toBe('error');
        expect(nodeState(tower, ctx([adapterDown])).status).toBe('error');
        expect(nodeState(thermo, ctx([hot])).status).toBe('none');
        const tv = node('tv', { kind: 'device', label: 'TV Server', stateId: 'ping.0.tv' });
        const page: PlanPage = { id: 'p', title: 'EDV', nodes: [tower, tv], links: [{ id: 'l', from: 'tower', to: 'tv' }] };
        const c = (problems: Problem[]) => ({ ...ctx(problems), values: { ...ctx(problems).values, 'ping.0.tv': alive(true) } });
        expect(pageStates(page, c([hot])).tv.status).toBe('ok');
        expect(pageStates(page, c([adapterDown])).tv).toMatchObject({ status: 'blocked', cause: 'Tower' });
        expect(pageStates(page, { ...c([adapterDown]), values: { ...c([]).values, 'ping.0.tv': alive(true), 'unraid.0.server.name': { val: 'Schuppen', ack: true, ts: 0 } } }).tv.cause).toBe('Schuppen');
    });
});
