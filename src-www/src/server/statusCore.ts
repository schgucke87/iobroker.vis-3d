/**
 * The system status for the adapter process (lib/status-core.cjs, built by
 * vite.server.config.ts): the same sources, problems and plan rules as in the
 * browser, so the adapter can watch and send notifications when no screen is open.
 */
import type { DatapointInfo, InstanceInfo, StateInfo } from '../iobroker/backend';
import { datapointsFromObjects, instancesFromObjects } from '../iobroker/objectInfo';
import { applyAcks, healthOptions, healthProblems, healthSources, kindEnabled, planSources, pruneAcks, SOURCE_PROBLEM, type HealthAcks, type HealthSource, type Problem } from '../model/health';
import { statusNotification } from '../model/notifications';
import { parsePlan, planCovers, planMutes, type SystemPlan } from '../model/systemPlan';
import type { HealthSettings, Project } from '../model/types';

export { datapointsFromObjects, instancesFromObjects, parsePlan, pruneAcks, statusNotification };

export const healthSettingsOf = (p: Project | null | undefined): HealthSettings => p?.style?.health ?? {};

/** Whether the adapter watches at all: the system status and its notifications on. */
export function statusWatched(p: Project | null | undefined): boolean {
    const s = healthSettingsOf(p);
    return !!p && s.enabled !== false && s.notify !== false;
}

/** The datapoints telling about problems, as the browser finds them (plus status datapoints entered at plan nodes). */
export function statusSources(datapoints: DatapointInfo[], instances: InstanceInfo[], project: Project, plan: SystemPlan | null): HealthSource[] {
    const auto = healthSources(datapoints, instances, healthOptions(project));
    const nodes = (plan?.pages ?? []).flatMap(pg => pg.nodes);
    return [...auto, ...planSources(nodes, auto)];
}

/** Datapoints to subscribe for these sources and settings. */
export function watchedIds(sources: HealthSource[], settings: HealthSettings): string[] {
    return [...new Set(sources.filter(s => s.kind === 'plan' || kindEnabled(settings, SOURCE_PROBLEM[s.kind])).flatMap(s => [s.id, ...(s.extraIds ?? [])]))];
}

export interface StatusResult {
    /** All current problems (acknowledged ones marked). */
    all: Problem[];
    /** What the system status reports (with "only what the plan covers"). */
    problems: Problem[];
}

export function statusProblems(sources: HealthSource[], values: Record<string, StateInfo | null | undefined>, settings: HealthSettings, acks: HealthAcks, plan: SystemPlan | null, now = Date.now()): StatusResult {
    const all = applyAcks(healthProblems(sources, values, settings, now), acks);
    const problems = settings.planOnly ? all.filter(p => planCovers(plan, p)) : all;
    return { all, problems };
}

/**
 * The notifications for a new look at the problems: each open problem that no plan
 * node mutes (the adapter sends each occurrence once), and – with "notify when solved" –
 * those that went away since the previous look.
 */
export function statusMessages(prev: StatusResult | null, cur: StatusResult, settings: HealthSettings, plan: SystemPlan | null) {
    const out: ReturnType<typeof statusNotification>[] = [];
    for (const p of cur.problems) if (!p.acked && !planMutes(plan, p)) out.push(statusNotification(p));
    if (prev && settings.notifySolved) {
        const now = new Set(cur.all.map(p => p.key));
        const ignored = new Set(settings.ignore ?? []);
        const reported = new Set(prev.problems.map(p => p.key));
        for (const p of prev.all) if (!now.has(p.key) && reported.has(p.key) && !ignored.has(p.key) && !p.acked && !planMutes(plan, p)) out.push(statusNotification(p, true));
    }
    return out;
}
