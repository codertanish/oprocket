import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const APP_DIR = resolve(__dirname, '..')
let app: ElectronApplication
let page: Page

test.beforeAll(async () => {
  app = await electron.launch({ args: [APP_DIR, '--user-data-dir=' + mkdtempSync(join(tmpdir(), 'oprocket-e2e-profile-'))] })
  page = await app.firstWindow()
  page.on('pageerror', (e) => console.log('[pageerror]', e.message))
  await page.waitForSelector('.engine-chip[data-state=ready]', { timeout: 90_000 })
})
test.afterAll(async () => { await app?.close() })

test('configurations: create, rename, duplicate, delete, undo; drag & drop a motor onto a mount', async () => {
  await page.getByRole('button', { name: 'Open A simple model rocket' }).click()
  await page.waitForSelector('.rocket-svg .sh', { timeout: 60_000 })
  await page.getByRole('tab', { name: /Motors/ }).click()
  await expect(page.locator('.cfg').first()).toBeVisible()
  const n0 = await page.locator('.cfg').count()

  // create + rename
  await page.getByRole('button', { name: /New/ }).first().click()
  await expect(page.locator('.cfg')).toHaveCount(n0 + 1)
  const sel = page.locator('.cfg.sel')
  await sel.dblclick()
  const input = sel.locator('input.rename')
  await input.fill('My test setup')
  await input.press('Enter')
  await expect(page.locator('.cfg.sel b')).toHaveText('My test setup')

  // duplicate
  await page.locator('.cfg.sel .cfg-more').click()
  await page.getByRole('menuitem', { name: /Duplicate/ }).click()
  await expect(page.locator('.cfg')).toHaveCount(n0 + 2)

  // delete the duplicate, then undo with Ctrl+Z, then delete again via the keyboard
  await page.locator('.cfg.sel .cfg-more').click()
  await page.getByRole('menuitem', { name: /Delete/ }).click()
  await expect(page.locator('.cfg')).toHaveCount(n0 + 1)
  await page.keyboard.press('Control+z')
  await expect(page.locator('.cfg')).toHaveCount(n0 + 2)
  await page.locator('.cfg.sel .cfg-main').focus()
  await page.keyboard.press('Delete')
  await expect(page.locator('.cfg')).toHaveCount(n0 + 1)

  // drag & drop mode: toggle at the top, drag a motor onto the mount, choose its details
  await expect(page.locator('.mrow').first()).toBeVisible({ timeout: 15_000 })
  await page.getByRole('switch', { name: /Drag & drop motors/ }).click()
  await expect(page.locator('.drag-hint')).toBeVisible()
  await page.getByLabel('Search motors').fill('C6')
  const row = page.locator('.mrow', { hasText: 'C6' }).first()
  await expect(row).toBeVisible({ timeout: 15_000 })
  await row.dragTo(page.locator('.mount').first())
  const dlg = page.getByRole('dialog')
  await expect(dlg).toBeVisible()
  await expect(dlg.locator('.curve')).toBeVisible()
  await dlg.getByRole('button', { name: /^(Add to|Replace motor in)/ }).click()
  await expect(dlg).toBeHidden()
  await expect(page.locator('.mount .mm-name').first()).toContainText('C6')

  // removing the motor again
  await page.locator('.mount .icon-btn.danger').first().click()
  await expect(page.locator('.mount .mm-name')).toHaveCount(0)
})
