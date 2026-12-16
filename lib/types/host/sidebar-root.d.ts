import type { Context } from '../shared/context-types.ts';
export type SidebarRoot = (sessionId: string, clientCwd?: string) => Promise<string>;
/** Share only concurrent resolutions for the same mount, mode, session and fallback.
 * A mode switch must never join the preceding Git scan. Once settled, the next
 * request re-reads the host's committed working directory (including `cd`). */
export declare function createSidebarRoot(ctx: Context, followsWorktree: () => boolean): SidebarRoot;
