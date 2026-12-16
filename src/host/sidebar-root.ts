import type { Context } from '../shared/context-types.ts'
import { activeWorktreeRootOf } from './fs/active-worktree.ts'
import { sessionCwdOf } from './session-cwd.ts'

export type SidebarRoot = (sessionId: string, clientCwd?: string) => Promise<string>

/** Share only concurrent resolutions for the same mount, mode, session and fallback.
 * A mode switch must never join the preceding Git scan. Once settled, the next
 * request re-reads the host's committed working directory (including `cd`). */
export function createSidebarRoot(ctx: Context, followsWorktree: () => boolean): SidebarRoot {
  const inFlight = new Map<string, Promise<string>>()
  return (sessionId, clientCwd) => {
    const follow = followsWorktree()
    const key = JSON.stringify([sessionId, clientCwd ?? '', follow])
    const pending = inFlight.get(key)
    if (pending !== undefined) return pending
    const resolution = sessionCwdOf(ctx, sessionId, clientCwd)
      .then(base => follow ? activeWorktreeRootOf(ctx, sessionId, base) : base)
      .finally(() => { inFlight.delete(key) })
    inFlight.set(key, resolution)
    return resolution
  }
}
