/** Restore the native layout produced by clicking a folder link inside a side conversation. */
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { createHostApi, dismissOnboarding, gotoPage, hostRpc } from './host'

test('a cross-session directory with a trailing slash shows the resource session’s files', async ({ page }) => {
  const workspace = process.env.DSH_E2E_WORKSPACE
  test.skip(!workspace, 'uses an isolated mount workspace')
  const api = await createHostApi()
  try {
    const root = mkdtempSync(join(realpathSync(workspace!), 'folder-session-'))
    const directory = join(root, 'report', 'logs')
    mkdirSync(directory, { recursive: true })
    writeFileSync(join(directory, 'folder-probe.txt'), 'folder listing probe')
    const created = await hostRpc<{ workspace: { workspaceId: string } }>(api, 'workspace.create', { path: root })
    const createSession = async () => (await hostRpc<{ sessionId: string }>(api, 'session.create', {
      workspaceId: created.value.workspace.workspaceId,
    })).value.sessionId
    const resource = await createSession()
    const seat = await createSession()
    const address = `dsh-resource://file/session/${encodeURIComponent(resource)}/report/logs/`
    await page.addInitScript(({ seat, address }) => {
      if (window !== window.top) return
      const layout = {
        nodes: { pane1: { id: 'pane1', kind: 'pane', host: 'dock', tabs: ['tab2'], activeTabId: 'tab2' } },
        tabs: { tab2: { id: 'tab2', kind: 'editor', title: 'logs', contentId: address } },
        rootId: 'pane1', activePaneId: 'pane1', floats: [], expanded: true, mode: 'push',
      }
      localStorage.setItem(`dsh.sidebar-right.v1.${seat}`, JSON.stringify({ bySession: { [seat]: { layout, minted: 2 } } }))
    }, { seat, address })
    const listing = page.waitForRequest(request => request.url().endsWith('/sidebar/api/fs.trees')
      && request.postDataJSON().sessionId === resource, { timeout: 30_000 })
    await Promise.all([listing, gotoPage(page, { session: seat }).then(() => dismissOnboarding(page))])
    const panel = page.locator('[data-sidebar-right-panel]')
    const file = panel.locator('[role="button"][title$="folder-probe.txt"]')
    await expect(file).toBeVisible({ timeout: 15_000 })
    await expect(panel.locator('[data-loading-indicator]:visible')).toHaveCount(0)
    const read = page.waitForRequest(request => request.url().endsWith('/sidebar/api/fs.read')
      && request.postDataJSON().sessionId === resource && request.postDataJSON().path.endsWith('folder-probe.txt'), { timeout: 15_000 })
    await Promise.all([read, file.click({ position: { x: 8, y: 8 } })])
    await expect(panel.getByText('folder listing probe').filter({ visible: true }).first()).toBeVisible({ timeout: 15_000 })
  } finally {
    await api.dispose()
  }
})
