'use strict';
/**
 * Watches the system status in the adapter process and sends its notifications –
 * also when no vis-3d screen is open. The rules are the browser's own
 * (lib/status-core.cjs is built from src-www/src/server/statusCore.ts); the settings
 * come from the project (Gestaltung → Systemstatus), the system plan and the
 * acknowledgements in the instance's file storage.
 */
const core = require('./status-core.cjs');

const CONFIG_EVERY = 60 * 1000;
const OBJECTS_EVERY = 30 * 60 * 1000;
const CHECK_EVERY = 15 * 1000;
/** After a change of a watched value: look again a moment later (values often change in bursts). */
const SETTLE = 2000;

class StatusWatcher {
    /**
     * @param adapter the vis-3d adapter
     * @param send    sends one notification (with dedupe key), returns the adapter's answer
     */
    constructor(adapter, send) {
        this.adapter = adapter;
        this.send = send;
        this.project = null;
        this.plan = null;
        this.acks = {};
        this.datapoints = null;
        this.instances = [];
        this.sources = [];
        this.ids = new Set();
        this.values = {};
        this.prev = null;
        /** Dedupe keys handed to the adapter already in this run (it remembers them itself too). */
        this.handed = new Set();
        this.timers = [];
        this.queued = null;
        this.configKey = '';
    }

    async start() {
        await this.loadConfig();
        await this.loadObjects();
        await this.rebuild();
        this.timers.push(setInterval(() => void this.loadConfig().then(changed => changed && this.rebuild()).catch(e => this.warn('Einstellungen', e)), CONFIG_EVERY));
        this.timers.push(setInterval(() => void this.loadObjects().then(() => this.rebuild()).catch(e => this.warn('Objekte', e)), OBJECTS_EVERY));
        this.timers.push(setInterval(() => void this.check(), CHECK_EVERY));
        // the browsers on the own web server subscribe and unsubscribe through the same adapter:
        // their unsubscribing can drop one of ours – so the values are read now and then, the
        // subscriptions renewed
        this.timers.push(setInterval(() => void this.refreshValues().catch(e => this.warn('Werte', e)), 60 * 1000));
        this.timers.push(setInterval(() => void this.resubscribe().catch(e => this.warn('Abos', e)), 10 * 60 * 1000));
    }

    stop() {
        for (const t of this.timers) clearInterval(t);
        clearTimeout(this.queued);
        this.timers = [];
    }

    warn(what, e) {
        this.adapter.log.warn(`Systemstatus – ${what}: ${e?.message ?? e}`);
    }

    get watching() {
        return core.statusWatched(this.project);
    }

    async readText(file) {
        try {
            const res = await this.adapter.readFileAsync(this.adapter.namespace, file);
            const data = res?.file ?? res;
            return data === undefined || data === null ? null : data.toString();
        } catch {
            return null;
        }
    }

    /** Project settings, system plan and acknowledgements; true when something the status depends on changed. */
    async loadConfig() {
        const text = await this.readText('main/project.json');
        let project = null;
        try {
            project = text ? JSON.parse(text) : null;
        } catch {
            project = null;
        }
        const plan = core.parsePlan(await this.readText('system-plan.json'));
        let acks = {};
        try {
            const t = await this.readText('health-ack.json');
            acks = core.pruneAcks(t ? JSON.parse(t) : {});
        } catch {
            acks = {};
        }
        // only what the status depends on (not every change of the house)
        const key = JSON.stringify([project?.style?.health, project?.style?.energy, robotsOf(project), plan, acks]);
        const changed = key !== this.configKey;
        this.configKey = key;
        this.project = project;
        this.plan = plan;
        this.acks = acks;
        return changed;
    }

    async loadObjects() {
        if (!this.watching) return;
        const a = this.adapter;
        const [states, channels, devices, enums, instances] = await Promise.all([
            a.getForeignObjectsAsync('*', 'state'),
            a.getForeignObjectsAsync('*', 'channel'),
            a.getForeignObjectsAsync('*', 'device'),
            a.getEnumsAsync(['rooms', 'functions']),
            a.getForeignObjectsAsync('system.adapter.*', 'instance'),
        ]);
        this.datapoints = core.datapointsFromObjects({ states, channels, devices, rooms: enums?.['enum.rooms'] ?? {}, functions: enums?.['enum.functions'] ?? {} });
        this.instances = core.instancesFromObjects(instances);
    }

    /** Sources and subscriptions after a change of settings or objects. */
    async rebuild() {
        const a = this.adapter;
        if (!this.watching) {
            if (this.ids.size) await a.unsubscribeForeignStatesAsync([...this.ids]).catch(() => undefined);
            this.ids = new Set();
            this.sources = [];
            this.prev = null;
            return;
        }
        if (!this.datapoints) await this.loadObjects();
        this.sources = core.statusSources(this.datapoints ?? [], this.instances, this.project, this.plan);
        const ids = new Set(core.watchedIds(this.sources, core.healthSettingsOf(this.project)));
        const gone = [...this.ids].filter(id => !ids.has(id));
        const added = [...ids].filter(id => !this.ids.has(id));
        if (gone.length) await a.unsubscribeForeignStatesAsync(gone).catch(() => undefined);
        if (added.length) {
            await a.subscribeForeignStatesAsync(added);
            for (let i = 0; i < added.length; i += 500) Object.assign(this.values, await a.getForeignStatesAsync(added.slice(i, i + 500)));
        }
        for (const id of gone) delete this.values[id];
        this.ids = ids;
        a.log.debug(`Systemstatus: ${this.sources.length} Quellen, ${ids.size} Datenpunkte`);
        await this.check();
    }

    async refreshValues() {
        if (!this.watching || !this.ids.size) return;
        const ids = [...this.ids];
        for (let i = 0; i < ids.length; i += 500) Object.assign(this.values, await this.adapter.getForeignStatesAsync(ids.slice(i, i + 500)));
    }

    async resubscribe() {
        if (this.watching && this.ids.size) await this.adapter.subscribeForeignStatesAsync([...this.ids]);
    }

    onStateChange(id, state) {
        if (!this.ids.has(id)) return false;
        this.values[id] = state;
        if (!this.queued) this.queued = setTimeout(() => ((this.queued = null), void this.check()), SETTLE);
        return true;
    }

    async check() {
        if (!this.watching || !this.sources.length) return;
        const settings = core.healthSettingsOf(this.project);
        const cur = core.statusProblems(this.sources, this.values, settings, this.acks, this.plan);
        const messages = core.statusMessages(this.prev, cur, settings, this.plan);
        this.prev = cur;
        for (const msg of messages) {
            if (this.handed.has(msg.dedupe)) continue;
            this.handed.add(msg.dedupe);
            try {
                const res = await this.send(msg);
                if (res?.result === 'ok') this.adapter.log.info(`Systemstatus: ${msg.title} – ${msg.text}`);
            } catch (e) {
                this.handed.delete(msg.dedupe);
                this.warn('Benachrichtigung', e);
            }
        }
    }
}

/** Robot datapoints of the project (they are sources too). */
function robotsOf(project) {
    const out = [];
    for (const f of project?.floors ?? []) for (const o of Object.values(f.objects ?? {})) for (const b of o.behaviors ?? []) if (b.type === 'robot') out.push([b.statusId, b.errorId, b.batteryId]);
    return out;
}

module.exports = { StatusWatcher };
