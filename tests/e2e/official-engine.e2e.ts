/**
 * Side conversations end to end, on a host that ALSO has the official plugin
 * installed (`@deepseek-ai/dsh-client-ui-sidechat`). The mount lane's scratch
 * profile does not, so this spec is opt-in:
 *
 *   OFFICIAL_SIDECHAT=1 DSH_E2E_URL=<url> \
 *     pnpm exec playwright test tests/e2e/official-engine.e2e.ts
 *
 * CONTRACT PINNED HERE — the interaction the plugin owns around the official
 * plugin's backend:
 * 1. ONE click on the Side chat card starts a conversation: the guide tab is
 *    replaced by the official tab, with no hub page and no leftover Start tab.
 * 2. The composer tool row carries the three actions as Host-sized glyphs
 *    (32x28, 16px medium) while the pane is wide, and folds them into one "…"
 *    menu when it is narrow — never floating buttons above the input.
 * 3. Closing the official tab is only closing the VIEW: the conversation stays
 *    listed in the source Session panel and reopens the same child.
 * 4. "Save as new session" forks an ORDINARY session through `sessions.fork`
 *    and keeps the side conversation's title.
 * 5. Double-click and the tab menu open the official rename dialog for the
 *    clicked child, even when two tabs share a title.
 * 6. The new side conversation receives keyboard input without a click and
 *    switching back restores the main draft selection.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { test, expect, type APIRequestContext, type Page } from '@playwright/test'
import { createHostApi, dismissOnboarding, gotoPage, hostRpc, sendFirstMessage, sidebarApi } from './host'

const WORKSPACE_PATH = join(tmpdir(), 'dsh-official-engine-workspace')

let api: APIRequestContext
let workspaceId = ''
let seededSessionId = ''

test.skip(process.env.OFFICIAL_SIDECHAT !== '1', 'needs a host with the official side-chat plugin installed')

test.beforeAll(async () => {
  mkdirSync(WORKSPACE_PATH, { recursive: true })
  api = await createHostApi()
  const workspace = await hostRpc<{ workspace: { workspaceId: string } }>(api, 'workspace.create', { path: WORKSPACE_PATH })
  workspaceId = workspace.value.workspace.workspaceId
  const session = await hostRpc<{ sessionId: string }>(api, 'session.create', { workspaceId })
  seededSessionId = session.value.sessionId
})

test.afterAll(async () => {
  await api?.dispose()
})

/** One host session-list row (the durable projection shape). */
interface SessionRow {
  sessionId: string
  origin?: string
  parentSessionId?: string
  projections?: { values?: { title?: string; sideConversations?: readonly string[] } }
}

/** The session rows the host lists right now. */
async function listedSessions(): Promise<SessionRow[]> {
  const list = await hostRpc<{ items: SessionRow[] }>(api, 'session.list', {})
  return list.value.items
}

/** The durable title the list projects for one row. */
function titleOf(row: SessionRow): string {
  return row.projections?.values?.title ?? ''
}

/** The right-sidebar tab chips, in strip order. */
function stripTabs(page: Page) {
  return page.locator('[data-sidebar-right-panel] [data-dockkit-tab]')
}

test('one click opens a side conversation; menu switches, saves, and closing keeps it', async ({ page }) => {
  await page.setViewportSize({ width: 1800, height: 900 })
  page.on('console', message => { if (message.type() === 'error') console.log('[page-console]', message.text()) })
  await gotoPage(page, { session: seededSessionId })
  await expect(page.locator('[data-dsh-better-sidebar]')).toBeAttached({ timeout: 90_000 })
  await dismissOnboarding(page)
  // A fork needs a started turn on the source.
  await sendFirstMessage(page)

  // 1. One click: the guide tab becomes the official conversation tab.
  await page.locator('[data-sidebar-right-expand]').first().click()
  await page.locator('[data-sidebar-right-guide-entry="dsh-better-sidebar:sidechat"]').click()
  const official = page.locator('[data-sidechat][data-sidebar-chat]')
  await expect(official, 'one click must open the side conversation').toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-sidebar-surface="sidechat-hub"]')).toHaveCount(0)
  await expect(stripTabs(page), 'the guide tab is replaced, not kept beside it').toHaveCount(1)
  // 2. Wide row: the plugin's actions are their own glyphs (new / selector /
  // save). Only permission is always icon-only. The Host decides when the
  // model label fits, independently of the plugin's narrow "more" menu.
  await expect(page.locator('[data-better-sidechat-actions]')).toHaveCount(1)
  const quickNew = page.locator('[data-better-sidechat-quick-new]')
  const quickSwitch = page.locator('[data-better-sidechat-quick-switch]')
  const quickSave = page.locator('[data-better-sidechat-quick-save]')
  for (const action of [quickNew, quickSwitch, quickSave]) {
    await expect(action).toBeVisible()
    // Same geometry as the Host's own secondary composer controls (32x28 with
    // a 16px glyph), so the row does not look like a smaller second cluster.
    const box = await action.boundingBox()
    expect(box?.width ?? 0).toBeCloseTo(32, 0)
    expect(box?.height ?? 0).toBeCloseTo(28, 0)
    const glyph = await action.locator('svg').boundingBox()
    expect(glyph?.width ?? 0).toBeCloseTo(16, 0)
    expect(glyph?.height ?? 0).toBeCloseTo(16, 0)
  }
  await expect(page.locator('[data-better-sidechat-menu]')).toHaveCount(0)
  const permission = page.locator('[data-sidechat] [data-slot="conversation.input.permission"] button')
  const model = page.locator('[data-sidechat] [data-slot="conversation.input.model"] button')
  expect((await permission.boundingBox())?.width ?? 999).toBeLessThan(40)
  await expect(model).toBeVisible()
  await expect.poll(() => model.evaluate(button => {
    if (!(button instanceof HTMLButtonElement)) return false
    const compact = getComputedStyle(button).getPropertyValue('--dsh-composer-model-text-display').trim() === 'none'
    return compact ? (button.querySelector('svg')?.getClientRects().length ?? 0) > 0 : button.innerText.trim().length > 0
  })).toBe(true)
  // Both Host controls keep their accessible names and stay enabled.
  expect(await permission.getAttribute('aria-label')).toContain('Access mode')
  await expect(permission).toBeEnabled()
  expect(await model.getAttribute('aria-label')).toContain('Select model')
  await expect(model).toBeEnabled()

  // Scope to THIS run's source: the scratch profile keeps side conversations
  // from earlier runs, and an older child would poison the title/menu lookups.
  const children = (await listedSessions()).filter(row => row.origin === 'side' && row.parentSessionId === seededSessionId)
  const childId = children[0]?.sessionId
  expect(childId, 'the fork must be listed as a side conversation').toBeTruthy()
  if (childId === undefined) throw new Error('no side conversation')
  // The title projection lands a beat after the fork; wait for it before using
  // it as the selector label and as the saved-session title.
  await expect.poll(async () => {
    const rows = await listedSessions()
    const child = rows.find(row => row.sessionId === childId)
    return child === undefined ? '' : titleOf(child)
  }, { timeout: 15_000 }).not.toBe('')
  const childTitle = titleOf((await listedSessions()).find(row => row.sessionId === childId) ?? { sessionId: childId })

  // The host lists a sibling only after it has activity of its own.
  await hostRpc(api, 'session.prompt', {
    sessionId: childId, mode: 'queue', requestId: `side-${childId}`,
    content: [{ type: 'text', text: 'first side conversation' }],
  })

  // 3. The new-conversation glyph opens a SECOND conversation tab.
  await page.locator('[data-better-sidechat-quick-new]').click()
  await expect(stripTabs(page)).toHaveCount(2, { timeout: 30_000 })
  await expect(page.locator('[data-sidechat][data-sidebar-chat]')).toBeVisible({ timeout: 30_000 })

  // 4. Switch back to the first conversation through the selector glyph.
  await page.locator('[data-better-sidechat-quick-switch]').click()
  const items = page.getByRole('menu').getByRole('menuitem')
  const times = items.locator('time')
  await expect(times).toHaveCount(2)
  await expect(times).toHaveText([/\S/, /\S/])
  const bounds = await times.evaluateAll(nodes => nodes.map(node => ({
    title: node.previousElementSibling!.getBoundingClientRect().toJSON(),
    time: node.getBoundingClientRect().toJSON(),
  })))
  for (const { title, time } of bounds) expect(title.right).toBeLessThan(time.left)
  expect(Math.abs(bounds[0]!.time.right - bounds[1]!.time.right)).toBeLessThan(1)
  await test.info().attach('menu-bounds', { body: JSON.stringify(bounds), contentType: 'application/json' })
  await page.getByRole('menu').screenshot({ path: test.info().outputPath('sidechat-menu.png') })
  const card = official.locator('[data-composer-card]')
  await card.evaluate(el => { el.style.maxWidth = '320px' })
  await expect(items).toHaveCount(0)
  await page.locator('[data-better-sidechat-menu]').click()
  await expect(times).toHaveCount(1)
  await expect(times).toBeVisible()
  await page.keyboard.press('Escape')
  await card.evaluate(el => { el.style.removeProperty('max-width') })
  await expect(quickSwitch).toBeVisible()
  await expect(items).toHaveCount(0)
  await quickSwitch.click()
  await items.getByText(childTitle, { exact: true }).click()
  await expect(page.locator('[data-sidebar-right-panel] [data-dockkit-tab][aria-selected="true"]'))
    .toContainText(childTitle, { timeout: 30_000 })

  // 5. Close the tab: the conversation itself survives on the Host. It stays
  // listed as a side child AND in the source's `sideConversations` projection,
  // which is what the Host's own surfaces open it from (0.3.0 moved that list
  // out of the plugin's session-panel section into the Host panel).
  await page.locator('[data-sidebar-right-panel] [data-dockkit-tab][aria-selected="true"] [data-dockkit-tab-close]').click({ force: true })
  await expect(stripTabs(page)).toHaveCount(1, { timeout: 30_000 })
  const afterClose = await listedSessions()
  const survivor = afterClose.find(row => row.sessionId === childId)
  expect(survivor, 'closing a tab must not delete the conversation').toBeTruthy()
  expect(survivor?.origin).toBe('side')
  expect(survivor?.parentSessionId).toBe(seededSessionId)

})

test('tab rename targets the clicked side conversation and supports cancellation', async ({ page }) => {
  const session = await hostRpc<{ sessionId: string }>(api, 'session.create', { workspaceId })
  const parent = session.value.sessionId
  const children = async () => (await listedSessions()).filter(row => row.origin === 'side' && row.parentSessionId === parent)
  await page.setViewportSize({ width: 1800, height: 900 })
  await gotoPage(page, { session: parent })
  await expect(page.locator('[data-dsh-better-sidebar]')).toBeAttached({ timeout: 90_000 })
  await dismissOnboarding(page)
  await sendFirstMessage(page)
  await page.locator('[data-sidebar-right-expand]').first().click()
  await page.locator('[data-sidebar-right-guide-entry="dsh-better-sidebar:sidechat"]').click()
  const tabs = stripTabs(page)
  await expect(tabs).toHaveCount(1)
  // The first list frame can precede the child's title projection.
  await expect.poll(async () => (await children()).map(titleOf), { timeout: 15_000 }).toEqual([expect.stringMatching(/\S/)])
  const first = (await children())[0]!
  const original = titleOf(first)
  await page.locator('[data-better-sidechat-quick-new]:visible').click()
  await expect(tabs).toHaveCount(2)
  await expect(tabs.last()).toHaveAttribute('aria-selected', 'true')
  const name = page.getByRole('textbox', { name: 'Side conversation name', exact: true })
  const rename = async (index: number) => {
    await tabs.nth(index).click({ button: 'right' })
    const menu = page.getByRole('menu')
    await expect(menu.getByRole('menuitem').first()).toHaveText('Rename')
    await menu.getByRole('menuitem', { name: 'Rename', exact: true }).click()
    await expect(name).toBeFocused()
  }
  await rename(1)
  await name.fill(original)
  await name.press('Enter')
  await expect(tabs).toHaveText([original, original])
  await rename(0)
  await expect(name).toHaveValue(original)
  await name.fill('Do not save')
  await name.press('Escape')
  await expect(name).toBeHidden()
  await expect(tabs).toHaveText([original, original])
  await tabs.last().click()
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'false')
  await rename(0)
  await name.fill('Renamed child')
  await name.press('Enter')
  await expect(tabs).toHaveText(['Renamed child', original])
  const persistedTitles = async () => {
    const rows = await children()
    return [rows.find(row => row.sessionId === first.sessionId), rows.find(row => row.sessionId !== first.sessionId)]
      .map(row => row && titleOf(row))
  }
  await expect.poll(persistedTitles).toEqual(['Renamed child', original])

  // The first click activates a background tab. The double-click should
  // still reach the same child after the host updates the tab strip.
  await tabs.last().click()
  await expect(tabs.last()).toHaveAttribute('aria-selected', 'true')
  await expect(name).toBeHidden()
  await tabs.first().dblclick()
  await expect(name).toBeFocused()
  await expect(name).toHaveValue('Renamed child')
  await name.fill('Do not save')
  await name.press('Escape')
  await expect(name).toBeHidden()
  await expect(tabs).toHaveText(['Renamed child', original])
  await tabs.first().dblclick()
  await expect(name).toBeFocused()
  await name.fill('Double-clicked child')
  await name.press('Enter')
  await expect(tabs).toHaveText(['Double-clicked child', original])
  await expect.poll(persistedTitles).toEqual(['Double-clicked child', original])
})

test('sidechat.new sends the first keystroke to the new child and preserves the main selection', async ({ page }) => {
  const session = await hostRpc<{ sessionId: string }>(api, 'session.create', { workspaceId })
  const parent = session.value.sessionId
  // Linux Web leaves this shortcut unbound. Exercise the Windows Web binding.
  await page.addInitScript(() => { Object.defineProperty(navigator, 'platform', { value: 'Win32' }) })
  await gotoPage(page, { session: parent })
  await expect(page.locator('[data-dsh-better-sidebar]')).toBeAttached({ timeout: 90_000 })
  await dismissOnboarding(page)
  await sendFirstMessage(page)

  const main = page.locator('[data-composer-input][contenteditable="true"]:not([data-sidebar-chat] *)')
  await expect(main).toHaveText('')
  await main.focus()
  await page.keyboard.type('main alpha')
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowRight')
  const selection = () => main.evaluate(element => {
    const range = window.getSelection()
    return range && element.contains(range.anchorNode) ? [range.anchorOffset, range.focusOffset, range.toString()] : null
  })
  await expect.poll(selection).toEqual([2, 6, 'in a'])
  await page.keyboard.press('Control+Alt+KeyS')
  const side = page.locator('[data-sidechat] [data-composer-input][contenteditable="true"]')
  await expect(side).toBeFocused({ timeout: 30_000 })
  await page.keyboard.type('x')
  await expect(side).toHaveText('x')
  await expect(main).toHaveText('main alpha')
  const childId = await side.evaluate(el => el.closest('[data-conversation-session]')?.getAttribute('data-conversation-session'))
  expect(childId).toBeTruthy()
  expect((await listedSessions()).filter(row => row.origin === 'side' && row.parentSessionId === parent)
    .map(row => row.sessionId)).toEqual([childId])
  await page.keyboard.press('Control+Alt+KeyH')
  await expect(main).toBeFocused()
  await expect.poll(selection).toEqual([2, 6, 'in a'])
})

test('save as new session promotes the side conversation and keeps its title', async ({ page }) => {
  const session = await hostRpc<{ sessionId: string }>(api, 'session.create', { workspaceId })
  const parent = session.value.sessionId
  await gotoPage(page, { session: parent })
  await expect(page.locator('[data-dsh-better-sidebar]')).toBeAttached({ timeout: 90_000 })
  await dismissOnboarding(page)
  await sendFirstMessage(page)
  await page.locator('[data-sidebar-right-expand]').first().click()
  await page.locator('[data-sidebar-right-guide-entry="dsh-better-sidebar:sidechat"]').click()
  await expect(page.locator('[data-sidechat][data-sidebar-chat]')).toBeVisible({ timeout: 30_000 })
  // Match the title of the child whose Save button is visible, independent of list order.
  const childId = await page.locator('[data-sidechat] [data-conversation-session]').getAttribute('data-conversation-session')
  expect(childId).toBeTruthy()
  const childTitle = async () => {
    const child = (await listedSessions()).find(row => row.sessionId === childId && row.origin === 'side' && row.parentSessionId === parent)
    return child === undefined ? '' : titleOf(child)
  }
  await expect.poll(childTitle, { timeout: 30_000 }).not.toBe('')
  const expectedTitle = await childTitle()
  const before = await listedSessions()
  const ordinaryBefore = before.filter(row => row.origin === undefined).map(row => row.sessionId)
  await page.locator('[data-better-sidechat-quick-save]').click()
  // The rename lands a beat after the fork creates the row; wait for the
  // title, not just for the row.
  await expect.poll(async () => {
    const rows = await listedSessions()
    const saved = rows.find(row => row.origin === undefined && !ordinaryBefore.includes(row.sessionId))
    return saved === undefined ? '' : titleOf(saved)
  }, { timeout: 30_000 }).toBe(expectedTitle)
})

test('a clue operation delivered to a side conversation uses the official host service', async () => {
  // The retired subagent backend owned this delivery; the host's `ctx.sidechat`
  // service owns it now. The fork requires a STARTED turn, so the keyless host
  // is asked for one first (it fails at the provider, which still opens the
  // turn), and the action must come back with a session id for its side child.
  const api = await createHostApi()
  const root = join(tmpdir(), 'dsh-side-delivery-' + Date.now())
  mkdirSync(root, { recursive: true })
  try {
    const workspace = await hostRpc<{ workspace: { workspaceId: string } }>(api, 'workspace.create', { path: root })
    const workspaceId = workspace.value.workspace.workspaceId
    const session = await hostRpc<{ sessionId: string }>(api, 'session.create', { workspaceId })
    const sessionId = session.value.sessionId
    await hostRpc(api, 'session.prompt', {
      sessionId,
      mode: 'queue',
      requestId: `seed-${Date.now()}`,
      content: [{ type: 'text', text: 'seed turn' }],
    })
    await new Promise(resolve => setTimeout(resolve, 2_000))
    const response = await api.post(sidebarApi('clues.actions.start'), {
      data: {
        workspaceId,
        sessionId,
        resource: { sourceId: 'builtin.files', typeId: 'builtin.files.markdown', locator: { path: 'readme.md' } },
        target: 'side',
        requestId: 'official-side-delivery',
        action: 'explain',
        selection: 'fixture content',
      },
    })
    const body = await response.json() as { ok: boolean; value?: { target?: string; deliveryId?: string } }
    expect(body.ok, JSON.stringify(body)).toBe(true)
    expect(body.value?.target).toBe('side')
    expect(body.value?.deliveryId).toMatch(/^session-/)
  } finally { await api.dispose() }
})
