import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const APP_DIR = resolve(__dirname, '..')
const FIXTURE = resolve(APP_DIR, '..', 'packages', 'cad', 'test', 'fixtures', 'onshape-style.step')
let app: ElectronApplication
let page: Page
const tmp = mkdtempSync(join(tmpdir(), 'oprocket-cad-'))

test.beforeAll(async () => {
  app = await electron.launch({ args: [APP_DIR, '--user-data-dir=' + mkdtempSync(join(tmpdir(), 'oprocket-e2e-profile-'))] })
  page = await app.firstWindow()
  page.on('pageerror', (e) => console.log('[pageerror]', e.message))
  await page.waitForSelector('.engine-chip[data-state=ready]', { timeout: 90_000 })
})
test.afterAll(async () => { await app?.close() })

const stubSave = (p: string): Promise<void> => app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }) }, p)
const stubOpen = (p: string): Promise<void> => app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }) }, p)
const menu = (label: string): Promise<void> =>
  app.evaluate(({ Menu }, l) => {
    const find = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
      for (const i of items) {
        if (i.label.replace(/&/g, '').startsWith(l)) return i
        const r = i.submenu ? find(i.submenu.items) : undefined
        if (r) return r
      }
      return undefined
    }
    find(Menu.getApplicationMenu()!.items)!.click()
  }, label)

test('export a design to STEP from the app, then import that file again', async () => {
  await page.getByRole('button', { name: 'Open A simple model rocket' }).click()
  await page.waitForSelector('.rocket-svg .sh', { timeout: 60_000 })
  const out = join(tmp, 'simple.step')
  await stubSave(out)
  await page.getByRole('button', { name: 'Export to CAD' }).click()
  const dlg = page.getByRole('dialog', { name: 'Export to CAD' })
  await expect(dlg).toBeVisible()
  await expect(dlg.getByText(/part(s)? will be written/)).toBeVisible()
  await dlg.getByRole('button', { name: 'Export…' }).click()
  await expect(dlg).toBeHidden({ timeout: 30_000 })
  expect(existsSync(out)).toBe(true)
  expect(statSync(out).size).toBeGreaterThan(20_000)
  const text = readFileSync(out, 'utf8')
  expect(text.startsWith('ISO-10303-21;')).toBe(true)
  for (const n of ['NC_Nose cone', 'BT_Body tube', 'CR_Centering ring']) expect(text).toContain(n)

  // back to the start screen and import it
  await page.getByRole('button', { name: 'Back to start' }).click()
  await stubOpen(out)
  await page.getByRole('button', { name: 'Import from CAD…' }).click()
  const imp = page.getByRole('dialog', { name: 'Import from CAD' })
  await expect(imp).toBeVisible()
  await expect(imp.locator('.cad-chip', { hasText: 'Recognised' }).first()).toBeVisible()
  await expect(imp.getByText('Not recognised')).toHaveCount(0)
  await imp.getByRole('button', { name: /^Create design from/ }).click()
  await expect(page.getByRole('dialog', { name: 'Design created' })).toBeVisible({ timeout: 60_000 })
  await page.getByRole('button', { name: 'Done' }).click()
  await page.waitForSelector('.rocket-svg .sh', { timeout: 30_000 })
  await expect(page.locator('.trow', { hasText: 'Nose cone' }).first()).toBeVisible()
  await expect(page.locator('.trow', { hasText: 'Body tube' }).first()).toBeVisible()
  await expect(page.locator('.trow', { hasText: 'Trapezoidal fin set' }).first()).toBeVisible()
})

test('a hand-made Onshape-style file shows how each part was recognised, and unnamed parts can be given a type', async () => {
  // the design from the first test is unsaved: answer "Don't save" to the native question
  await app.evaluate(({ dialog }) => { (dialog as unknown as { showMessageBox: () => Promise<unknown> }).showMessageBox = async () => ({ response: 1, checkboxChecked: false }) })
  await page.getByRole('button', { name: 'Back to start' }).click()
  await expect(page.getByRole('button', { name: 'Import from CAD…' })).toBeVisible()
  await stubOpen(FIXTURE)
  await menu('Import from CAD')
  const imp = page.getByRole('dialog', { name: 'Import from CAD' })
  await expect(imp).toBeVisible()
  const row = (name: string): ReturnType<Page['locator']> => imp.locator('tr', { hasText: name })
  await expect(row('Ogive Nose').locator('.cad-chip')).toHaveText('Recognised')
  await expect(row('bodytube-Lower').locator('.cad-chip')).toHaveText('Recognised')
  await expect(row('Part 9').locator('.cad-chip')).toHaveText('Not recognised')
  await expect(row('IGNORE_Rail').locator('.cad-chip')).toHaveText('Ignored')
  await expect(imp.locator('.cad-facts')).toContainText('−Z')
  await expect(imp.locator('.cad-facts')).toContainText('detected')
  // the naming rules are one click away
  await imp.getByText('How to name parts in your CAD model').click()
  await expect(imp.getByRole('cell', { name: 'NC_', exact: true })).toBeVisible()
  // give the unnamed part a type
  await row('Part 9').getByRole('combobox').selectOption('BH')
  await expect(row('Part 9').locator('.cad-chip')).toHaveText('Recognised')
  await imp.getByRole('button', { name: /^Create design from/ }).click()
  await expect(page.getByRole('dialog', { name: 'Design created' })).toBeVisible({ timeout: 60_000 })
  await page.getByRole('button', { name: 'Done' }).click()
  await page.waitForSelector('.rocket-svg .sh', { timeout: 30_000 })
  await expect(page.locator('.trow', { hasText: 'Ogive Nose' }).first()).toBeVisible()
  await expect(page.locator('.trow', { hasText: 'Part 9' }).first()).toBeVisible()
})
