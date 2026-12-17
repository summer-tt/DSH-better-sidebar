/**
 * The Tasks page's read of the HOST's client jobs service (`ctx.jobs`).
 *
 * The plugin used to carry its own three-route jobs transport: a per-session
 * `jobs.list` fan-out every 3s, a `job_output` trace replayed from the owner
 * session's event log (the registry's only read is the model's CONSUMING
 * cursor, which a human pane must never move), and a kill passthrough. The
 * host service replaces all three — and this module is the whole data layer of
 * that swap, kept apart from the DRAWER so the auto-open trigger in
 * `shell/use-host-feeds.ts` reads the same feed the page renders.
 *
 * Structural detection only (the plugin never imports the host package): a
 * deployment without the service sees `undefined` and renders no jobs surface.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { SidebarSessionList } from '../../shared/context-types.ts'
import type {
  Context,
  SidebarClientJobsService,
  SidebarJobsSnapshot,
} from '../../shared/context-types.ts'
import { type TreeJob } from './subagent-jobs.ts'

/** The empty snapshot a deployment without the jobs service reads. */
const EMPTY_JOBS: SidebarJobsSnapshot = { rows: {}, observed: {} }

/**
 * The client jobs service, when this deployment mounts the host jobs UI.
 * @param ctx - the client context.
 */
export function clientJobs(ctx: Context): SidebarClientJobsService | undefined {
  const service = ctx.get('jobs') as SidebarClientJobsService | undefined
  if (service === undefined) return undefined
  if (typeof service.watchRows !== 'function' || typeof service.observe !== 'function') return undefined
  if (typeof service.kill !== 'function' || service.state === undefined) return undefined
  return service
}

/**
 * Subscribe to the jobs snapshot (roster + observations).
 * @param jobs - the client jobs service (absent → an empty snapshot forever).
 */
export function useJobsSnapshot(jobs: SidebarClientJobsService | undefined): SidebarJobsSnapshot {
  const subscribe = useMemo(
    () => (callback: () => void) => (jobs === undefined ? () => {} : jobs.state.subscribe(callback)),
    [jobs],
  )
  const read = useCallback(() => (jobs === undefined ? EMPTY_JOBS : jobs.state.getSnapshot()), [jobs])
  return useSyncExternalStore(subscribe, read)
}

const BATCH_LIMIT = 4096
const LEGACY_LIMIT = 4
const MEMBERSHIP_DELAY_MS = 80

/** Zen's prefix is the only part of a session id that identifies the Host. */
function hostPrefix(id: string): string | undefined {
  return /^zr~[^~]+~/.exec(id)?.[0]
}

/**
 * Keep the routing root first. A legacy Core watches at most four sessions,
 * including the active session that may already have an auto-open watcher.
 * Make every other member reachable even when an entire page has no jobs.
 */
export function jobPages(
  ids: ReadonlySet<string>, root: string | undefined, current: string, batch: boolean,
): string[][] {
  if (!root || !ids.has(root)) return []
  const host = hostPrefix(root)
  const limit = batch ? BATCH_LIMIT : LEGACY_LIMIT
  const members = [...ids].filter(id => id !== '' && hostPrefix(id) === host).sort()
  const first = !batch && members.length > limit && members.includes(current) ? current : root
  const others = members.filter(id => id !== first)
  if (members.length <= limit) return [[first, ...others]]
  const pages: string[][] = []
  for (let start = 0; start < others.length; start += limit - 1) {
    pages.push([first, ...others.slice(start, start + limit - 1)])
  }
  return pages
}

/**
 * Coalesce bursts of new descendants, without postponing a switch indefinitely.
 * The rendered rows always use the current membership. Only the subscription
 * lags, and never across a tree switch, page change, retry or hide.
 */
function useMembershipKey(scope: string, key: string): string {
  const [applied, setApplied] = useState({ scope, key })
  const latest = useRef(key)
  useEffect(() => { latest.current = key }, [key])
  const changed = applied.scope === scope && applied.key !== key
  useEffect(() => {
    if (applied.scope !== scope) {
      setApplied({ scope, key: latest.current })
    } else if (changed) {
      const timer = window.setTimeout(() => {
        setApplied({ scope, key: latest.current })
      }, MEMBERSHIP_DELAY_MS)
      return () => { window.clearTimeout(timer) }
    }
  }, [applied.scope, scope, changed])
  return changed ? applied.key : key
}

/** Subscribe to the visible roster. Only a missing API enables single watches. */
export function useJobWatchers(
  jobs: SidebarClientJobsService | undefined,
  snapshot: SidebarJobsSnapshot,
  treeIds: ReadonlySet<string>,
  root: string | undefined,
  current: string,
  active: boolean,
) {
  // Releasing an unsupported batch clears its state. Remember the result only
  // for this visible tree, and negotiate again on the next visit.
  const [legacy, setLegacy] = useState<{ jobs: SidebarClientJobsService; root: string }>()
  const batch = typeof jobs?.watchRowsMany === 'function'
    && !(legacy?.jobs === jobs && legacy.root === root)
  const pages = useMemo(() => jobs === undefined ? [] : jobPages(treeIds, root, current, batch),
    [jobs, treeIds, root, current, batch])
  const first = pages[0]?.[0]
  const [selection, select] = useState({ first, index: 0 })
  const page = selection.first === first ? Math.min(selection.index, Math.max(0, pages.length - 1)) : 0
  const [attempt, setAttempt] = useState(0)
  // Session ids can contain commas. Canonical order and a lossless key keep
  // summary-only changes from reopening the same batch.
  const ids = useMemo(() => new Set(pages[page]), [pages, page])
  const requested = useMemo(() => JSON.stringify(pages[page] ?? []), [pages, page])
  const enabled = active && jobs !== undefined && ids.size > 0
  const scope = JSON.stringify([root, first, page, attempt, enabled, batch])
  const key = useMembershipKey(scope, requested)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!enabled || jobs === undefined || !root || (legacy && (legacy.jobs !== jobs || legacy.root !== root))) {
      setLegacy(undefined)
    } else if (batch && snapshot.rowStates?.[root] === 'unsupported') {
      setLegacy({ jobs, root })
    }
  }, [enabled, jobs, root, legacy, batch, snapshot.rowStates])
  useEffect(() => {
    setFailed(false)
    if (jobs === undefined || !enabled) return
    const members = JSON.parse(key) as string[]
    const releases: Array<() => void> = []
    try {
      if (batch) return jobs.watchRowsMany!(members)
      if (members.length > LEGACY_LIMIT) throw new Error('Job page exceeds the single-watch limit')
      for (const id of members) releases.push(jobs.watchRows(id))
    } catch {
      for (const release of releases) release()
      setFailed(true)
      return
    }
    return () => {
      for (const release of releases) release()
    }
  }, [jobs, key, enabled, attempt, batch])

  let status: 'loading' | 'ready' | 'error' | undefined
  if (enabled && failed) status = 'error'
  else if (enabled && (batch || snapshot.rowStates !== undefined)) {
    status = 'ready'
    for (const id of ids) {
      const state = snapshot.rowStates?.[id]
      if (state === 'error') {
        status = 'error'
        break
      }
      if (state !== 'ready') status = 'loading'
    }
  }
  return {
    ids, status, page, pages,
    selectPage: (index: number) => { select({ first, index }) },
    retry: () => { setAttempt(value => value + 1) },
  }
}

/**
 * Observe ONE job's output while its panel is open; the release runs on close.
 * @param jobs - the client jobs service.
 * @param ownerSessionId - the session the roster carried the job under.
 * @param jobId - the observed job (undefined closes the observation).
 */
export function useJobObservation(
  jobs: SidebarClientJobsService | undefined,
  ownerSessionId: string | undefined,
  jobId: string | undefined,
): void {
  useEffect(() => {
    if (jobs === undefined || jobId === undefined) return
    return jobs.observe(ownerSessionId, jobId)
  }, [jobs, ownerSessionId, jobId])
}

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
export function collectRows(
  snapshot: SidebarJobsSnapshot,
  byId: SidebarSessionList['byId'],
  treeIds: ReadonlySet<string>,
): TreeJob[] {
  const rows: TreeJob[] = []
  const seen = new Set<string>()
  for (const watched of treeIds) {
    if (snapshot.rowStates !== undefined && snapshot.rowStates[watched] !== 'ready') continue
    const jobs = snapshot.rows[watched]
    if (!Array.isArray(jobs)) continue
    for (const job of jobs) {
      if (seen.has(job.id)) continue
      if (job.owner === undefined ? hostPrefix(watched) !== undefined : !treeIds.has(job.owner)) continue
      seen.add(job.id)
      rows.push({
        ownerSessionId: job.owner ?? watched,
        ownerTitle: byId[job.owner ?? watched]?.displayTitle ?? job.owner ?? watched,
        job,
      })
    }
  }
  return rows
}
