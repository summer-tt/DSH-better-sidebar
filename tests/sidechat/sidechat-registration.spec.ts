// @vitest-environment jsdom
/** The official renderer keeps the composer visible for initial focus during history loading. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apply } from '../../src/client/index.tsx'
import { attachLocale } from '../../src/client/locales/index.ts'

interface SlotRegistration {
  readonly name: string
  readonly id?: string
}

function createHost() {
  const injected: string[] = []
  const registered: SlotRegistration[] = []
  const cleanups: Array<() => unknown> = []
  const provided = new Map<string, unknown>()
  const locale = {
    getSnapshot: () => ({ active: 'en' }),
    subscribe: () => () => {},
    register: () => () => {},
    bind: () => (key: string) => key,
  }
  const sessions = {
    list: { getSnapshot: () => ({ byId: {} }), subscribe: () => () => {} },
  }
  const ctx = {
    locale,
    sessions,
    slots: {
      inject: (name: string, factory: () => unknown) => {
        injected.push(name)
        const disposer = factory()
        return typeof disposer === 'function' ? disposer : () => {}
      },
      register: (options: SlotRegistration) => {
        registered.push(options)
        return () => {}
      },
    },
    effect: (callback: () => unknown) => {
      const disposer = callback()
      if (typeof disposer === 'function') cleanups.push(disposer as () => unknown)
    },
    provide: (name: string, value: unknown) => {
      provided.set(name, value)
      return () => { provided.delete(name) }
    },
    get: (name: string) => name === 'sessions' ? sessions : provided.get(name),
    inject: () => ({ dispose: () => {} }),
    on: () => () => {},
  }
  return {
    ctx,
    injected,
    registered,
    dispose: () => {
      for (const cleanup of cleanups.splice(0).reverse()) {
        void cleanup()
      }
    },
  }
}

describe('side-chat client activation', () => {
  afterEach(() => {
    attachLocale(undefined)
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('leaves the official conversation slot to the host while registering the composer menu', () => {
    vi.useFakeTimers()
    // Keep the boot settings read pending so activation never mounts the UI.
    vi.stubGlobal('fetch', vi.fn(() => new Promise<never>(() => {})))
    const host = createHost()
    try {
      apply(host.ctx as never)
      expect(host.injected).toContain('conversation.input.left')
      expect(host.registered).toEqual(expect.arrayContaining([
        expect.objectContaining({ name: 'conversation.input.left', id: 'dsh-better-sidebar:sidechat-menu' }),
      ]))
      expect(host.injected).not.toContain('sidechat.conversation')
      expect(host.registered.filter(entry => entry.name === 'sidechat.conversation')).toEqual([])
    } finally {
      host.dispose()
    }
  })
})
