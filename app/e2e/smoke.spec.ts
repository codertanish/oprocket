import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const APP_DIR = resolve(__dirname, '..')
let app: ElectronApplication
let page: Page
const tmp = mkdtempSync(join(tmpdir(), 'oprocket-e2e-'))

test.beforeAll(async () => {
  app = await electron.launch({ args: [APP_DIR, '--user-data-dir=' + mkdtempSync(join(tmpdir(), 'oprocket-e2e-profile-'))] })
  page = await app.firstWindow()
  page.on('pageerror', (e) => console.log('[pageerror]', e.message))
  await page.waitForSelector('.engine-chip[data-state=ready]', { timeout: 90_000 })
})

test.afterAll(async () => {
  await app?.close()
  rmSync(tmp, { recursive: true, force: true })
})

test('open example -> edit -> stability changes -> undo -> motor -> simulate -> save', async () => {
  // start screen shows the bundled examples
  await expect(page.locator('.card')).not.toHaveCount(0)
  await page.getByRole('button', { name: 'Open A simple model rocket' }).click()
  await page.waitForSelector('.rocket-svg .sh', { timeout: 60_000 })
  await page.getByRole('radio', { name: 'mm · g' }).click() // units persist in localStorage between runs

  // stability readout comes from the engine
  const stab = page.locator('.stab-val')
  await expect(stab).toHaveText(/^\d+\.\d\d$/)
  const before = await stab.innerText()
  expect(Math.abs(parseFloat(before) - 2.4)).toBeLessThan(0.05)

  // edit nose-cone length through the inspector -> engine recomputes stability
  await page.locator('.trow', { hasText: 'Nose cone' }).click()
  const len = page.locator('.frow', { has: page.getByText('Length', { exact: true }) }).locator('input').first()
  await len.fill('160')
  await len.press('Enter')
  await expect(stab).not.toHaveText(before, { timeout: 10_000 })
  const edited = await stab.innerText()
  expect(parseFloat(edited)).toBeGreaterThan(parseFloat(before))
  await expect(page.locator('.dirty')).toBeVisible()

  // undo restores it (Ctrl+Z)
  await page.locator('.canvas').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('Control+z')
  await expect(stab).toHaveText(before, { timeout: 10_000 })

  // motors: search the ThrustCurve database and assign one
  await page.getByRole('tab', { name: /Motors/ }).click()
  await page.getByLabel('Search motors').fill('B4')
  const row = page.locator('.mrow').first()
  await expect(row).toContainText('B4', { timeout: 15_000 })
  await row.click()
  await expect(page.locator('.curve')).toBeVisible()
  await page.getByRole('button', { name: /(Add to|Replace motor in)/ }).click()
  await expect(page.locator('.mount .mm-name').first()).toContainText('B4')

  // simulation 1 of the example flies to ~50 m (config [A8-3])
  await page.getByRole('tab', { name: /Simulate/ }).click()
  await page.getByRole('button', { name: /Run simulation/ }).first().click()
  await expect(page.locator('.hero-tile[data-metric=apogee]')).toBeVisible({ timeout: 60_000 })
  const apogee = parseFloat((await page.locator('.hero-tile[data-metric=apogee] .ht-v').innerText()).replace(/[^\d.]/g, ''))
  console.log('apogee (m):', apogee)
  expect(apogee).toBeGreaterThan(48) // reference: OpenRocket's own result for this design is ~50.6 m
  expect(apogee).toBeLessThan(53)

  // save as (native dialog stubbed) writes an .ork
  const out = join(tmp, 'saved.ork')
  await app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, out)
  await page.keyboard.press('Control+Shift+s')
  await expect.poll(() => existsSync(out), { timeout: 15_000 }).toBe(true)
  expect(statSync(out).size).toBeGreaterThan(1000)
  await expect(page.locator('.dirty')).toHaveCount(0)
})
