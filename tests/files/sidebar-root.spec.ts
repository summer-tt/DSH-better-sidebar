import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createSidebarRoot } from '../../src/host/sidebar-root.ts'
import type { Context } from '../../src/shared/context-types.ts'

describe('sidebar root request sharing', () => {
  it('shares only concurrent requests with identical session, fallback and mode', async () => {
    let follow = true
    let cwd = resolve('/current')
    const workingDirectory = { get: vi.fn(() => cwd) }
    const ctx = {
      sessions: { get: () => ({ header: { cwd: resolve('/old-header') } }) },
      get: (name: string) => name === 'workingDirectory' ? workingDirectory : undefined,
    } as unknown as Context
    const root = createSidebarRoot(ctx, () => follow)
    const linked = resolve('/linked')
    vi.stubEnv('DSH_SIDEBAR_WORKTREE_ROOT', linked)
    try {
      const first = root('s1', linked)
      expect(root('s1', linked)).toBe(first)
      const otherSession = root('s2', linked)
      const otherHint = root('s1', resolve('/other'))
      expect(otherSession).not.toBe(first)
      expect(otherHint).not.toBe(first)
      follow = false
      const current = root('s1', linked)
      expect(root('s1', linked)).toBe(current)
      expect(await Promise.all([first, otherSession, otherHint, current])).toEqual([linked, linked, linked, cwd])
      expect(workingDirectory.get).toHaveBeenCalledTimes(4)
      cwd = resolve('/after-cd')
      await expect(root('s1', linked)).resolves.toBe(cwd)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('drops failed resolutions so the next request can read the live directory', async () => {
    const get = vi.fn().mockImplementationOnce(() => { throw new Error('temporarily unavailable') })
      .mockReturnValue(resolve('/after-retry'))
    const root = createSidebarRoot({
      sessions: { get: () => ({}) },
      get: () => ({ get }),
    } as unknown as Context, () => false)
    await expect(root('s1')).rejects.toThrow('temporarily unavailable')
    await expect(root('s1')).resolves.toBe(resolve('/after-retry'))
  })
})
