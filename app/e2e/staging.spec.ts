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

test('staging + ignition controls on a two stage rocket', async () => {
  await page.getByRole('button', { name: 'Open Two stage high power rocket' }).click()
  await page.waitForSelector('.rocket-svg .sh', { timeout: 60_000 })
  await page.getByRole('tab', { name: /Motors/ }).click()
  const sep = page.getByLabel(/^Separation of /).first()
  await expect(sep).toBeVisible()
  const before = await sep.inputValue()
  const opts = await sep.locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))
  const other = opts.find((o) => o !== before && o !== 'NEVER' && !o.startsWith('ALTITUDE'))!
  await sep.selectOption(other)
  await expect(sep).toHaveValue(other)
  await expect(page.locator('.toast.error')).toHaveCount(0)
  const ign = page.getByLabel(/^Ignition of /).first()
  await expect(ign).toBeVisible()
  await ign.selectOption('LAUNCH')
  await expect(ign).toHaveValue('LAUNCH')
})
