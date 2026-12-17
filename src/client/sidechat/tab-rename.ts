/** Offer the official Session panel's Rename action on the clicked side conversation tab. */
import type { Context } from '../../shared/context-types.ts'
import { officialSidechatInstalled } from './SidechatOfficial.tsx'
import { SIDECHAT_ADDRESS } from './sidechat-list.ts'

// The context menu registry publishes provider/action paths, independent of locale.
const RENAME = 'sidechat.rename/rename'

interface TabTarget {
  sessionId: string
  tab: { id: string; kind: string; contentId: string }
}

interface Observable {
  subscribe(listener: () => void): () => void
}

interface SidebarRight {
  openTabs: Observable & {
    getSnapshot(): readonly { sessionId: string; tabId: string; contentId: string }[]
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
    const { openTabs } = scope.get('sidebarRight') as unknown as SidebarRight
    if (typeof menus.resolve !== 'function' || !openTabs) return
    const lifetime = new AbortController()

    function stillOpen({ sessionId, tab }: TabTarget): boolean {
      return openTabs.getSnapshot().some(item =>
        item.sessionId === sessionId && item.tabId === tab.id && item.contentId === tab.contentId)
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
    return () => { lifetime.abort(); unregister() }
  })
  return () => seat.dispose()
}
