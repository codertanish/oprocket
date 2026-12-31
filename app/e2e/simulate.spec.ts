import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const APP_DIR = resolve(__dirname, '..')
const SHOTS = resolve(APP_DIR, 'screenshots')
mkdirSync(SHOTS, { recursive: true })
let app: ElectronApplication
let page: Page

async function launch(): Promise<void> {
  app = await electron.launch({ args: [APP_DIR, '--user-data-dir=' + mkdtempSync(join(tmpdir(), 'oprocket-e2e-profile-'))] })
  page = await app.firstWindow()
  page.on('pageerror', (e) => console.log('[pageerror]', e.message))
  await page.setViewportSize({ width: 1400, height: 1000 }).catch(() => undefined)
  await page.waitForSelector('.engine-chip[data-state=ready]', { timeout: 90_000 })
}
async function openAndRun(example: string): Promise<void> {
  await page.getByRole('button', { name: `Open ${example}` }).click()
  await page.waitForSelector('.rocket-svg .sh', { timeout: 60_000 })
  await page.getByRole('tab', { name: /Simulate/ }).click()
  await page.getByRole('button', { name: /Run simulation/ }).first().click()
  await expect(page.locator('.hero-tile').first()).toBeVisible({ timeout: 90_000 })
  await expect(page.locator('.plot-svg path.series').first()).toBeVisible()
  await expect(page.getByRole('button', { name: /Run simulation/ }).first()).toBeEnabled({ timeout: 90_000 })
}
const clip = (): Promise<string> => app.evaluate(async ({ clipboard }) => await clipboard.readText())
async function menu(item: string): Promise<void> {
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  await page.locator(`[data-export="${item}"]`).click()
}
async function shot(name: string): Promise<void> {
  await page.locator('.sim-main').evaluate((el) => { el.scrollTop = 0 })
  await page.screenshot({ path: join(SHOTS, `simulate-${name}.png`) })
  // full results column
  await page.locator('.sim-main').evaluate((el) => { el.scrollTop = el.scrollHeight })
  await page.waitForTimeout(150)
  await page.screenshot({ path: join(SHOTS, `simulate-${name}-lower.png`) })
  await page.locator('.sim-main').evaluate((el) => { el.scrollTop = 0 })
}

test.afterEach(async () => { await app?.close() })

test('single stage: clear labels, tooltips, glossary, export to clipboard', async () => {
  await launch()
  await openAndRun('A simple model rocket')

  // explicit wording, no vague "off the rod"
  const hero = page.locator('.hero-row')
  await expect(hero).toContainText('Launch rod exit velocity')
  await expect(hero).toContainText('Landing (impact) velocity')
  await expect(hero).toContainText('Maximum velocity')
  await expect(hero).toContainText('Apogee')
  await expect(page.locator('.sim-wrap')).not.toContainText('Off the rod')
  await page.getByRole('tab', { name: 'Details' }).click()
  await expect(page.locator('.detail')).toHaveCount(3)
  await expect(page.locator('.detail').nth(2)).toContainText('Optimum ejection delay')
  await expect(page.locator('.detail').nth(0)).toContainText('Stability margin, off the rod')
  // single stage: tidy – no stage table, plain key
  await expect(page.locator('.stage-table')).toHaveCount(0)
  await page.getByRole('tab', { name: 'Flight' }).click()
  await expect(page.locator('.plot-key.single .pk-item')).toHaveCount(2)

  // impact velocity colour cue (this example lands at ~4.6 m/s => green)
  await expect(page.locator('.hero-tile[data-metric=landing]')).toHaveClass(/tone-good/)

  // tooltip on hover of a metric
  await page.locator('.hero-tile[data-metric=rodExit]').hover()
  const tip = page.getByRole('tooltip')
  await expect(tip).toBeVisible({ timeout: 4000 })
  await expect(tip).toContainText('launch lug')
  await expect(tip).toContainText('15 m/s')
  await page.mouse.move(5, 5)
  await page.locator('.hero-tile[data-metric=landing]').hover()
  await expect(tip).toContainText('7.5 m/s', { timeout: 4000 })
  // tooltip on a timeline event (Details tab)
  await page.mouse.move(5, 5)
  await page.getByRole('tab', { name: 'Details' }).click()
  await page.locator('.steps li[data-event=LAUNCHROD]').scrollIntoViewIfNeeded()
  await page.waitForTimeout(300)
  await page.locator('.steps li[data-event=LAUNCHROD]').hover()
  await expect(tip).toContainText('unguided', { timeout: 4000 })
  // tooltip on a variable chip (add one from the list)
  await page.mouse.move(5, 5)
  await page.getByRole('tab', { name: 'Flight' }).click()
  await page.getByLabel('Add a variable to the plot').selectOption({ label: 'Stability (cal)' })
  await page.locator('.vchip', { hasText: 'Stability' }).first().scrollIntoViewIfNeeded()
  await page.waitForTimeout(300)
  await page.locator('.vchip', { hasText: 'Stability' }).first().hover()
  await expect(tip).toContainText('Barrowman', { timeout: 4000 })
  await page.locator('.vchip', { hasText: 'Stability' }).first().click() // remove it again
  await page.mouse.move(5, 5)

  // hover crosshair read-out lists the visible variables
  const svg = page.locator('.plot-svg').first()
  await svg.scrollIntoViewIfNeeded()
  const box = (await svg.boundingBox())!
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5)
  await expect(page.locator('.plot-tip')).toContainText('Altitude')
  await expect(page.locator('.plot-tip')).toContainText('Vertical velocity')
  await shot('single-light')
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5)
  await page.screenshot({ path: join(SHOTS, 'simulate-single-hover.png') })

  // event marker toggle
  await expect(page.locator('.plot-svg .ev-l').first()).toBeVisible()
  await page.getByRole('button', { name: 'Events' }).click()
  await expect(page.locator('.plot-svg .ev-l')).toHaveCount(0)
  await page.getByRole('button', { name: 'Events' }).click()
  await expect(page.locator('.plot-svg .ev-l').first()).toBeVisible()

  // export menu: clipboard actions
  await menu('copy-text')
  await expect(page.locator('.toast').last()).toContainText('Summary copied')
  const txt = await clip()
  expect(txt).toContain('A simple model rocket')
  expect(txt).toContain('Launch rod exit velocity')
  expect(txt).toContain('Landing (impact) velocity')
  expect(txt).toContain('Motors')
  expect(txt).toMatch(/Launch rod: 1\.2 m|Launch rod: \d/)

  await menu('copy-results')
  await expect(page.locator('.toast').last()).toContainText('Results table copied')
  const res = await clip()
  expect(res.split('\n')[0].split('\t')[0]).toBe('Measure')
  expect(res).toContain('Apogee')

  await menu('copy-data')
  await expect(page.locator('.toast').last()).toContainText('Copied')
  const data = await clip()
  const lines = data.split('\n')
  expect(lines[0]).toBe('Time (s)\tAltitude (m)\tVertical velocity (m/s)')
  expect(lines.length).toBeGreaterThan(50)
  expect(lines[5].split('\t')).toHaveLength(3)

  await menu('copy-png')
  await expect(page.locator('.toast').last()).toContainText('Chart image copied')
  const hasImage = await app.evaluate(async ({ clipboard }) => (await clipboard.read()).some((i) => i.types.includes('image/png')))
  expect(hasImage).toBe(true)

  // file exports (native save dialog stubbed)
  const out = mkdtempSync(join(tmpdir(), 'oprocket-e2e-out-'))
  const stub = (file: string): Promise<void> => app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, file)
  const json = join(out, 'summary.json')
  await stub(json)
  await menu('save-json')
  await expect(page.locator('.toast').last()).toContainText('Summary saved as JSON')
  const parsed = JSON.parse(readFileSync(json, 'utf8'))
  expect(parsed.stages[0].landingVelocity).toBeGreaterThan(3)
  expect(parsed.launchRodExitVelocity).toBeGreaterThan(14)
  expect(parsed.motors.length).toBeGreaterThan(0)
  const csvPlot = join(out, 'plot.csv')
  await stub(csvPlot)
  await menu('csv-plot')
  await expect(page.locator('.toast').last()).toContainText('Chart data saved')
  expect(readFileSync(csvPlot, 'utf8').split('\n')[0]).toBe('Time (s),Altitude (m),Vertical velocity (m/s)')
  const csvAll = join(out, 'all.csv')
  await stub(csvAll)
  await menu('csv-all')
  await expect.poll(() => existsSync(csvAll), { timeout: 15_000 }).toBe(true)
  const png = join(SHOTS, 'simulate-exported-chart.png')
  await stub(png)
  await menu('save-png')
  await expect(page.locator('.toast').last()).toContainText('Chart saved as PNG')
  expect(statSync(png).size).toBeGreaterThan(5000)
  expect(readFileSync(png).subarray(1, 4).toString()).toBe('PNG')

  // dark theme
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.waitForTimeout(300)
  await shot('single-dark')
})

for (const example of ['Two stage high power rocket', 'Parallel booster staging', 'Three stage low power rocket']) {
  test(`multi stage (${example}): all stages on the plot with colour + line style, key, per-stage results`, async () => {
    await launch()
    await openAndRun(example)
    const stages = example.startsWith('Three') ? 3 : 2

    // key lists every branch and the variables
    const key = page.locator('.plot-key')
    await expect(key.locator('tbody tr')).toHaveCount(stages)
    await expect(key.locator('tbody tr').first()).toContainText('Sustainer')
    await expect(key.locator('thead')).toContainText('Altitude')
    await expect(key.locator('thead')).toContainText('Vertical velocity')

    // plot: one path per stage x variable, distinguished by colour and dash pattern
    const paths = page.locator('.plot-svg path.series')
    await expect(paths).toHaveCount(stages * 2)
    const attrs = await paths.evaluateAll((els) => els.map((e) => ({ b: e.getAttribute('data-branch'), v: e.getAttribute('data-var'), dash: e.getAttribute('stroke-dasharray'), stroke: e.getAttribute('stroke') })))
    const dashes = new Set(attrs.map((a) => a.dash ?? 'solid'))
    expect(dashes.size).toBe(stages)
    const byBranch = new Map<string, Set<string>>()
    for (const a of attrs) { if (!byBranch.has(a.b!)) byBranch.set(a.b!, new Set()); byBranch.get(a.b!)!.add(a.stroke!) }
    expect(byBranch.size).toBe(stages)
    expect(new Set(attrs.map((a) => a.stroke)).size).toBe(stages * 2)
    // the main stage is solid; the key shows the same dash patterns as the plot
    expect(attrs.find((a) => a.b === '0')!.dash).toBeNull()
    const sampleDashes = await key.locator('tbody tr th .line-sample line').evaluateAll((els) => els.map((e) => e.getAttribute('stroke-dasharray') ?? 'solid'))
    expect(new Set(sampleDashes).size).toBe(stages)

    // per-stage summary cards + table
    await expect(page.locator('.flight-note')).toContainText('Other stages')
    await page.getByRole('tab', { name: 'Details' }).click()
    await expect(page.locator('.stage-table thead th')).toHaveCount(stages + 1)
    await expect(page.locator('.stage-table')).toContainText('Landing (impact) velocity')

    await page.getByRole('tab', { name: 'Flight' }).click()
    // hover read-out shows a column per stage
    const svg = page.locator('.plot-svg').first()
    await svg.scrollIntoViewIfNeeded()
    const box = (await svg.boundingBox())!
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5)
    await expect(page.locator('.plot-tip thead th')).toHaveCount(stages + 1)
    await page.mouse.move(5, 5)
    await shot(`${example.replace(/\W+/g, '-').toLowerCase()}-light`)

    // hide a stage from the key
    await key.locator('tbody tr').nth(1).getByRole('checkbox').uncheck()
    await expect(paths).toHaveCount((stages - 1) * 2)
    await key.locator('tbody tr').nth(1).getByRole('checkbox').check()
    await expect(paths).toHaveCount(stages * 2)

    // staged export text names every stage
    await menu('copy-text')
    await expect(page.locator('.toast').last()).toContainText('Summary copied')
    const txt = await clip()
    expect(txt).toContain('Sustainer')
    expect(txt.match(/Landing \(impact\) velocity/g)!.length).toBeGreaterThanOrEqual(stages)
    await menu('copy-data')
    const data = await clip()
    expect(data.split('\n')[0].split('\t')[0]).toBe('Stage')

    await page.emulateMedia({ colorScheme: 'dark' })
    await page.waitForTimeout(300)
    await shot(`${example.replace(/\W+/g, '-').toLowerCase()}-dark`)
    // launch conditions panel open (options form), for a visual check
    await page.getByRole('tab', { name: /Launch conditions/ }).click()
    await page.waitForTimeout(200)
    await page.screenshot({ path: join(SHOTS, `simulate-${example.replace(/\W+/g, '-').toLowerCase()}-options-dark.png`) })
  })
}
