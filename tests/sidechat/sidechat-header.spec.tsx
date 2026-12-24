// @vitest-environment jsdom
/** Sibling selection, composer registration, and activity times in both side conversation menus. */
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { attachLocale, t } from '../../src/client/locales/index.ts'
import { registerSidechatComposerMenu, SidechatComposerMenu } from '../../src/client/sidechat/SidechatHeader.tsx'
import { sidechatChildrenOf, sidechatSiblingsOf, type SidechatList, type SidechatListRow } from '../../src/client/sidechat/sidechat-list.ts'
import { bindOfficialSidechatFork } from '../../src/client/sidechat/SidechatOfficial.tsx'
import { setupReactAct } from '../test-utils.ts'
setupReactAct()

type List = SidechatList

/** Build one session-list snapshot from row tuples. */
function listOf(rows: Array<[id: string, origin: 'side' | 'subagent' | undefined, parentId?: string]>, projected?: Record<string, string[]>): List {
  const byId: Record<string, SidechatListRow> = {}
  for (const [id, origin, parentId] of rows) {
    byId[id] = { id, displayTitle: id, ...(origin === undefined ? {} : { origin }), ...(parentId === undefined ? {} : { parentId }) }
  }
  return {
    byId,
    ...(projected === undefined ? {} : {
      projectionsBySession: Object.fromEntries(Object.entries(projected).map(([id, ids]) => [id, { values: { sideConversations: ids } }])),
    }),
  }
}

describe('side-conversation header actions', () => {
  it('lists the projected siblings of the source, excluding the open conversation', () => {
    const list = listOf([['main', undefined], ['a', 'side', 'main'], ['b', 'side', 'main'], ['c', 'side', 'main']], {
      main: ['a', 'b', 'c'],
    })
    expect(sidechatSiblingsOf(list, 'a', 'main').map(row => row.id)).toEqual(['b', 'c'])
  })

  it('falls back to the live rows before the projection loads', () => {
    const list = listOf([['main', undefined], ['a', 'side', 'main'], ['b', 'side', 'main'], ['orphan', 'side', 'other']])
    expect(sidechatSiblingsOf(list, 'a', 'main').map(row => row.id)).toEqual(['b'])
  })

  it('lists every child for the hub, including the open one', () => {
    const list = listOf([['main', undefined], ['a', 'side', 'main'], ['b', 'side', 'main']])
    expect(sidechatChildrenOf(list, 'main').map(row => row.id)).toEqual(['a', 'b'])
  })

  it('never offers a subagent child as a side conversation', () => {
    const list = listOf([['main', undefined], ['a', 'side', 'main'], ['sub', 'subagent', 'main']])
    expect(sidechatSiblingsOf(list, 'a', 'main').map(row => row.id)).toEqual([])
  })

  it('registers on the composer tool row and returns its disposer', () => {
    const registered: string[] = []
    const disposed: string[] = []
    const disposer = (): void => { disposed.push('actions') }
    const ctx = {
      slots: {
        inject: (key: string, callback: () => () => void) => {
          registered.push(key)
          return callback()
        },
        register: (options: { name: string }) => {
          registered.push(options.name)
          return disposer
        },
      },
    }
    const release = registerSidechatComposerMenu(ctx as never)
    expect(registered).toEqual(['conversation.input.left', 'conversation.input.left'])
    expect(release).toBe(disposer)
    release()
    expect(disposed).toEqual(['actions'])
  })
})

describe('sidechat menu activity times', () => {
  const NOW = 1_800_000_000_000
  // Real Host sessionPanel copy has no space before the unit; the plugin fallback does.
  const hostCopy: Record<string, string> = {
    'activity.relative.now': '刚刚',
    'activity.relative.minutes': '{n}分钟前',
    'activity.relative.hours': '{n}小时前',
  }
  const items = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
  const item = (title: string): HTMLElement | undefined => items().find(row => (row.textContent ?? '').startsWith(title))
  const timeOf = (title: string): string | null => item(title)?.querySelector('time')?.textContent ?? null
  let root: { opened: string[]; unmount: () => void } | undefined

  const side = (id: string, updatedAt?: number, extra: Partial<SidechatListRow> = {}): SidechatListRow =>
    ({ id, displayTitle: id, origin: 'side', parentId: 'main', ...(updatedAt === undefined ? {} : { updatedAt }), ...extra })
  const mount = (width: number, rows: SidechatListRow[]) => {
    const opened: string[] = []
    const snapshot = { byId: Object.fromEntries(rows.map(row => [row.id, row])) }
    const services: Record<string, unknown> = {
      sessions: { list: { getSnapshot: () => snapshot, subscribe: () => () => {} } },
      sidebarRight: { openResourceIn: (_host: string, address: string) => { opened.push(address) } },
    }
    const ctx = { get: (key: string) => services[key] }
    const card = document.createElement('div')
    card.setAttribute('data-composer-card', '')
    card.getBoundingClientRect = () => ({ width } as DOMRect)
    document.body.append(card)
    const reactRoot = createRoot(card)
    act(() => { reactRoot.render(<SidechatComposerMenu ctx={ctx as never} sessionId="Current" />) })
    root = { opened, unmount: () => { act(() => { reactRoot.unmount() }); card.remove() } }
    return root
  }
  const click = async (label: string) => {
    await act(async () => { document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click() })
  }
  const advance = async (ms: number) => {
    await act(async () => { await vi.advanceTimersByTimeAsync(ms) })
  }

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    attachLocale({
      getSnapshot: () => ({ active: 'zh' }),
      bind: ns => (key, params) => ns === 'sessionPanel' ? (hostCopy[key]?.replace('{n}', String(params?.n)) ?? key) : key,
    })
  })
  afterEach(() => {
    root?.unmount()
    root = undefined
    bindOfficialSidechatFork(undefined)
    attachLocale(undefined)
    vi.useRealTimers()
  })

  it('shows current, sibling, and running times in the wide menu and omits missing or invalid stamps', async () => {
    const h = mount(600, [side('Current', NOW - 50_000), side('Alpha', NOW - 5 * 60_000), side('Beta', NOW - 2 * 3_600_000),
      side('Live', NOW - 10 * 60_000, { running: true }), side('Missing'), side('Bad', Number.NaN)])
    await click(t('sideChatThreads'))
    expect(items()).toHaveLength(6)
    expect(timeOf('Current')).toBe('刚刚')
    expect(timeOf('Alpha')).toBe('5分钟前')
    expect(timeOf('Beta')).toBe('2小时前')
    expect(timeOf('Live')).toBe('10分钟前')
    expect(item('Live')?.querySelector('[data-state="ongoing"]')).toBeTruthy()
    expect(timeOf('Missing')).toBeNull()
    expect(timeOf('Bad')).toBeNull()
    await act(async () => { item('Beta')!.click(); await Promise.resolve() })
    expect(h.opened).toEqual(['dsh-resource://sidechat/session/Beta'])
  })

  it('refreshes an open menu every 30 seconds, stops while closed, and shows fresh times on reopen', async () => {
    const h = mount(600, [side('Current', NOW - 50_000), side('Old', NOW - (59 * 60_000 + 45_000))])
    await click(t('sideChatThreads'))
    expect([timeOf('Current'), timeOf('Old')]).toEqual(['刚刚', '59分钟前'])
    expect(vi.getTimerCount()).toBe(1)
    await advance(30_000)
    expect([timeOf('Current'), timeOf('Old')]).toEqual(['1分钟前', '1小时前'])
    await click(t('sideChatThreads'))
    expect(items()).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
    await advance(2 * 3_600_000)
    await click(t('sideChatThreads'))
    expect([timeOf('Current'), timeOf('Old')]).toEqual(['2小时前', '3小时前'])
    h.unmount(); root = undefined
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps the narrow menu sibling list and leaves new/save actions without time', async () => {
    mount(320, [side('Current', NOW - 50_000), side('Alpha', NOW - 5 * 60_000), side('Beta', NOW - 2 * 3_600_000), side('Missing')])
    await click(t('sideChatActions'))
    const rows = items()
    expect(rows.map(row => row.textContent)).toEqual([t('sideChatNew'), 'Alpha5分钟前', 'Beta2小时前', 'Missing', t('sideChatSave')])
    expect([rows[0]!.querySelector('time'), rows.at(-1)!.querySelector('time')]).toEqual([null, null])
  })

  it('opens a new official side conversation from the composer menu', async () => {
    const fork = vi.fn(async () => ({ ok: true as const, value: { sessionId: 'NewChild' } }))
    bindOfficialSidechatFork(fork)
    const h = mount(600, [side('Current', NOW - 50_000), side('NewChild')])
    await click(t('sideChatNew'))
    await advance(0)
    expect(fork).toHaveBeenCalledExactlyOnceWith({ sessionId: 'main', titlePrefix: t('sideChat') })
    expect(h.opened).toEqual(['dsh-resource://sidechat/session/NewChild'])
  })
})
