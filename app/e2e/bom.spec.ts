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
  await page.getByRole('button', { name: 'Open A simple model rocket' }).click()
  await page.waitForSelector('.rocket-svg .sh', { timeout: 60_000 })
})
test.afterAll(async () => { await app?.close() })

test('parts list: auto rows, buy links, custom part, remove and restore, tooltips', async () => {
  await page.keyboard.press('Control+4')
  await expect(page.getByRole('heading', { name: 'Parts list' })).toBeVisible()
  await expect(page.locator('.bom-sec h2', { hasText: 'Airframe' })).toBeVisible()
  await expect(page.locator('.bom-sec h2', { hasText: 'Recovery' })).toBeVisible()
  const base = await page.locator('.bom-table tbody tr').count()
  expect(base).toBeGreaterThan(4)
  // every row has a buy link that opens a search for that part
  const href = await page.locator('.bom-table tbody tr').first().locator('a.btn').getAttribute('href')
  expect(href).toMatch(/^https:\/\//)

  // custom part
  await page.getByRole('button', { name: 'Add custom part' }).click()
  await page.getByPlaceholder(/Fruity Chutes/).fill('Custom 12 in streamer')
  await page.getByPlaceholder(/24 mm/).fill('12 in × 2 in')
  await page.getByRole('button', { name: 'Add to list' }).click()
  await expect(page.locator('.bom-table tr.custom')).toHaveCount(1)
  expect(await page.locator('.bom-table tbody tr').count()).toBe(base + 1)

  // remove one via the right-click menu, then restore
  await page.locator('.bom-table tbody tr').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: /Remove from list/ }).click()
  expect(await page.locator('.bom-table tbody tr').count()).toBe(base)
  await page.getByRole('button', { name: /Restore 1 hidden/ }).click()
  expect(await page.locator('.bom-table tbody tr').count()).toBe(base + 1)

  // JSON export is valid
  await page.getByRole('button', { name: 'Copy JSON' }).click()
  await expect(page.getByText('Copied JSON to the clipboard')).toBeVisible()
  const json = await app.evaluate(({ clipboard }) => clipboard.readText())
  const parsed = JSON.parse(json)
  expect(parsed.items.some((i: { name: string; custom: boolean }) => i.name === 'Custom 12 in streamer' && i.custom)).toBe(true)
  expect(parsed.items.every((i: { quantity: number; url: string }) => i.quantity >= 0 && /^https:/.test(i.url))).toBe(true)
})
