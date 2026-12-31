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

const rows = (): Promise<number> => page.locator('.trow').count()

test('multi-select, copy / paste / cut, delete and undo / redo with the keyboard', async () => {
  await page.locator('.trow', { hasText: 'Nose cone' }).click()
  await page.locator('.trow', { hasText: 'Parachute' }).click({ modifiers: ['Control'] })
  await expect(page.locator('.trow.sel')).toHaveCount(2)
  await expect(page.getByText('2 components selected')).toBeVisible()

  // shift-click selects a range
  await page.locator('.trow', { hasText: 'Body tube' }).click()
  await page.locator('.trow', { hasText: 'Shock cord' }).click({ modifiers: ['Shift'] })
  expect(await page.locator('.trow.sel').count()).toBeGreaterThanOrEqual(3)

  // Ctrl+A selects every part
  await page.locator('.tree-list').focus()
  await page.keyboard.press('Control+a')
  const all = (await rows()) - 1
  await expect(page.locator('.trow.sel')).toHaveCount(all)

  // copy two parts, paste: rows grow; undo removes them in one step; redo brings them back
  await page.locator('.trow', { hasText: 'Launch lug' }).click()
  await page.locator('.trow', { hasText: 'Shock cord' }).click({ modifiers: ['Control'] })
  const before = await rows()
  await page.keyboard.press('Control+c')
  await page.keyboard.press('Control+v')
  await expect.poll(rows).toBe(before + 2)
  await page.keyboard.press('Control+z')
  await expect.poll(rows).toBe(before)
  await page.keyboard.press('Control+y')
  await expect.poll(rows).toBe(before + 2)

  // delete the (pasted, selected) parts together and undo once
  await page.keyboard.press('Delete')
  await expect.poll(rows).toBe(before)
  await page.keyboard.press('Control+z')
  await expect.poll(rows).toBe(before + 2)

  // cut + paste elsewhere keeps the count
  await page.keyboard.press('Control+x')
  await expect.poll(rows).toBe(before)
  await page.keyboard.press('Control+v')
  await expect.poll(rows).toBe(before + 2)
})

test('drag a box on the rocket to select parts; select / pan tools', async () => {
  await page.locator('.trow', { hasText: 'Nose cone' }).click()
  const box = (await page.locator('.canvas').boundingBox())!
  await expect(page.getByRole('button', { name: /Select tool/ })).toHaveAttribute('aria-pressed', 'true')
  // drag over the whole rocket
  await page.mouse.move(box.x + 30, box.y + box.height * 0.3)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width - 60, box.y + box.height * 0.75, { steps: 8 })
  await page.mouse.up()
  expect(await page.locator('.trow.sel').count()).toBeGreaterThan(1)
  // the marquee is gone and the view did not pan
  await expect(page.locator('.marquee')).toHaveCount(0)
})

test('sliders edit numbers; dropping a part on the rocket adds it', async () => {
  await page.locator('.trow', { hasText: 'Nose cone' }).click()
  const len = page.locator('.frow', { has: page.getByText('Length', { exact: true }) })
  const input = len.locator('input.num').first()
  const slider = len.locator('input.fslider')
  await expect(slider).toBeVisible()
  const v0 = parseFloat(await input.inputValue())
  await slider.focus()
  for (let i = 0; i < 12; i++) await slider.press('ArrowRight')
  await expect.poll(async () => parseFloat(await input.inputValue())).toBeGreaterThan(v0)

  // palette -> rocket picture
  const n = await rows()
  await page.locator('.pal-item', { hasText: 'Mass' }).dragTo(page.locator('.rocket-svg .sh-body').first())
  await expect.poll(rows).toBe(n + 1)
})

test('sliders are steady: keys only ever move one way, the range holds, a drag follows the pointer', async () => {
  await page.locator('.trow', { hasText: 'Nose cone' }).click()
  const row = page.locator('.frow', { has: page.getByText('Length', { exact: true }) })
  const input = row.locator('input.num').first()
  const slider = row.locator('input.fslider')
  const read = async (): Promise<{ v: number; min: string; max: string }> => ({
    v: parseFloat(await input.inputValue()),
    min: await slider.getAttribute('min') ?? '', max: await slider.getAttribute('max') ?? ''
  })
  const start = await read()
  await slider.focus()
  let prev = start.v
  for (let i = 0; i < 10; i++) {
    await slider.press('ArrowRight')
    const cur = parseFloat(await input.inputValue())
    expect(cur).toBeGreaterThan(prev) // never steps back
    prev = cur
  }
  await expect.poll(async () => (await read()).v).toBeGreaterThan(start.v)
  const afterKeys = await read()
  await page.waitForTimeout(900) // the debounced edit has landed and the engine has answered
  const settled = await read()
  expect(settled.min).toBe(start.min) // range did not re-centre on the new value
  expect(settled.max).toBe(start.max)
  expect(Math.abs(settled.v - afterKeys.v)).toBeLessThan(1e-9)

  // drag the thumb to the middle of the track, then back towards the start: the value follows
  const box = (await slider.boundingBox())!
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + box.width * 0.2, y)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.5, y, { steps: 10 })
  await page.mouse.up()
  await page.waitForTimeout(900)
  const frac = (Number(await slider.inputValue()) - Number(settled.min)) / (Number(settled.max) - Number(settled.min))
  expect(frac).toBeGreaterThan(0.3)
  expect(frac).toBeLessThan(0.7)
  expect((await read()).max).toBe(start.max)
})

test('motors: the rocket strip shows the mounts and takes dropped motors', async () => {
  await page.getByRole('tab', { name: /Motors/ }).click()
  await expect(page.locator('.mini-rocket .mzone').first()).toBeVisible()
  await page.getByRole('switch', { name: /Drag & drop motors/ }).click()
  await page.getByLabel('Search motors').fill('B4')
  const row = page.locator('.mrow', { hasText: 'B4' }).first()
  await expect(row).toBeVisible({ timeout: 15_000 })
  await row.dragTo(page.locator('.mini-rocket .mzone').last())
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: /^(Add to|Replace motor in)/ }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(page.locator('.mount .mm-name').first()).toContainText('B4')
})

test('a booster added from the palette arrives with a nose cone + body tube and is drawn', async () => {
  await page.getByRole('tab', { name: /Design/ }).click()
  await page.locator('.trow').first().click()
  const shapes = await page.locator('.rocket-svg .sh').count()
  const n = await rows()
  await page.locator('.pal-item', { hasText: 'Booster' }).first().click()
  await expect.poll(rows).toBeGreaterThanOrEqual(n + 3)
  await expect.poll(() => page.locator('.rocket-svg .sh').count()).toBeGreaterThan(shapes)
})
