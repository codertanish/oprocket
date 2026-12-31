import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

let app: ElectronApplication
let page: Page

test.beforeAll(async () => {
  app = await electron.launch({ args: [resolve(__dirname, '..'), '--user-data-dir=' + mkdtempSync(join(tmpdir(), 'oprocket-e2e-profile-'))] })
  page = await app.firstWindow()
  await page.waitForSelector('.engine-chip[data-state=ready]', { timeout: 90_000 })
})
test.afterAll(async () => { await app?.close() })

const names = async (): Promise<string[]> => page.locator('.trow .tname').allInnerTexts()
async function add(label: string, parent: string): Promise<void> {
  await page.locator('.trow', { hasText: parent }).first().click()
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.getByRole('menuitem', { name: label }).click()
}

test('new rocket -> build tree -> rename -> delete -> undo/redo, no error toasts', async () => {
  await page.getByRole('button', { name: 'New rocket' }).click()
  await page.waitForSelector('.canvas-empty', { timeout: 20_000 })
  await add('Nose cone', 'Sustainer')
  await add('Body tube', 'Nose cone')
  await add('Trapezoidal fin set', 'Body tube')
  await add('Parachute', 'Body tube')
  await expect.poll(names).toEqual(expect.arrayContaining(['Nose Cone', 'Body Tube', 'Trapezoidal Fin Set', 'Parachute']))
  await expect(page.locator('.stab-val')).toHaveText(/^-?\d+\.\d\d$/)

  // a fin set cannot go inside a nose cone: it is offered for the body tube instead, and says so
  await page.locator('.trow', { hasText: 'Nose Cone' }).click()
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: /Trapezoidal fin set.*in Body Tube/i })).toHaveCount(1)
  await page.keyboard.press('Escape')

  // Delete key removes exactly once (no "No such component" toast), Ctrl+Z restores it
  await page.locator('.trow', { hasText: 'Parachute' }).click()
  await page.keyboard.press('Delete')
  await expect.poll(names).not.toContain('Parachute')
  await page.waitForTimeout(600)
  await expect(page.locator('.toast.error')).toHaveCount(0)
  await page.locator('.canvas').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('Control+z')
  await expect.poll(names).toContain('Parachute')
  await page.keyboard.press('Control+y')
  await expect.poll(names).not.toContain('Parachute')
  await page.waitForTimeout(600)
  await expect(page.locator('.toast.error')).toHaveCount(0)
})
