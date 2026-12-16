/**
 * layout.css must let the DSH conversation column shrink below its content
 * size. Without min-height:0 a long unbreakable URL grows the grid item
 * past the viewport and clips the composer. Inside a side conversation only
 * the permission control is always compact. The Host owns the model layout.
 */
// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync('src/client/shell/layout.css', 'utf8')

describe('side conversation composer', () => {
  it.each(['wide', 'compact'])('preserves the Host model display in a %s row', (mode) => {
    const fixture = document.createElement('div')
    fixture.setAttribute('data-sidechat', '')
    // Simulate the two Host layout decisions. jsdom has no width measurement.
    const text = mode === 'wide' ? 'inline-flex' : 'none'
    const icon = mode === 'wide' ? 'none' : 'block'
    fixture.innerHTML = `
      <style>.model-label { display: ${text} } .model-icon { display: ${icon} }</style>
      <style>${css}</style>
      <div data-slot="conversation.input.model"><button>
        <svg class="model-icon"></svg><span class="model-label">Model · High</span>
      </button></div>
      <div data-slot="conversation.input.permission"><button>
        <span class="permission-icon"></span><span class="permission-label">Access mode</span>
      </button></div>`
    document.body.append(fixture)
    try {
      const display = (selector: string) => getComputedStyle(fixture.querySelector(selector)!).display
      expect(display('.model-label')).toBe(text)
      expect(display('.model-icon')).toBe(icon)
      expect(display('.permission-icon')).not.toBe('none')
      expect(display('.permission-label')).toBe('none')
    } finally {
      fixture.remove()
    }
  })
})

describe('layout.css conversation column', () => {
  it('leaves submenu placement to the host instead of flip-flopping it in CSS', () => {
    // DSH 0.2.2-rc.2 positions menus from a CSS anchor and renders submenus in
    // their own surface, so the plugin's old submenu flip/offset workaround was
    // deleted (the call sites pass `anchorPoint` instead). A reintroduced rule
    // would fight the host's own placement.
    expect(css).not.toContain('data-dsh-sidebar-submenu')
  })
  it('targets the AppFrame center column through the shell-written tag', () => {
    // The bottom-push rule anchors on the [data-dsh-center-col] tag the
    // Sidebar shell's locator writes onto the measured column node (see
    // Sidebar.tsx locate) — not on a `:has()` selector, whose cache
    // invalidates on every #root subtree mutation (the streaming chat).
    expect(css).toContain('[data-dsh-center-col]')
    expect(css).not.toContain(':has(')
  })

  it('allows the center column to shrink and wrap long tokens', () => {
    expect(css).toMatch(/min-height:\s*0/)
    expect(css).toMatch(/overflow-wrap:\s*anywhere/)
  })

  it('leaves overflow ownership to the host conversation descendants', () => {
    const conversationRule = css.match(
      /#root \[data-dsh-center-col\][\s\S]*?\{([\s\S]*?)\n\}/,
    )?.[1]
    expect(conversationRule).toBeDefined()
    expect(conversationRule).not.toMatch(/(?:^|[;\s])overflow\s*:/)
  })
})
