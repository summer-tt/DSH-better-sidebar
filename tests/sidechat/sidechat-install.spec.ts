/** Pin the Host's exact version and distinguish a catalog offer from an installation. */
import { describe, expect, it, vi } from 'vitest'
import { ensureOfficialSidechat } from '../../src/client/sidechat/sidechat-install.ts'

const PLUGIN = '@deepseek-ai/dsh-client-ui-sidechat'
const version = '0.3.0-rc.2'
const catalog = (release = version, name = '@deepseek-ai/dsh-example') => ({
  name, official: true, enabled: false, installed: false, availability: 'missing',
  installTarget: { spec: `${name}@${release}`, version: release },
})
const installed = { name: PLUGIN, availability: 'profile', installed: true, enabled: false }
const applied = { ok: true, value: { application: 'applied' } }

function setup(bundles: unknown[] = [catalog()]) {
  const manager = {
    listBundles: vi.fn<() => Promise<unknown>>().mockResolvedValue({ ok: true, value: bundles }),
    installBundle: vi.fn<() => Promise<unknown>>().mockResolvedValue(applied),
    setBundleEnabled: vi.fn<() => Promise<unknown>>().mockResolvedValue(applied),
  }
  const ensure = () => ensureOfficialSidechat({ get: (key: string) => key === 'remote.pluginManager' ? manager : undefined } as never)
  return { ...manager, ensure }
}

describe('official side-chat install', () => {
  it.each([version, '0.3.0-rc.3', '0.3.0'])('pins the Host catalog version %s and verifies the installation', async release => {
    const { ensure, listBundles, installBundle, setBundleEnabled } = setup([
      { ...catalog(release), installed: true, version: '0.2.3' },
      { ...catalog('0.1.0'), official: false },
    ])
    await expect(ensure()).resolves.toEqual({ kind: 'reload-required' })
    // The 0.3 Remote gateway rejects a call with no argument object.
    expect(listBundles).toHaveBeenCalledExactlyOnceWith({})
    expect(installBundle).toHaveBeenCalledExactlyOnceWith(`${PLUGIN}@${release}`, {
      enabled: true, saveExact: true, expected: { name: PLUGIN, version: release },
    })
    expect(setBundleEnabled).not.toHaveBeenCalled()
  })

  it('installs the Host offer for a missing bundle instead of enabling an absent package', async () => {
    const spec = 'link:/checkout/sidechat'
    const { ensure, installBundle, setBundleEnabled } = setup([{ ...catalog(version, PLUGIN), installTarget: { spec, version } }])
    await expect(ensure()).resolves.toEqual({ kind: 'reload-required' })
    expect(installBundle).toHaveBeenCalledExactlyOnceWith(spec, { enabled: true, saveExact: true, expected: { name: PLUGIN, version } })
    expect(setBundleEnabled).not.toHaveBeenCalled()
  })

  it('makes no changes for missing, conflicting or unpinned targets', async () => {
    for (const rows of [[], [catalog(), catalog('0.3.0-rc.1', PLUGIN)], [catalog('alpha')],
      [{ ...catalog(version, PLUGIN), installTarget: { spec: `${PLUGIN}@alpha`, version } }]]) {
      const { ensure, installBundle, setBundleEnabled } = setup(rows)
      await expect(ensure()).resolves.toEqual({ kind: 'failed', message: 'dsh-runtime-version-unavailable' })
      expect(installBundle).not.toHaveBeenCalled()
      expect(setBundleEnabled).not.toHaveBeenCalled()
    }
  })

  it('only enables a disabled profile or shipped bundle', async () => {
    for (const row of [installed, { ...installed, installed: false, availability: 'installation' }]) {
      const { ensure, installBundle, setBundleEnabled } = setup([row])
      await expect(ensure()).resolves.toEqual({ kind: 'reload-required' })
      expect(setBundleEnabled).toHaveBeenCalledExactlyOnceWith(PLUGIN, true)
      expect(installBundle).not.toHaveBeenCalled()
    }
  })

  it('distinguishes ready, missing files and a failed load without changing the profile', async () => {
    for (const [row, kind] of [
      [{ ...installed, enabled: true }, 'ready'],
      [{ ...installed, availability: 'missing' }, 'failed'],
      [{ ...installed, enabled: true, error: { code: 'incompatible-version' } }, 'failed'],
    ] as const) {
      const { ensure, installBundle, setBundleEnabled } = setup([row])
      await expect(ensure()).resolves.toMatchObject({ kind })
      expect(installBundle).not.toHaveBeenCalled()
      expect(setBundleEnabled).not.toHaveBeenCalled()
    }
  })

  it.each(['restart-required', 'cancelled', 'overridden'])('honors %s without retrying', async application => {
    const { ensure, installBundle } = setup()
    installBundle.mockResolvedValue({ ok: true, value: { application } })
    await expect(ensure()).resolves.toMatchObject({ kind: application === 'restart-required' ? application : 'failed' })
    expect(installBundle).toHaveBeenCalledTimes(1)
  })

  it('shows pnpm failure codes without exposing credentials or trying a different spec', async () => {
    const { ensure, installBundle } = setup()
    installBundle.mockResolvedValue({ ok: true, value: {
      application: 'failed', error: { code: 'operation-error', diagnostic: 'https://secret@registry.invalid' },
      packageResult: { output: '[ERR_PNPM_UNEXPECTED_STORE] Unexpected store location\n/Users/private' },
    } })
    await expect(ensure()).resolves.toEqual({ kind: 'failed', message: 'operation-error (ERR_PNPM_UNEXPECTED_STORE)' })
    expect(installBundle).toHaveBeenCalledTimes(1)
  })

  it('stops immediately on a version refusal or a rejected Remote call', async () => {
    const { ensure, installBundle } = setup()
    const incompatible = [{ name: PLUGIN, version, runtimeVersion: '0.3.0-rc.3' }]
    installBundle.mockResolvedValueOnce({ ok: true, value: { application: 'failed', error: { code: 'incompatible-version', incompatible } } })
    await expect(ensure()).resolves.toEqual({ kind: 'failed', message: `incompatible-version (${PLUGIN}@${version} (DSH 0.3.0-rc.3))` })
    expect(installBundle).toHaveBeenCalledTimes(1)
    installBundle.mockRejectedValueOnce(new Error('Host disconnected'))
    await expect(ensure()).resolves.toEqual({ kind: 'failed', message: 'plugin-manager-error (Host disconnected)' })
    expect(installBundle).toHaveBeenCalledTimes(2)
  })

  it('reports the rejected version and running version when enabling fails', async () => {
    const { ensure, setBundleEnabled } = setup([installed])
    const incompatible = [{ name: PLUGIN, version: '0.3.0-rc.1', runtimeVersion: version }]
    setBundleEnabled.mockResolvedValue({ ok: true, value: { application: 'failed', error: { code: 'incompatible-version', incompatible } } })
    await expect(ensure()).resolves.toEqual({ kind: 'failed', message: `incompatible-version (${PLUGIN}@0.3.0-rc.1 (DSH ${version}))` })
  })

  it('keeps useful remote and management errors while suppressing sensitive text', async () => {
    const { ensure, listBundles, installBundle } = setup()
    listBundles.mockResolvedValueOnce({ ok: false, error: { code: 'network', message: 'Host offline' } })
    await expect(ensure()).resolves.toEqual({ kind: 'failed', message: 'network (Host offline)' })
    installBundle.mockResolvedValueOnce({ ok: true, value: { application: 'failed', error: { code: 'operation-error', diagnostic: 'Profile is locked' } } })
    await expect(ensure()).resolves.toEqual({ kind: 'failed', message: 'operation-error (Profile is locked)' })
    installBundle.mockResolvedValueOnce({ ok: false, error: { code: 'network', message: 'Authorization: Bearer private' } })
    await expect(ensure()).resolves.toEqual({ kind: 'failed', message: 'network' })
    expect(installBundle).toHaveBeenCalledTimes(2)
  })

  it('reports a missing plugin-manager service instead of throwing', async () => {
    await expect(ensureOfficialSidechat({ get: () => undefined } as never)).resolves.toEqual({
      kind: 'failed', message: 'plugin-manager-unavailable',
    })
  })
})
