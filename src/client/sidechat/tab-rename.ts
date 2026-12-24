/** Share the official Rename action between the side conversation tab menu and double-click. */
import type { Context } from '../../shared/context-types.ts'
import { officialSidechatInstalled } from './SidechatOfficial.tsx'
import { SIDECHAT_ADDRESS } from './sidechat-list.ts'

// The context menu registry publishes provider/action paths, independent of locale.
const RENAME = 'sidechat.rename/rename'
// Host markup for a right-Sidebar tab and the controls nested inside it.
const TAB_SELECTOR = '[role="tab"][data-dockkit-tab]'
const CONTROL_SELECTOR = 'button, a, input, textarea, select, [contenteditable], [role="button"], [data-dockkit-tab-close]'

interface TabTarget {
  sessionId: string
  tab: { id: string; kind: string; contentId: string }
}

interface Observable {
  subscribe(listener: () => void): () => void
}

interface SidebarRight {
  mounted?: Observable & { getSnapshot(): string | undefined }
  openTabs: Observable & {
    getSnapshot(): readonly { sessionId: string; tabId: string; kind: string; contentId: string }[]
  }
}

interface ActionView {
  id: string
  label: string
  icon?: { key: string; src?: string }
  disabled?: boolean
}

// Structural subsets of optional client services, following the other sidechat integrations.
interface ContextMenus {
  register(contribution: {
    id: string
    target: 'tab'
    order: number
    observe(target: TabTarget): readonly Observable[]
    resolve(target: TabTarget, signal: AbortSignal): Promise<Array<ActionView & { run(): Promise<void> }>>
  }): () => void
  resolve(target: { kind: 'sidechat'; value: { sessionId: string; title: string; displayTitle: string } }): {
    ready: Promise<void>
    source: { getSnapshot(): readonly ActionView[] }
    select(id: string): void
    dispose(): void
  }
}

interface RemoteAccess {
  source(kind: 'session', id: string, action: 'session/rename'): Observable
}

// The menu's sessionId owns the pane. Only the tab resource identifies the child,
// including a virtual Zen id, even if a different tab has focus or the same title.
function childIdOf({ tab }: TabTarget): string | undefined {
  if (tab.kind !== 'sidechat' || !tab.contentId.startsWith(SIDECHAT_ADDRESS)) return
  const encoded = tab.contentId.slice(SIDECHAT_ADDRESS.length)
  if (!encoded || /[/?#]/u.test(encoded)) return
  try { return decodeURIComponent(encoded) } catch { return undefined }
}

/** Register only while the host provides the shared menu and permission services. */
export function registerSidechatTabRename(ctx: Context): () => Promise<void> {
  const seat = ctx.inject(['contextMenus', 'remoteAccess', 'sidebarRightTabs', 'sidebarRight'], scope => {
    const menus = scope.get('contextMenus') as ContextMenus
    const access = scope.get('remoteAccess') as RemoteAccess
    const { mounted, openTabs } = scope.get('sidebarRight') as unknown as SidebarRight
    if (typeof menus.resolve !== 'function' || !openTabs) return
    const lifetime = new AbortController()

    function stillOpen({ sessionId, tab }: TabTarget): boolean {
      // A background session retains its tabs while menu providers settle.
      if (mounted && mounted.getSnapshot() !== sessionId) return false
      return openTabs.getSnapshot().some(item =>
        item.sessionId === sessionId && item.tabId === tab.id && item.kind === tab.kind && item.contentId === tab.contentId)
    }

    // A tab menu is disposed before its run callback. Resolve again on selection
    // to pick up a new title, revoked access or an unloaded official provider.
    async function renameAction(target: TabTarget, signal: AbortSignal, select = false): Promise<ActionView | undefined> {
      const id = childIdOf(target)
      if (!id || signal.aborted || !officialSidechatInstalled(scope as Context)) return
      const row = ctx.sessions.list.getSnapshot().byId[id]
      if (row?.origin !== 'side') return
      const title = 'title' in row && typeof row.title === 'string' ? row.title : ''
      const menu = menus.resolve({ kind: 'sidechat', value: { sessionId: id, title, displayTitle: row.displayTitle } })
      const dispose = () => menu.dispose()
      signal.addEventListener('abort', dispose, { once: true })
      try {
        await menu.ready
        if (signal.aborted || !stillOpen(target)) return
        const action = menu.source.getSnapshot().find(item => item.id === RENAME && !item.disabled)
        if (action && select) menu.select(action.id)
        return action
      } finally {
        signal.removeEventListener('abort', dispose)
        menu.dispose()
      }
    }

    const unregister = menus.register({
      id: 'better-sidebar.sidechat-rename', target: 'tab', order: 50,
      observe(target) {
        const id = childIdOf(target)
        return id ? [ctx.locale, openTabs, access.source('session', id, 'session/rename')] : []
      },
      async resolve(target, signal) {
        const action = await renameAction(target, signal)
        if (!action) return []
        return [{
          id: 'rename', label: action.label, icon: action.icon,
          run: async () => { await renameAction(target, lifetime.signal, true) },
        }]
      },
    })

    // The host owns the tab strip. Listen only for the completed gesture so
    // activation, drag and close keep their native pointer handling.
    function onDoubleClick(event: MouseEvent): void {
      if (event.button !== 0 || event.defaultPrevented || !(event.target instanceof Element)) return
      const chip = event.target.closest<HTMLElement>(TAB_SELECTOR)
      if (!chip || event.target.closest(CONTROL_SELECTOR)) return
      const tabId = chip.dataset.dockkitTab
      if (!tabId || chip.querySelector<HTMLElement>('[data-sidebar-right-tab]')?.dataset.sidebarRightTab !== tabId) return
      // Tab numbers are local to a session, including in retained layouts.
      const sessionId = chip.closest<HTMLElement>('[data-sidebar-right-session]')?.dataset.sidebarRightSession
      if (!sessionId || mounted?.getSnapshot() !== sessionId) return
      const opened = openTabs.getSnapshot().find(item =>
        item.sessionId === sessionId && item.tabId === tabId && item.kind === 'sidechat')
      if (!opened) return
      const tab = { id: tabId, kind: opened.kind, contentId: opened.contentId }
      void renameAction({ sessionId, tab }, lifetime.signal, true).catch((error: unknown) => {
        if (!lifetime.signal.aborted) console.warn('[dsh-better-sidebar] opening side conversation rename failed:', error)
      })
    }
    const doc = typeof document === 'undefined' ? undefined : document
    doc?.addEventListener('dblclick', onDoubleClick)

    return () => {
      lifetime.abort()
      doc?.removeEventListener('dblclick', onDoubleClick)
      unregister()
    }
  })
  return () => seat.dispose()
}
