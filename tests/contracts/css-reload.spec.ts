/** A page can outlive multiple Sidebar builds. Exercise the emitted style installers in that same document. */
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { transform } from 'lightningcss'
import { build } from 'tsdown'
import { expect, it } from 'vitest'
import configs from '../../tsdown.config.ts'

const { JSDOM } = createRequire(import.meta.url)('jsdom') as { JSDOM: new (html: string) => { window: Window & typeof globalThis } }
const shellPath = 'src/client/shell/shell.module.css'
const shellFile = fileURLToPath(new URL(`../../${shellPath}`, import.meta.url))

async function buildStyles(entry: string, document: Document) {
  const directory = await mkdtemp(join(tmpdir(), 'sidebar-css-reload-'))
  try {
    const config = configs.find(row => typeof row.entry === 'object' && row.entry && entry in row.entry)!
    const input = join(directory, 'entry.ts')
    const outDir = join(directory, 'dist')
    await writeFile(join(directory, 'plain.css'), '.plain { padding: 8px; }')
    await writeFile(input, `import shell from ${JSON.stringify(shellFile)}; import './plain.css'; export { shell };`)
    await build({ config: false, entry: input, outDir, format: 'iife', platform: 'browser', target: 'es2023',
      dts: false, sourcemap: false, clean: false, plugins: config.plugins, outputOptions: { name: 'fixture' } })
    const output = (await readdir(outDir)).find(name => name.endsWith('.js'))!
    const code = await readFile(join(outDir, output), 'utf8')
    return () => {
      const context: { document: Document; fixture?: { shell: Record<string, string> } } = { document }
      runInNewContext(code, context)
      return context.fixture!.shell
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

it('repairs stale workbench styles in place and keeps the collapsed panel out of the title bar', async () => {
  const { window } = new JSDOM('<!doctype html><html data-platform="darwin"><head></head><body></body></html>')
  const { document, MutationObserver } = window
  const getComputedStyle = window.getComputedStyle.bind(window)
  const load = await buildStyles('client', document)
  const style = document.createElement('style')
  style.dataset.pluginCss = 'dsh-better-sidebar/shell.module.css'
  style.textContent = '.old_bottomPanel { position: absolute }'
  const plain = document.createElement('style')
  plain.dataset.pluginCss = 'dsh-better-sidebar/plain.css'
  plain.textContent = '.plain { padding: 1px; }'
  const other = document.createElement('style')
  other.dataset.pluginCss = 'another-plugin/shell.module.css'
  other.textContent = '.other { display: block }'
  document.head.append(style, other, plain)
  const host = document.createElement('div')
  host.dataset.dshPanelHost = ''
  const panel = document.createElement('div')
  const close = document.createElement('button')
  panel.append(close)
  host.append(panel)
  document.body.append(host)
  try {
    const shell = load()
    // A relative filename gives the canonical hash regardless of checkout location.
    const canonical = transform({ filename: shellPath, code: await readFile(shellFile), cssModules: { pattern: '[hash]_[local]' } })
    expect(shell.bottomPanel).toBe(canonical.exports!.bottomPanel!.name)
    panel.className = `${shell.bottomPanel} ${shell.bottomPanelHidden}`
    close.className = shell.bottomClose!
    expect(getComputedStyle(host).position).toBe('fixed')
    expect(getComputedStyle(panel).position).toBe('absolute')
    expect(getComputedStyle(panel).visibility).toBe('hidden')
    expect(getComputedStyle(panel).pointerEvents).toBe('none')
    expect(style.textContent).toContain('[data-dsh-panel-host]>*{-webkit-app-region:no-drag}')
    panel.classList.remove(shell.bottomPanelHidden!)
    expect(getComputedStyle(panel).visibility).toBe('visible')
    expect(getComputedStyle(panel).bottom).toBe('0px')
    expect(getComputedStyle(close).position).toBe('absolute')
    expect(getComputedStyle(close).right).toBe('6px')
    expect(plain.textContent).toContain('8px')
    expect(other.textContent).toBe('.other { display: block }')
    expect(style.nextSibling).toBe(other)
    expect(other.nextSibling).toBe(plain)

    // Identical CSS from another activation or a lazy chunk must not rewrite or append a style.
    const lazy = await buildStyles('editor', document)
    const observer = new MutationObserver(() => {})
    observer.observe(document.head, { childList: true, subtree: true, characterData: true })
    try {
      load()
      expect(lazy().bottomPanel).toBe(shell.bottomPanel)
      expect(observer.takeRecords()).toHaveLength(0)
    } finally {
      observer.disconnect()
    }
    plain.textContent = '.plain { padding: 2px; }'
    lazy()
    expect(plain.textContent).toContain('8px')
    expect(document.querySelectorAll('style[data-plugin-css^="dsh-better-sidebar/"]')).toHaveLength(2)
  } finally {
    window.close()
  }
})
