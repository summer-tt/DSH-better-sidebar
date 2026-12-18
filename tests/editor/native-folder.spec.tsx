// @vitest-environment jsdom
/** Exercise the resource tab and its real native record, including side-chat links. */
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Context } from '../../src/shared/context-types.ts'
import { builtinTabs } from '../../src/client/builtins/tabs.tsx'
import { clearEditorDirty, isEditorDirty, setEditorDirty } from '../../src/client/editor/editor-dirty.ts'
import { clearRetargetedPath, consumeRetargetedPath, pathTabKey, retargetPathTabs } from '../../src/client/explorer/tree-mutations.ts'
import { fileParamsOf } from '../../src/client/native/index.ts'
import { createNativeSurface } from '../../src/client/native/surface.ts'
import { createNativeTabRecords, NativeTabBody, type NativeTabInfo } from '../../src/client/native/TabAdapter.tsx'
import { createBetterSidebarService } from '../../src/client/service.ts'
import { api, SidebarApiError } from '../../src/client/shell/api.ts'
import { parseFileAddress, sessionFileAddress } from '../../src/client/shell/resource-address.ts'
import { createSidebarStore } from '../../src/client/shell/state.ts'
import { setupReactAct } from '../test-utils.ts'

setupReactAct()
const seat = 'main'
const tabId = 'tab23'
const folder = '/work/report/logs'
const directory = new SidebarApiError('fs-directory', 'is a directory')
let dispose: () => void
afterEach(() => {
  dispose?.()
  clearEditorDirty(tabId)
  clearRetargetedPath(pathTabKey('side', tabId))
  vi.restoreAllMocks()
  localStorage.clear()
})

function mount(scope: string, path: string) {
  const store = createSidebarStore()
  store.setSession(seat)
  const service = createBetterSidebarService(store)
  const records = createNativeTabRecords()
  records.attachStore(store)
  const contentId = sessionFileAddress(scope, path)
  const tabs = [{ sessionId: seat, tabId, kind: 'editor', contentId }]
  const openResource = vi.fn()
  const right = { openTabs: { getSnapshot: () => tabs }, mounted: { getSnapshot: () => seat }, openResource }
  const ctx = {
    get: (key: string) => key === 'betterSidebar' ? service : key === 'sidebarRight' ? right : undefined,
    sessions: { list: {
      subscribe: () => () => {},
      getSnapshot: () => ({ byId: { main: { cwd: '/main' }, [scope]: { cwd: '/work' } } }),
    } },
  } as unknown as Context
  if (scope !== seat) {
    // A different session can have an open tab with the very same native id.
    const other = sessionFileAddress(scope, '/work/unrelated')
    tabs.push({ sessionId: scope, tabId, kind: 'editor', contentId: other })
    records.ensure({ sessionId: scope, id: tabId, kind: 'editor', title: 'other', contentId: other,
      params: { path: '/work/unrelated' }, scope: { sessionId: scope } })
  }
  const surface = createNativeSurface(ctx, records)
  service.setSurface(surface)
  service.registerTab(builtinTabs(ctx).find(tab => tab.id === 'editor')!)
  service.registerFileViewer({ id: 'test', exts: [], fetchStrategy: 'fsRead', component: () => null })
  vi.spyOn(api, 'sessionCwd').mockResolvedValue({ sessionId: scope, cwd: '/work', root: 'work', parent: '/' })
  vi.spyOn(api, 'gitStatus').mockResolvedValue({ isRepo: false, entries: [] })
  vi.spyOn(api, 'changesOps').mockResolvedValue({ events: [], lastSeq: 0 })
  const read = vi.spyOn(api, 'fsRead').mockRejectedValue(directory)
  const list = vi.spyOn(api, 'fsTrees').mockImplementation(async (_, paths) => ({
    levels: paths.map(key => ({
      path: key.replace(/\/+$/, '') || '/', truncated: false,
      entries: [{ path: `${key}/found.txt`, name: 'found.txt', isDir: false, hidden: false, isSymlink: false, broken: false }],
    })),
  }))
  const lifetime = new AbortController()
  const info: NativeTabInfo = { tab: {
    id: tabId, title: 'logs', kind: 'editor', contentId, visible: true, signal: lifetime.signal,
    navigation: { address: contentId, revision: 1, params: undefined },
  } }
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const render = async () => {
    await act(async () => { root.render(createElement(NativeTabBody, {
      ctx, service, records, store, sessionId: seat, descriptorId: 'editor', useTabInfo: () => info,
      paramsOf: tab => fileParamsOf(tab, '/work'), sessionIdOf: () => scope,
    })) })
  }
  dispose = () => {
    act(() => { root.unmount() })
    host.remove()
    surface.dispose()
  }
  return { host, render, read, list, records, lifetime, surface, ctx, store, openResource }
}

describe('directory resource in the native editor', () => {
  it.each([['side', '/'], ['side', ''], [seat, '/'], [seat, '']])('lists entries for %s and suffix "%s"', async (scope, suffix) => {
    const { host, render, read, list, records } = mount(scope, folder + suffix)
    await render()
    expect(read.mock.calls[0]?.[0].sessionId).toBe(scope)
    expect(records.get(seat, tabId)?.tab).toMatchObject({ path: folder, meta: { dir: true } })
    if (scope !== seat) expect(records.get(scope, tabId)?.tab.path).toBe('/work/unrelated')
    expect(list.mock.calls[0]?.[0].sessionId).toBe(scope)
    expect(list.mock.calls[0]?.[1]).toEqual([folder])
    expect(host.textContent).toContain('found.txt')
    expect(host.querySelector('[data-loading-indicator]')).toBeNull()
  })

  it('leaves an unrelated editor’s unsaved draft and pending rename intact', async () => {
    const { render, ctx, store } = mount('side', folder)
    setEditorDirty(tabId, true, 'side', '/work/unrelated')
    retargetPathTabs(ctx, store, '/work/unrelated', '/work/renamed')
    await render()
    expect(isEditorDirty(tabId, 'side')).toBe(true)
    expect(consumeRetargetedPath(pathTabKey('side', tabId), '/work/unrelated', '/work/renamed')).toBe(true)
  })

  it('switches from the directory to a child file in place in merged mode', async () => {
    const { host, render, store, read, records, openResource } = mount('side', folder)
    store.setPrefs({ ...store.getPrefs(), editorExplorer: true })
    await render()
    read.mockResolvedValueOnce({ kind: 'text', content: 'found', size: 5, mtimeMs: 123 })
    const row = host.querySelector<HTMLElement>('[role="button"][title$="found.txt"]')!
    await act(async () => { row.click() })
    expect(openResource).not.toHaveBeenCalled()
    expect(records.get(seat, tabId)?.tab).toMatchObject({ path: `${folder}/found.txt`, meta: { dir: false } })
    expect(read).toHaveBeenLastCalledWith(expect.objectContaining({ sessionId: 'side' }), `${folder}/found.txt`)
    expect(records.get('side', tabId)?.tab.path).toBe('/work/unrelated')
  })

  it.each(['tab', 'side'])('opens a child file in the owner’s %s with its original resource session', async mode => {
    const { host, render, openResource } = mount('side', folder)
    await render()
    const row = host.querySelector<HTMLElement>('[role="button"][title$="found.txt"]')!
    if (mode === 'side') {
      act(() => { row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })) })
      const option = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
        .find(item => item.textContent?.trim() === 'Open to the Side')!
      act(() => { option.click() })
    } else act(() => { row.click() })
    expect(openResource).toHaveBeenCalledTimes(1)
    const [address, options] = openResource.mock.calls[0]!
    expect(parseFileAddress(address)).toMatchObject({ sessionId: 'side', path: 'report/logs/found.txt' })
    expect(options.preferNewPane === true).toBe(mode === 'side')
  })

  it('shows an error and retries a refused tab update', async () => {
    const { host, render, surface, read } = mount('side', folder)
    vi.spyOn(surface, 'update').mockReturnValueOnce(false)
    await render()
    const error = host.querySelector('[role="alert"]')
    expect(error?.textContent).toContain(folder)
    expect(host.querySelector('[data-loading-indicator]')).toBeNull()
    const retry = [...error!.querySelectorAll('button')].find(button => button.textContent === 'Retry')
    await act(async () => { retry!.click() })
    expect(read).toHaveBeenCalledTimes(2)
    expect(host.textContent).toContain('found.txt')
    expect(host.querySelector('[role="alert"]')).toBeNull()
  })

  it.each(['navigate', 'close'])('ignores a late directory response after %s', async action => {
    const { host, render, records, lifetime, read } = mount('side', folder)
    let reject!: (error: Error) => void
    read.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail }))
    await render()
    if (action === 'close') lifetime.abort()
    else await act(async () => { records.update(seat, tabId, { path: '/work/new' }) })
    await act(async () => { reject(directory) })
    expect(records.get('side', tabId)?.tab.path).toBe('/work/unrelated')
    if (action === 'close') expect(records.get(seat, tabId)?.tab.meta).toBeUndefined()
    else {
      expect(records.get(seat, tabId)?.tab.path).toBe('/work/new')
      expect(host.textContent).toContain('found.txt')
    }
  })
})
