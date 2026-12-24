/**
 * The OFFICIAL side-conversation engine: detection, preference resolution and
 * the fork/open flow.
 *
 * The engine is only offered while the official plugin holds the host's
 * `sidechat` kind; the flow itself must mirror the official control (fork at
 * the latest completed turn, tag the child `origin: 'side'`, open beside the
 * mounted conversation) and seed the child's composer with the draft our
 * selection/clue entry points carry. A Remote reply may precede the local
 * list row. Until that row exists neither a tab nor a draft can use the id.
 */
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { attachLocale } from '../../src/client/locales/index.ts'
import {
  OFFICIAL_SIDECHAT_PLUGIN_ID,
  bindOfficialSidechatFork,
  forkOfficialSidechat,
  officialSidechatInstalled,
  openOfficialSidechat,
  sidechatSourceOf,
  sidechatUsesOfficialEngine,
  startSideConversation,
} from '../../src/client/sidechat/SidechatOfficial.tsx'

function sessionList(...ids: string[]) {
  const listeners = new Set<() => void>()
  let byId = Object.fromEntries(ids.map(id => [id, { id }]))
  return {
    getSnapshot: () => ({ byId }),
    subscribe: vi.fn((listener: () => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }),
    publish(id: string) {
      byId = { ...byId, [id]: { id } }
      for (const listener of listeners) listener()
    },
    listeners,
  }
}

function contextWith(opts: {
  official?: string | undefined
  engine?: string
  fork?: (request: { sessionId: string; titlePrefix?: string }) => Promise<unknown>
  remoteAvailable?: boolean
  list?: ReturnType<typeof sessionList>
  binding?: unknown
  scope?: unknown
  openResourceIn?: (sessionId: string, address: string) => void
  setDraft?: (text: string) => void
  mounted?: string
}) {
  const calls = {
    fork: [] as unknown[],
    open: [] as Array<{ sessionId: string; address: string }>,
    drafts: [] as string[],
  }
  const store = {
    getSnapshot: () => ({ prefs: {} }),
    subscribeState: () => () => {},
  }
  const list = opts.list ?? sessionList('main-1', 'child-1')
  const sessions = { list, binding: () => opts.binding, scope: () => opts.scope }
  const ctx = {
    sessions,
    get(key: string) {
      if (key === 'sidebarRightTabs') {
        return { get: (kind: string) => (kind === 'sidechat' && opts.official !== undefined ? { id: opts.official } : undefined) }
      }
      if (key === 'sessions') return sessions
      if (key === 'sidebarRight') {
        return {
          mounted: { getSnapshot: () => opts.mounted ?? 'main-1' },
          openResourceIn: (sessionId: string, address: string) => {
            calls.open.push({ sessionId, address })
            opts.openResourceIn?.(sessionId, address)
          },
        }
      }
      if (key === 'conversation') {
        return { input: { for: () => ({ setDraft: (text: string) => { calls.drafts.push(text); opts.setDraft?.(text) } }) } }
      }
      if (key === 'betterSidebar') return store
      return undefined
    },
  }
  // The Remote method is bound by the client entry from a `ctx.inject`
  // callback; the spec stands in for it.
  if (opts.remoteAvailable === false) {
    bindOfficialSidechatFork(undefined)
  } else {
    const fork = opts.fork ?? (async () => ({ ok: true, value: { sessionId: 'child-1' } }))
    bindOfficialSidechatFork(request => {
      calls.fork.push(request)
      return fork(request) as Promise<never>
    })
  }
  return { ctx: ctx as never, calls, list }
}

afterEach(() => {
  attachLocale(undefined)
  bindOfficialSidechatFork(undefined)
  vi.useRealTimers()
})

describe('official side-chat detection', () => {
  it('is installed only while the official plugin holds the sidechat kind', () => {
    expect(officialSidechatInstalled(contextWith({ official: OFFICIAL_SIDECHAT_PLUGIN_ID }).ctx)).toBe(true)
    expect(officialSidechatInstalled(contextWith({ official: undefined }).ctx)).toBe(false)
    expect(officialSidechatInstalled(contextWith({ official: 'someone-else' }).ctx)).toBe(false)
  })

  it('uses the official backend whenever the plugin is installed, ignoring the legacy preference', () => {
    expect(sidechatUsesOfficialEngine(contextWith({ official: OFFICIAL_SIDECHAT_PLUGIN_ID, engine: 'official' }).ctx)).toBe(true)
    expect(sidechatUsesOfficialEngine(contextWith({ official: OFFICIAL_SIDECHAT_PLUGIN_ID, engine: 'subagent' }).ctx)).toBe(true)
    expect(sidechatUsesOfficialEngine(contextWith({ official: undefined, engine: 'official' }).ctx)).toBe(false)
  })
})

describe('side-conversation source', () => {
  it('forks from the parent when the entry point fires inside a side conversation', () => {
    const ctx = {
      get: (key: string) => (key === 'sessions'
        ? { list: { getSnapshot: () => ({ byId: { main: { origin: undefined }, side: { origin: 'side', parentId: 'main' } } }) } }
        : undefined),
    } as never
    expect(sidechatSourceOf(ctx, 'side')).toBe('main')
    expect(sidechatSourceOf(ctx, 'main')).toBe('main')
    expect(sidechatSourceOf({ get: () => undefined } as never, 'x')).toBe('x')
  })
})

describe('official fork flow', () => {
  it('reads the official title at each fork, including after a UI language switch', async () => {
    const h = contextWith({})
    let active = 'zh'
    attachLocale({
      getSnapshot: () => ({ active }),
      bind: ns => key => ns === 'sidechat' && key === 'title' ? (active === 'zh' ? '侧边对话' : 'Side conversation') : key,
    })
    await openOfficialSidechat(h.ctx, 'main-1')
    active = 'en'
    await forkOfficialSidechat(h.ctx, 'main-1')
    expect(h.calls.fork).toEqual([
      { sessionId: 'main-1', titlePrefix: '侧边对话' },
      { sessionId: 'main-1', titlePrefix: 'Side conversation' },
    ])
  })

  it('uses the local Chinese title or the Host default when the official dictionary is missing', async () => {
    const h = contextWith({})
    let active = 'zh-CN'
    attachLocale({ getSnapshot: () => ({ active }), bind: () => key => key })
    await forkOfficialSidechat(h.ctx, 'main-1')
    active = 'en-US'
    await forkOfficialSidechat(h.ctx, 'main-1')
    expect(h.calls.fork).toStrictEqual([{ sessionId: 'main-1', titlePrefix: '侧边对话' }, { sessionId: 'main-1' }])
  })

  it('forks with the official semantics and opens the child address beside the mounted conversation', async () => {
    vi.useFakeTimers()
    const h = contextWith({ official: OFFICIAL_SIDECHAT_PLUGIN_ID, scope: {} })
    const childId = await openOfficialSidechat(h.ctx, 'main-1', '  hello draft  ')
    expect(childId).toBe('child-1')
    expect(h.list.subscribe).not.toHaveBeenCalled()
    expect(h.calls.fork).toEqual([{ sessionId: 'main-1' }])
    expect(h.calls.open).toEqual([{ sessionId: 'main-1', address: 'dsh-resource://sidechat/session/child-1' }])
    vi.advanceTimersByTime(0)
    expect(h.calls.drafts).toEqual(['  hello draft  '])
  })

  it('starts from a side conversation parent and pre-fills the child composer', async () => {
    vi.useFakeTimers()
    const list = sessionList('main-1', 'side-1', 'child-1')
    Object.assign(list.getSnapshot().byId['side-1']!, { origin: 'side', parentId: 'main-1' })
    const h = contextWith({ list, scope: {} })
    await startSideConversation(h.ctx, 'side-1', '  seeded  ')
    expect(h.calls.fork).toEqual([{ sessionId: 'main-1' }])
    expect(h.calls.open).toEqual([{ sessionId: 'main-1', address: 'dsh-resource://sidechat/session/child-1' }])
    await vi.advanceTimersByTimeAsync(0)
    expect(h.calls.drafts).toEqual(['  seeded  '])
  })

  it('retries the draft seed until the child composer can retain it', async () => {
    vi.useFakeTimers()
    let attempts = 0
    const h = contextWith({
      scope: {},
      setDraft: () => {
        attempts += 1
        if (attempts === 1) throw new Error('not retained yet')
      },
    })
    await openOfficialSidechat(h.ctx, 'main-1', 'draft')
    await vi.advanceTimersByTimeAsync(0)
    expect(attempts).toBe(1)
    await vi.runAllTimersAsync()
    expect(attempts).toBe(2)
    expect(h.calls.drafts).toEqual(['draft', 'draft'])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps the original tab owner when navigation precedes child registration', async () => {
    const opts = { mounted: 'owner-a', list: sessionList('main-1') }
    const h = contextWith(opts)
    const opening = openOfficialSidechat(h.ctx, 'main-1')
    await vi.waitFor(() => expect(h.list.listeners.size).toBe(1))
    opts.mounted = 'owner-b'
    h.list.publish('child-1')
    await opening
    expect(h.calls.open).toEqual([{ sessionId: 'owner-a', address: 'dsh-resource://sidechat/session/child-1' }])
  })

  it('stops draft retries when the remote is unbound after registration', async () => {
    vi.useFakeTimers()
    const h = contextWith({ scope: {} })
    await openOfficialSidechat(h.ctx, 'main-1', 'test')
    bindOfficialSidechatFork(undefined)
    await vi.runAllTimersAsync()
    expect(h.calls.drafts).toEqual([])
  })

  it('holds the guide fork result until the exact child appears in the client list', async () => {
    vi.useFakeTimers()
    const h = contextWith({ list: sessionList('main-1') })
    const replaceTab = vi.fn()
    const pending = forkOfficialSidechat(h.ctx, 'main-1').then(replaceTab)
    await vi.advanceTimersByTimeAsync(0)
    h.list.publish('another-child')
    await vi.advanceTimersByTimeAsync(0)
    expect(replaceTab).not.toHaveBeenCalled()
    expect(h.list.listeners.size).toBe(1)
    h.list.publish('child-1')
    await pending
    expect(replaceTab).toHaveBeenCalledExactlyOnceWith('child-1')
    expect(h.list.listeners.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('waits for the Zen child before opening a tab or starting the draft retries', async () => {
    vi.useFakeTimers()
    const childId = 'zr~peer~child-1'
    const h = contextWith({
      list: sessionList('main-1', 'child-1'), scope: {},
      fork: async () => ({ ok: true, value: { sessionId: childId } }),
    })
    const pending = openOfficialSidechat(h.ctx, 'main-1', 'draft')
    await vi.advanceTimersByTimeAsync(3_000)
    expect(h.calls.drafts).toEqual([])
    expect(h.calls.open).toEqual([])
    h.list.publish(childId)
    await expect(pending).resolves.toBe(childId)
    await vi.advanceTimersByTimeAsync(0)
    expect(h.calls.open).toEqual([{ sessionId: 'main-1', address: `dsh-resource://sidechat/session/${childId}` }])
    expect(h.calls.drafts).toEqual(['draft'])
    expect(h.list.listeners.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('rejects at 30 seconds and ignores a late registration without opening or seeding', async () => {
    vi.useFakeTimers()
    const h = contextWith({ list: sessionList('main-1'), scope: {} })
    const resolved = vi.fn()
    const rejected = vi.fn()
    void openOfficialSidechat(h.ctx, 'main-1', 'draft').then(resolved, rejected)
    await vi.advanceTimersByTimeAsync(29_999)
    expect(resolved).not.toHaveBeenCalled()
    expect(rejected).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(rejected).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      name: 'TimeoutError', message: expect.stringContaining('timed out'),
    }))
    expect(h.list.listeners.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
    h.list.publish('child-1')
    await vi.advanceTimersByTimeAsync(0)
    expect(h.calls.open).toEqual([])
    expect(h.calls.drafts).toEqual([])
  })

  it('cancels pending registration when the official Remote is unbound', async () => {
    vi.useFakeTimers()
    const h = contextWith({ list: sessionList('main-1'), scope: {} })
    const pending = openOfficialSidechat(h.ctx, 'main-1', 'draft')
    await vi.advanceTimersByTimeAsync(0)
    expect(h.list.listeners.size).toBe(1)
    bindOfficialSidechatFork(undefined)
    await expect(pending).rejects.toThrow()
    expect(h.list.listeners.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
    h.list.publish('child-1')
    await vi.advanceTimersByTimeAsync(0)
    expect(h.calls.open).toEqual([])
    expect(h.calls.drafts).toEqual([])
  })

  it('opens beside the SESSION on screen even when the request came from another one', async () => {
    const h = contextWith({ official: OFFICIAL_SIDECHAT_PLUGIN_ID, mounted: 'mounted-9' })
    await openOfficialSidechat(h.ctx, 'other-3', '')
    expect(h.calls.open[0]?.sessionId).toBe('mounted-9')
  })

  it('reports a fork refusal to the caller instead of opening a dead tab', async () => {
    const h = contextWith({
      official: OFFICIAL_SIDECHAT_PLUGIN_ID,
      fork: async () => ({ ok: false, error: { code: 'session/fork-unavailable' } }),
    })
    await expect(openOfficialSidechat(h.ctx, 'main-1')).rejects.toThrow('session/fork-unavailable')
    expect(h.calls.open).toHaveLength(0)
  })

  it('waits for the child a failed workspace attachment still published', async () => {
    vi.useFakeTimers()
    const h = contextWith({
      official: OFFICIAL_SIDECHAT_PLUGIN_ID,
      list: sessionList('main-1'), scope: {},
      fork: async () => ({ ok: false, error: { code: 'session/workspace-attach-failed', details: { sessionId: 'child-9' } } }),
    })
    const pending = openOfficialSidechat(h.ctx, 'main-1', 'draft')
    await vi.advanceTimersByTimeAsync(100)
    expect(h.calls.open).toEqual([])
    expect(h.calls.drafts).toEqual([])
    h.list.publish('child-9')
    await expect(pending).resolves.toBe('child-9')
    await vi.advanceTimersByTimeAsync(0)
    expect(h.calls.open).toEqual([{ sessionId: 'main-1', address: 'dsh-resource://sidechat/session/child-9' }])
    expect(h.calls.drafts).toEqual(['draft'])
  })

  it('refuses to run without the official Remote', async () => {
    const h = contextWith({ official: OFFICIAL_SIDECHAT_PLUGIN_ID, remoteAvailable: false })
    await expect(openOfficialSidechat(h.ctx, 'main-1')).rejects.toThrow('official side conversation API is unavailable')
  })
})
