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

test('catalogue part, freeform fin outline', async () => {
  await page.getByRole('button', { name: 'Open A simple model rocket' }).click()
  await page.waitForSelector('.rocket-svg .sh', { timeout: 60_000 })

  await page.locator('.trow', { hasText: 'Body tube' }).first().click()
  await page.getByRole('button', { name: 'Choose…' }).click()
  const dlg = page.getByRole('dialog')
  await expect(dlg.locator('.cat-item').first()).toBeVisible({ timeout: 15_000 })
  await dlg.getByLabel('Search catalogue').fill('BT-')
  await expect.poll(() => dlg.locator('.cat-item').count()).toBeGreaterThan(0)
  await dlg.locator('.cat-item').first().click()
  await expect(dlg).toBeHidden()
  await expect(page.getByRole('button', { name: 'Unlink' })).toBeVisible()
  await page.keyboard.press('Control+z')
  await expect(page.getByRole('button', { name: 'Unlink' })).toHaveCount(0)

  // fins: convert to freeform, edit a point, apply
  await page.locator('.trow', { hasText: 'Trapezoidal' }).first().click()
  page.once('dialog', (d) => void d.accept())
  await page.getByRole('button', { name: /Convert to freeform/ }).click()
  const ed = page.getByRole('dialog')
  await expect(ed.getByText('Edit fin outline')).toBeVisible()
  const rows = await ed.locator('.fin-table tbody tr').count()
  expect(rows).toBeGreaterThanOrEqual(4)
  await ed.getByLabel('Add a point after 2').click()
  expect(await ed.locator('.fin-table tbody tr').count()).toBe(rows + 1)
  await ed.getByRole('button', { name: 'Apply outline' }).click()
  await expect(ed).toBeHidden()
  await expect(page.locator('.toast.error')).toHaveCount(0)
  await page.getByRole('button', { name: 'Edit outline…' }).click()
  expect(await page.getByRole('dialog').locator('.fin-table tbody tr').count()).toBe(rows + 1)
  await page.keyboard.press('Escape')
})

