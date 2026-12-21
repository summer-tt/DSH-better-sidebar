/**
 * Host baseline contract: package DSH peers/dev pins and engine floor stay on
 * the same rc4 support line.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const baseline = '0.3.0-rc.4'
const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))

describe('DSH host baseline', () => {
  it('keeps the engine floor on the exact baseline', () => {
    expect(pkg.engines?.dsh).toBe(`>=${baseline} <0.4.0`)
  })

  it('keeps all DSH package peers and dev pins on the exact baseline', () => {
    for (const [section, prefix] of [['peerDependencies', '^'], ['devDependencies', '']] as const) {
      const entries = Object.entries(pkg[section]).filter(([name]) => name.startsWith('@deepseek-ai/dsh-'))
      expect(entries.length, section).toBeGreaterThan(0)
      for (const [name, version] of entries) {
        expect(version, `${section}.${name}`).toBe(`${prefix}${baseline}`)
      }
    }
  })

  it('does not publish or depend on the retired invariant companion', () => {
    expect(pkg.exports).not.toHaveProperty('./invariant')
    expect(pkg.files).not.toContain('lib/invariant.js')
    for (const section of ['peerDependencies', 'devDependencies', 'dependencies']) {
      expect(pkg[section]).not.toHaveProperty('@deepseek-ai/dsh-invariants')
    }
  })

})
