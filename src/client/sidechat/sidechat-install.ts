/**
 * Installing and enabling the official side-conversation plugin.
 *
 * The plugin's side chat is the official plugin's surface, so a deployment
 * without it has no side conversations at all. Rather than carrying a second
 * backend (the retired subagent engine), the hub offers one action: install
 * the official bundle with `enabled: true`, or just enable it when it is
 * already installed. Both go through the Host's plugin manager Remote — the
 * same API the Plugins page calls.
 *
 * Outcomes stay honest about what the user must do next: a fresh bundle's
 * client entry is only served after the page reloads, and a profile change the
 * Host marks `restart-required` needs an application restart.
 */
import type { Context } from '../../shared/context-types.ts'
import { OFFICIAL_SIDECHAT_PLUGIN_ID } from './SidechatOfficial.tsx'

interface Failure {
  readonly code?: string
  readonly message?: string
  readonly diagnostic?: string
  readonly incompatible?: readonly { name: string; version: string; runtimeVersion: string }[]
}

type RemoteResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: Failure }

interface BundleInfo {
  readonly name: string
  readonly official: boolean
  readonly enabled: boolean
  readonly installed: boolean
  readonly availability: 'installation' | 'profile' | 'missing'
  readonly installTarget?: { readonly spec: string; readonly version: string }
  readonly error?: Failure
}

interface ChangeResult {
  readonly application: 'applied' | 'restart-required' | 'overridden' | 'failed' | 'cancelled'
  readonly error?: Failure
  readonly packageResult?: { readonly output: string; readonly kind?: string }
}

/** The client plugin-manager Remote namespace (mounted by the Plugins panel). */
interface PluginManagerRemote {
  /**
   * The `options` object is optional in 0.3.0's declaration, but the Remote
   * gateway counts PARAMETERS and rejects a zero-argument call even when the
   * object is optional ("expected 1 argument(s), got 0"), so callers must pass
   * an empty object.
   */
  listBundles(options?: { readonly names?: readonly string[] }): Promise<RemoteResult<readonly BundleInfo[]>>
  installBundle(spec: string, options?: {
    enabled: true
    saveExact: true
    expected: { readonly name: string; readonly version: string }
  }): Promise<RemoteResult<ChangeResult>>
  setBundleEnabled(name: string, enabled: boolean): Promise<RemoteResult<ChangeResult>>
}

// The Host builds every official on-demand installTarget with getDshRuntimeVersion().
// Side chat itself is outside that catalog on rc.2. Ignore installed package
// versions, which can belong to a previous release of the profile.
function installTarget(bundles: readonly BundleInfo[], sidechat?: BundleInfo): BundleInfo['installTarget'] {
  const versions = new Set<string>()
  for (const bundle of bundles) {
    if (bundle.official && bundle.installTarget) versions.add(bundle.installTarget.version)
  }
  const [version] = versions
  if (versions.size !== 1 || !version || !/^\d+\.\d+\.\d+(?:-[\w-]+(?:\.[\w-]+)*)?(?:\+[\w-]+(?:\.[\w-]+)*)?$/.test(version)) return undefined
  const spec = `${OFFICIAL_SIDECHAT_PLUGIN_ID}@${version}`
  const offered = sidechat?.installTarget
  if (!offered) return { spec, version }
  if (!sidechat.official || offered.version !== version) return undefined
  return offered.spec === spec || offered.spec.startsWith('link:') ? offered : undefined
}

/** The outcome the hub renders. */
export type OfficialSidechatEnsure =
  /** Installed and enabled: the hub can offer side conversations now. */
  | { readonly kind: 'ready' }
  /** Installed/enabled in the profile: a page reload loads the client entry. */
  | { readonly kind: 'reload-required' }
  /** Changed in the profile: only an application restart activates it. */
  | { readonly kind: 'restart-required' }
  /** Nothing changed; the message names the step that failed. */
  | { readonly kind: 'failed'; readonly message: string }

/** Read the plugin-manager Remote namespace, or undefined when the panel is absent. */
function pluginManagerOf(ctx: Context): PluginManagerRemote | undefined {
  const read = ctx.get as unknown as (key: string) => unknown
  try {
    // The namespace is its own Cordis service (`remote.pluginManager`),
    // mounted by the Plugins panel client; `get` reaches it without the
    // nested-property inject gate.
    return read.call(ctx, 'remote.pluginManager') as PluginManagerRemote | undefined
    /* v8 ignore next 3 -- a registry that throws on `get` has no plugin manager */
  } catch {
    return undefined
  }
}

// Never render raw package output (registry credentials, local paths, etc.).
function failure(fallback: string, error?: Failure, run?: ChangeResult['packageResult']): OfficialSidechatEnsure {
  const code = error?.code ?? fallback
  const incompatible = error?.incompatible?.[0]
  const text = [error?.diagnostic, error?.message, run?.output].join('\n')
  const pnpm = text.match(/\bERR_PNPM_[A-Z0-9_]+\b/)?.[0]
  const detail = incompatible
    ? `${incompatible.name}@${incompatible.version} (DSH ${incompatible.runtimeVersion})`
    : pnpm ?? (run?.kind && run.kind !== 'unknown' ? run.kind : undefined)
  if (detail) return { kind: 'failed', message: `${code} (${detail})` }
  const reason = (error?.message ?? error?.diagnostic)?.split(/\r?\n/, 1)[0]?.trim()
  // Keep short plain diagnostics, dropping URLs, paths and authentication data.
  const safe = reason && reason !== code && reason.length <= 180
    && !/[/\\@=]|auth|token|password|secret|credential|bearer|api[-_ ]?key/i.test(reason)
  return { kind: 'failed', message: safe ? `${code} (${reason})` : code }
}

function outcome(result: RemoteResult<ChangeResult>, fallback: string): OfficialSidechatEnsure {
  if (!result.ok) return failure(fallback, result.error)
  const { application, error, packageResult } = result.value
  if (application === 'restart-required') return { kind: 'restart-required' }
  if (application === 'applied') return { kind: 'reload-required' }
  return failure(application, error, packageResult)
}

/**
 * Install or enable the official side-conversation plugin.
 *
 * An installed-but-disabled bundle is only re-enabled (its files are already
 * in the profile); a missing one is installed with enablement in the same
 * operation, exactly like the Plugins page's "install and enable" path.
 * @param ctx - the client context.
 * @returns what the caller should tell the user, and whether a reload is due.
 */
export async function ensureOfficialSidechat(ctx: Context): Promise<OfficialSidechatEnsure> {
  const manager = pluginManagerOf(ctx)
  if (manager === undefined) return { kind: 'failed', message: 'plugin-manager-unavailable' }
  try {
    const listed = await manager.listBundles({})
    if (!listed.ok) return failure('list-failed', listed.error)
    const bundle = listed.value.find(row => row.name === OFFICIAL_SIDECHAT_PLUGIN_ID)
    if (bundle?.error) return failure('bundle-error', bundle.error)
    if (bundle?.installed || bundle?.availability === 'installation') {
      if (bundle.availability === 'missing') return failure('bundle-files-missing')
      if (bundle.enabled) return { kind: 'ready' }
      return outcome(await manager.setBundleEnabled(OFFICIAL_SIDECHAT_PLUGIN_ID, true), 'enable-failed')
    }
    const target = installTarget(listed.value, bundle)
    if (!target) return failure('dsh-runtime-version-unavailable')
    return outcome(await manager.installBundle(target.spec, {
      enabled: true,
      saveExact: true,
      expected: { name: OFFICIAL_SIDECHAT_PLUGIN_ID, version: target.version },
    }), 'install-failed')
  } catch (error) {
    return failure('plugin-manager-error', error instanceof Error ? error : undefined)
  }
}
