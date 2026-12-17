/** A tab forwards only the official sidechat rename action, by clicked resource identity. */
import { Context as CordisContext } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Context } from '../../src/shared/context-types.ts'
import { OFFICIAL_SIDECHAT_PLUGIN_ID, officialSidechatAddress } from '../../src/client/sidechat/SidechatOfficial.tsx'
import { registerSidechatTabRename } from '../../src/client/sidechat/tab-rename.ts'

const cleanups: Array<() => void | Promise<void>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const remoteId = 'zr~peer~child/with % escapes'
const rename = { id: 'sidechat.rename/rename', label: 'Rename', icon: { key: 'workspace.rename' } }
const target = {
  sessionId: 'owner',
  tab: { id: 'second', kind: 'sidechat', contentId: officialSidechatAddress(remoteId) },
}
interface Contribution {
  observe(input: typeof target): unknown[]
  resolve(input: typeof target, signal: AbortSignal): Promise<Array<{ run(): Promise<void> }>>
}

async function setup() {
  const ctx = new CordisContext()
  const access = { source: vi.fn(() => ({ subscribe: vi.fn() })) }
  const tab = { sessionId: target.sessionId, tabId: target.tab.id, contentId: target.tab.contentId }
  const inventory = [tab]
  const openTabs = { getSnapshot: () => inventory, subscribe: vi.fn() }
  const byId = {
    owner: { id: 'owner', displayTitle: 'Parent' },
    local: { id: 'local', origin: 'side', title: 'Same', displayTitle: 'Same' },
    [remoteId]: { id: remoteId, origin: 'side', title: 'Same', displayTitle: 'Same' },
  }
  const unregister = vi.fn()
  const register = vi.fn((_item: Contribution) => unregister)
  const select = vi.fn()
  const dispose = vi.fn()
  const actions = [{ id: 'sidechat.archive/archive', label: 'Archive', disabled: false }, { ...rename, disabled: false }]
  const getSnapshot = vi.fn(() => actions)
  const resolve = vi.fn((_target: unknown) => ({ ready: Promise.resolve(), source: { getSnapshot }, select, dispose }))
  const tabs = { get: vi.fn(() => ({ id: OFFICIAL_SIDECHAT_PLUGIN_ID })) }
  const locale = { subscribe: vi.fn() }
  const services = { sessions: { list: { getSnapshot: () => ({ byId }) } }, locale, remoteAccess: access, sidebarRight: { openTabs }, sidebarRightTabs: tabs }
  for (const [key, service] of Object.entries(services)) cleanups.push(ctx.provide(key, service as never))
  const stop = registerSidechatTabRename(ctx as Context)
  expect(register).not.toHaveBeenCalled()
  cleanups.push(ctx.provide('contextMenus', { register, resolve } as never), stop)
  await vi.waitFor(() => expect(register).toHaveBeenCalledTimes(1))
  const item = register.mock.calls[0]![0]
  const open = (input = target, signal = new AbortController().signal) => item.resolve(input, signal)
  return { item, open, select, resolve, dispose, actions, byId, access, inventory, tabs, locale, openTabs, unregister, stop }
}

describe('side conversation tab menu', () => {
  it('uses the clicked virtual id, native label and icon, and the latest persisted title on selection', async () => {
    const f = await setup()
    expect(f.item).toMatchObject({ target: 'tab', order: 50 })
    expect(f.item.observe(target)).toEqual([f.locale, f.openTabs, f.access.source.mock.results[0]?.value])
    expect(f.access.source).toHaveBeenCalledWith('session', remoteId, 'session/rename')
    const popup = new AbortController()
    const items = await f.open(target, popup.signal)
    expect(items).toEqual([{ id: 'rename', label: rename.label, icon: rename.icon, run: expect.any(Function) }])
    expect(f.select).not.toHaveBeenCalled()
    popup.abort() // MenuRegistry disposes the popup before calling run.
    f.byId[remoteId].title = 'New title'
    await items[0]!.run()
    expect(f.resolve).toHaveBeenLastCalledWith({ kind: 'sidechat', value: { sessionId: remoteId, title: 'New title', displayTitle: 'Same' } })
    expect(f.select).toHaveBeenCalledExactlyOnceWith(rename.id)
    expect(f.dispose).toHaveBeenCalledTimes(2)
  })

  it('ignores other tab kinds, malformed addresses, foreign providers and non-side rows', async () => {
    const f = await setup()
    for (const change of [{ kind: 'terminal' }, { contentId: 'about:blank' }, { contentId: officialSidechatAddress('') },
      { contentId: target.tab.contentId + '%ZZ' }, { contentId: target.tab.contentId + '?x' },
      { contentId: officialSidechatAddress('owner') }, { contentId: officialSidechatAddress('missing') }]) {
      expect(await f.open({ ...target, tab: { ...target.tab, ...change } })).toEqual([])
    }
    f.tabs.get.mockReturnValue({ id: 'another-plugin' })
    expect(await f.open()).toEqual([])
    expect(f.resolve).not.toHaveBeenCalled()
  })

  it('offers no substitute for an unavailable, disabled or revoked official rename', async () => {
    const f = await setup()
    const [before] = await f.open()
    f.actions[1]!.disabled = true
    expect(await f.open()).toEqual([])
    await before!.run()
    f.actions.pop() // An older provider or a remote without rename permission.
    expect(await f.open()).toEqual([])
    await before!.run()
    expect(f.select).not.toHaveBeenCalled()
  })

  it('does not rename after another window closes or replaces the captured tab', async () => {
    const f = await setup()
    const [before] = await f.open()
    f.inventory[0]!.contentId = officialSidechatAddress('local')
    await before!.run()
    f.inventory.length = 0
    expect(await f.open()).toEqual([])
    expect(f.select).not.toHaveBeenCalled()
  })

  it('releases pending menus on cancellation and unregisters on unload', async () => {
    const f = await setup()
    const popup = new AbortController()
    const pending = f.open(target, popup.signal)
    popup.abort()
    expect(await pending).toEqual([])
    expect(f.dispose).toHaveBeenCalled()
    const [before] = await f.open()
    await f.stop()
    await before!.run()
    expect(f.unregister).toHaveBeenCalledOnce()
    expect(f.select).not.toHaveBeenCalled()
  })
})
