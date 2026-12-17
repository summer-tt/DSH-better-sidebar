import type { SidebarSessionList } from '../../shared/context-types.ts';
import type { Context, SidebarClientJobsService, SidebarJobsSnapshot } from '../../shared/context-types.ts';
import { type TreeJob } from './subagent-jobs.ts';
/**
 * The client jobs service, when this deployment mounts the host jobs UI.
 * @param ctx - the client context.
 */
export declare function clientJobs(ctx: Context): SidebarClientJobsService | undefined;
/**
 * Subscribe to the jobs snapshot (roster + observations).
 * @param jobs - the client jobs service (absent → an empty snapshot forever).
 */
export declare function useJobsSnapshot(jobs: SidebarClientJobsService | undefined): SidebarJobsSnapshot;
/**
 * Keep the routing root first. A legacy Core watches at most four sessions,
 * including the active session that may already have an auto-open watcher.
 * Make every other member reachable even when an entire page has no jobs.
 */
export declare function jobPages(ids: ReadonlySet<string>, root: string | undefined, current: string, batch: boolean): string[][];
/** Subscribe to the visible roster. Only a missing API enables single watches. */
export declare function useJobWatchers(jobs: SidebarClientJobsService | undefined, snapshot: SidebarJobsSnapshot, treeIds: ReadonlySet<string>, root: string | undefined, current: string, active: boolean): {
    ids: Set<string>;
    status: "error" | "ready" | "loading" | undefined;
    page: number;
    pages: string[][];
    selectPage: (index: number) => void;
    retry: () => void;
};
/**
 * Observe ONE job's output while its panel is open; the release runs on close.
 * @param jobs - the client jobs service.
 * @param ownerSessionId - the session the roster carried the job under.
 * @param jobId - the observed job (undefined closes the observation).
 */
export declare function useJobObservation(jobs: SidebarClientJobsService | undefined, ownerSessionId: string | undefined, jobId: string | undefined): void;
/**
 * One job's rows as the drawer renders them, deduped across the tree.
 *
 * Locally an unowned job can occur in every roster. Keep only the first copy,
 * and use its watched session for observation and cancellation. Remote jobs
 * must carry an owner. Owned jobs are always addressed by that owner's id.
 *
 * @param snapshot - the client service snapshot.
 * @param byId - the session mirror (owner labels).
 * @param treeIds - the current page of the tree's session ids.
 */
export declare function collectRows(snapshot: SidebarJobsSnapshot, byId: SidebarSessionList['byId'], treeIds: ReadonlySet<string>): TreeJob[];
