/**
 * Vitest global setup.
 *
 * Node ≥ 22 defines a `localStorage` accessor on globalThis that resolves to
 * `undefined` unless the process was started with `--localstorage-file`
 * ("localStorage is not available because --localstorage-file was not
 * provided"). Because that key already exists, the jsdom environment's
 * global population never installs the document's own store, so a test
 * calling the bare global `localStorage` throws "Cannot read properties of
 * undefined" even though jsdom has a working one.
 *
 * Bridge the two: point the global at the jsdom window's Storage. The jsdom
 * environment exposes its instance as `globalThis.jsdom`; node-only suites
 * (no jsdom global) keep Node's accessor untouched.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll } from 'vitest'

// Vitest runs setup once per isolated spec. Keep cwd at the checkout because
// the manifest and source-contract tests resolve their inputs from there.
const home = mkdtempSync(join(tmpdir(), 'sidebar-test-'))
afterAll(() => rmSync(home, { recursive: true, force: true, maxRetries: 3 }))
for (const key of Object.keys(process.env)) {
  if (!/^(PATH|PATHEXT|SystemRoot|ComSpec|WINDIR|LANG|LC_ALL|TZ|CI|NODE_ENV|VITEST|VITEST_.*)$/i.test(key)) {
    delete process.env[key]
  }
}
const temp = join(home, 'tmp')
mkdirSync(temp)
Object.assign(process.env, {
  HOME: home, USERPROFILE: home, TMPDIR: temp, TEMP: temp, TMP: temp,
  DSH_HOME: join(home, '.dsh'), DSH_AGENTS_HOME: join(home, '.agents'),
  XDG_CACHE_HOME: join(home, '.cache'), NO_PROXY: '*', GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: join(home, '.gitconfig'), GIT_TERMINAL_PROMPT: '0',
  // TMPDIR may live inside the checkout. Fixtures must never discover its Git history.
  GIT_CEILING_DIRECTORIES: home,
})
// Use a fallback identity, leaving each fixture's local user config in charge.
writeFileSync(join(home, '.gitconfig'), '[user]\nname = Sidebar Test\nemail = sidebar@example.invalid\n')

const jsdomWindow = (globalThis as { jsdom?: { window?: Window } }).jsdom?.window
const storage = jsdomWindow?.localStorage ?? (typeof window === 'undefined' ? undefined : window.localStorage)
if (storage !== undefined) {
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  })
}

// DSH 0.2.2-rc.2's Menu measures its child card with a ResizeObserver in a
// layout effect. jsdom (and node-only suites) have no ResizeObserver, and the
// menu throws during commit before any test body runs. A no-op observer is
// enough for tests: the host still measures once synchronously in the same
// effect, which is what sets `data-submenu-layout`.
if (typeof (globalThis as { ResizeObserver?: unknown }).ResizeObserver === 'undefined') {
  class ResizeObserverStub {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  Object.defineProperty(globalThis, 'ResizeObserver', {
    value: ResizeObserverStub,
    configurable: true,
    writable: true,
  })
}
