import { test, expect, _electron as electron, type ElectronApplication, type Page, type Locator } from '@playwright/test'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const APP_DIR = resolve(__dirname, '..')
const SHOTS = join(APP_DIR, 'screenshots')

// The Visualizer tab of the Simulate area: 3D replay of the simulated flight. Needs WebGL (set E2E_SOFTWARE_GL=1 on machines without a GPU).
let app: ElectronApplication
let page: Page
const errors: string[] = []

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  mkdirSync(SHOTS, { recursive: true })
  const gl = process.env.E2E_SOFTWARE_GL ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] : []
  app = await electron.launch({ args: [APP_DIR, '--user-data-dir=' + mkdtempSync(join(tmpdir(), 'oprocket-e2e-profile-')), ...gl] })
  page = await app.firstWindow()
  page.on('pageerror', (e) => { errors.push(e.message); console.log('[pageerror]', e.message) })
  await page.setViewportSize({ width: 1400, height: 1000 }).catch(() => undefined)
  await page.waitForSelector('.engine-chip[data-state=ready]', { timeout: 90_000 })
})
// exit hard: a normal close would wait for a "discard changes?" dialog
test.afterAll(async () => { await app?.evaluate(({ app: a }) => a.exit(0)).catch(() => undefined) })

async function open(example: string): Promise<void> {
  // adding a simulation leaves the design with an unsaved change: answer the "Save changes?" box with "Don't save"
  await app.evaluate(({ dialog }) => { (dialog as unknown as { showMessageBox: () => Promise<unknown> }).showMessageBox = async () => ({ response: 1, checkboxChecked: false }) })
  if (await page.locator('.home-btn').count()) await page.locator('.home-btn').click()
  await page.getByRole('button', { name: 'Open ' + example }).click()
  await page.waitForSelector('.rocket-svg .sh, .trow', { timeout: 60_000 })
  await page.getByRole('tab', { name: /Simulate/ }).click()
}
async function run(): Promise<void> {
  await page.getByRole('button', { name: /Run simulation/ }).first().click()
  await expect(page.locator('.hero-tile').first()).toBeVisible({ timeout: 90_000 })
  await expect(page.getByRole('button', { name: /Run simulation/ }).first()).toBeEnabled({ timeout: 90_000 })
}
async function toVisualizer(): Promise<void> {
  await page.getByRole('tab', { name: 'Visualizer' }).click()
  await page.waitForSelector('canvas.fv-canvas', { timeout: 30_000 })
  await page.waitForTimeout(900) // first fit + render
}
const num = async (l: Locator): Promise<number> => parseFloat((await l.innerText()).replace(/[^\d.\-]/g, ''))
const readout = (key: string): Locator => page.locator(`.viz-readout [data-readout="${key}"] .v`)
const timeNow = async (): Promise<number> => parseFloat((await page.locator('.viz-time').getAttribute('data-time')) ?? 'NaN')
const duration = async (): Promise<number> => parseFloat((await page.locator('.viz-slider').getAttribute('max')) ?? 'NaN')

/** Pixel statistics of the canvas as the user sees it (WebGL read-back is unreliable, so use a screenshot). */
async function pixels(): Promise<{ colourful: number; dark: number; hash: string }> {
  const png = (await page.locator('canvas.fv-canvas').screenshot()).toString('base64')
  return page.evaluate(async (b64) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode()
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height
    const x = c.getContext('2d')!; x.drawImage(img, 0, 0)
    const d = x.getImageData(0, 0, c.width, c.height).data
    let colourful = 0, dark = 0, h = 0
    for (let i = 0; i < d.length; i += 4) {
      if (Math.abs(d[i] - d[i + 2]) > 70 && d[i + 3] > 0) colourful++ // the accent colour of the path / pad / marker
      if (d[i] + d[i + 1] + d[i + 2] < 330 && d[i + 3] > 0) dark++
      h = (h * 31 + d[i] + 7 * d[i + 1] + 13 * d[i + 2] + d[i + 3]) | 0
    }
    return { colourful, dark, hash: String(h) }
  }, png)
}

test('single stage: renders, plays, scrubs to the landing, jumps to events, keyboard', async () => {
  await open('A simple model rocket')
  // a simulation that has not been run yet: a clear empty state (the example's own stored flight is not what we want here)
  await page.getByLabel('Simulations').getByRole('button', { name: /New/ }).click()
  await page.getByRole('tab', { name: 'Visualizer' }).click()
  await expect(page.locator('.viz-empty')).toContainText('Run the simulation to watch the flight')
  await expect(page.locator('canvas.fv-canvas')).toHaveCount(0)
  await page.getByRole('tab', { name: 'Flight' }).click()
  await run()
  await toVisualizer()

  if (await page.locator('.v3d-msg').count()) test.skip(true, 'WebGL is not available on this machine')
  const canvas = page.locator('canvas.fv-canvas')
  const box = (await canvas.boundingBox())!
  expect(box.width).toBeGreaterThan(400)
  expect(box.height).toBeGreaterThan(300)

  // the 3D scene is not blank: trajectory, pad and rocket marker (accent colour) plus the grid / ruler lines
  const first = await pixels()
  expect(first.colourful).toBeGreaterThan(40)
  expect(first.dark).toBeGreaterThan(200)
  await page.screenshot({ path: join(SHOTS, 'visualizer-orbit.png') })

  // at lift-off: time 0, on the pad
  await expect(page.locator('.viz-time')).toContainText('0 /')
  expect(await num(readout('altitude'))).toBe(0)
  await expect(page.locator('.viz-phase')).toContainText('Motor ignition')
  // OpenRocket's own variable names in the readout
  for (const label of ['Altitude', 'Total velocity', 'Angle of attack', 'Vertical orientation (zenith)', 'Roll rate', 'Thrust', 'Mach number', 'Stability margin']) {
    await expect(page.locator('.viz-readout')).toContainText(label)
  }
  const D = await duration()
  expect(D).toBeGreaterThan(5)

  // play: time advances and the picture changes; pause stops it
  await page.getByRole('button', { name: 'Play' }).click()
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
  await page.waitForTimeout(1200)
  const t1 = await timeNow()
  expect(t1).toBeGreaterThan(0.3)
  await page.getByRole('button', { name: 'Pause' }).click()
  const tp = await timeNow()
  await page.waitForTimeout(400)
  expect(await timeNow()).toBeCloseTo(tp, 2)
  const mid = await pixels()
  expect(mid.hash).not.toBe(first.hash)

  // speed control: 8x runs much faster than real time
  const speed = page.getByLabel('Playback speed')
  await expect(speed.locator('option')).toHaveCount(8)
  await speed.selectOption({ label: '8×' })
  await page.getByRole('button', { name: 'Restart' }).click()
  expect(await timeNow()).toBe(0)
  await page.getByRole('button', { name: 'Play' }).click()
  await page.waitForTimeout(700)
  expect(await timeNow()).toBeGreaterThan(2.5)
  await page.getByRole('button', { name: 'Pause' }).click()
  await speed.selectOption({ label: 'Real time (1×)' })

  // scrub the slider to the end: landing, altitude zero, time = flight time
  const slider = page.locator('.viz-slider')
  await slider.fill(String(D))
  await expect.poll(timeNow).toBeCloseTo(D, 2)
  expect(await num(readout('altitude'))).toBe(0)
  await expect(page.locator('.viz-phase')).toContainText('Ground hit')
  await expect(page.locator('.viz-readout')).toContainText('Vertical orientation (zenith)')
  await page.screenshot({ path: join(SHOTS, 'visualizer-landed.png') })
  // after the parachute deployed OpenRocket stops computing the attitude: OPRocket derives it and says so (note, flagged rows, shaded slider part)
  await expect(page.locator('[data-derived-note]')).toBeVisible()
  await expect(page.locator('[data-derived-note]')).toContainText('OpenRocket no longer outputs')
  await expect(page.locator('[data-derived-attach]')).toContainText('attached') // which attachment the model detected in the design
  for (const k of ['vertical_orientation_zenith', 'tilt', 'lateral_orientation_azimuth', 'angle_of_attack', 'roll_rate', 'pitch_rate', 'yaw_rate']) {
    await expect(page.locator(`.viz-readout [data-readout="${k}"]`)).toHaveAttribute('data-derived', 'true')
    await expect(page.locator(`.viz-readout [data-readout="${k}"] .vr-d`)).toHaveText('derived')
    expect(await page.locator(`.viz-readout [data-readout="${k}"]`).getAttribute('data-tip')).toContain('not output by OpenRocket')
  }
  await expect(page.locator('.viz-readout [data-readout="altitude"]')).not.toHaveAttribute('data-derived', 'true')
  expect(await page.locator('.viz-readout [data-readout="angle_of_attack"]').getAttribute('data-tip')).toContain('Derived by OPRocket') // the physics model fills the gap OpenRocket leaves
  expect(await page.locator('.viz-readout [data-readout="angle_of_attack"]').getAttribute('data-tip')).toMatch(/attached (forward|aft|near)/) // and the tip says which attachment it assumed
  const aoaText = (await page.locator('.viz-readout [data-readout="angle_of_attack"] .v').innerText()).replace('derived', '')
  expect(Number.isFinite(parseFloat(aoaText))).toBe(true)
  const band = page.locator('[data-derived-band]')
  await expect(band).toHaveCount(1)
  // the deployment event's own time (a grouped dot lists the time of every member that is not at the dot's time)
  const dot = page.locator('.viz-mark[data-events~="RECOVERY_DEVICE_DEPLOYMENT"]').first()
  const tip = (await dot.getAttribute('data-tip')) ?? ''
  const deployT = parseFloat(/Recovery device deployment[^\n]*? · ([\d.]+) s/.exec(tip)?.[1] ?? (await dot.getAttribute('data-time'))!)
  const from = parseFloat((await band.getAttribute('data-from'))!)
  expect(from).toBeGreaterThanOrEqual(deployT - 1e-6) // from the deployment on ...
  expect(from).toBeLessThan(deployT + 0.8) // ... and not later than the first sample after it
  const bb = (await band.boundingBox())!, tb = (await page.locator('.viz-slider').boundingBox())!
  expect(bb.x).toBeGreaterThan(tb.x + tb.width * 0.05); expect(bb.x + bb.width).toBeLessThanOrEqual(tb.x + tb.width + 1) // a stretch of the slider, ending at the landing
  expect(bb.x + bb.width).toBeGreaterThan(tb.x + tb.width - 12)
  await expect(page.locator('.viz-phase')).toContainText('derived by OPRocket')
  // dragging the slider thumb with the mouse also works and keeps the readout in step
  const sb = (await slider.boundingBox())!
  await page.mouse.move(sb.x + sb.width - 6, sb.y + sb.height / 2)
  await page.mouse.down(); await page.mouse.move(sb.x + sb.width * 0.5, sb.y + sb.height / 2, { steps: 8 }); await page.mouse.up()
  const tm = await timeNow()
  expect(tm).toBeGreaterThan(D * 0.35); expect(tm).toBeLessThan(D * 0.65)
  expect(await num(page.locator('.viz-time b'))).toBeCloseTo(tm, 1)

  // event markers on the slider: apogee, burnout, liftoff, recovery, landing
  const types = (await page.locator('.viz-mark').evaluateAll((els) => els.map((e) => e.getAttribute('data-events')))).flatMap((x) => (x ?? '').split(' '))
  for (const t of ['LIFTOFF', 'BURNOUT', 'APOGEE', 'RECOVERY_DEVICE_DEPLOYMENT', 'GROUND_HIT']) expect(types).toContain(t)
  const apogee = page.locator('.viz-mark[data-event="APOGEE"]')
  const ta = parseFloat((await apogee.getAttribute('data-time'))!)
  await apogee.click()
  expect(await timeNow()).toBeCloseTo(ta, 2)
  await expect(page.locator('.viz-phase')).toContainText('Apogee')
  const altA = await num(readout('altitude'))
  expect(altA).toBeGreaterThan(20)
  await page.locator('.viz-mark[data-event="BURNOUT"]').click()
  await expect(page.locator('.viz-phase')).toContainText('Motor burnout')
  // the plain-language hover text exists
  expect(await page.locator('.viz-mark[data-event="BURNOUT"]').getAttribute('data-tip')).toContain('propellant')
  // previous / next event buttons
  await page.getByRole('button', { name: 'Next event' }).click()
  expect(await timeNow()).toBeGreaterThan(ta - 0.001 - 30)
  await page.getByRole('button', { name: 'Previous event' }).click()

  // keyboard
  await page.locator('.viz-stage').click({ position: { x: 5, y: 5 } }).catch(() => undefined)
  await page.keyboard.press('Home')
  expect(await timeNow()).toBe(0)
  await expect(page.locator('[data-derived-note]')).toHaveCount(0) // OpenRocket's own attitude on the way up: no warning, no flagged rows
  await expect(page.locator('.viz-readout [data-derived="true"]')).toHaveCount(0)
  await page.keyboard.press('ArrowRight')
  expect(await timeNow()).toBeCloseTo(0.1, 3)
  await page.keyboard.press('Shift+ArrowRight')
  expect(await timeNow()).toBeCloseTo(1.1, 3)
  await page.keyboard.press('ArrowLeft')
  expect(await timeNow()).toBeCloseTo(1.0, 3)
  await page.keyboard.press('Space')
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
  await page.waitForTimeout(300)
  await page.keyboard.press('Space')
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible()
  await page.keyboard.press('End')
  expect(await timeNow()).toBeCloseTo(D, 2)
  // Space still toggles play after a button has focus (it must not re-click that button)
  await page.getByRole('radio', { name: 'Top view' }).click()
  await page.keyboard.press('Space')
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
  await page.keyboard.press('Space')
  await expect(page.getByRole('radio', { name: 'Top view' })).toHaveAttribute('aria-checked', 'true')
  expect(errors).toEqual([])
})

test('camera modes draw something sensible; toggles; units follow the unit system', async () => {
  const modes = ['Follow rocket', 'Orbit', 'Side view', 'Top view']
  await page.locator('.viz-mark[data-event="APOGEE"]').click()
  for (const m of modes) {
    await page.getByRole('radio', { name: m }).click()
    await page.waitForTimeout(700)
    await expect(page.getByRole('radio', { name: m })).toHaveAttribute('aria-checked', 'true')
    const p = await pixels()
    expect(p.colourful, m).toBeGreaterThan(15)
    await page.screenshot({ path: join(SHOTS, `visualizer-${m.toLowerCase().replace(/\W+/g, '-')}.png`) })
  }
  await page.getByRole('radio', { name: 'Follow rocket' }).click()
  // chase camera keeps the rocket in view while the flight advances
  await page.keyboard.press('Home')
  await page.getByRole('button', { name: 'Play' }).click()
  await page.waitForTimeout(900)
  await page.getByRole('button', { name: 'Pause' }).click()
  expect((await pixels()).colourful).toBeGreaterThan(5)
  // toggles
  for (const t of ['Trajectory', 'Velocity', 'Wind', 'Exhaust']) {
    const b = page.getByRole('button', { name: t, exact: true })
    const before = await b.getAttribute('aria-pressed')
    await b.click()
    await expect(b).toHaveAttribute('aria-pressed', before === 'true' ? 'false' : 'true')
    await b.click()
  }
  // units: the readout follows the app's unit system
  await page.locator('.viz-mark[data-event="APOGEE"]').click()
  await expect(readout('altitude').locator('i')).toHaveText('m')
  await page.keyboard.press('Control+u')
  await expect(readout('altitude').locator('i')).toHaveText('ft')
  await expect(readout('total_velocity').locator('i')).toHaveText('ft/s')
  await page.keyboard.press('Control+u')
  await expect(readout('altitude').locator('i')).toHaveText('m')
  expect(errors).toEqual([])
})

test('another simulation: empty until run, updates after a re-run, and a two stage rocket separates without errors', async () => {
  // a second, unrun simulation shows the empty state, running it shows its flight
  await page.getByLabel('Simulations').getByRole('button', { name: /New/ }).click()
  await expect(page.locator('.viz-empty')).toContainText('Run the simulation to watch the flight')
  await page.locator('.viz-empty').getByRole('button', { name: /Run simulation/ }).click()
  await page.waitForSelector('canvas.fv-canvas', { timeout: 90_000 })
  await page.waitForTimeout(500)
  expect(await duration()).toBeGreaterThan(5)
  // re-running on the Visualizer tab reloads the flight (still one canvas, no error)
  await page.getByRole('button', { name: /Run simulation/ }).first().click()
  await page.waitForSelector('canvas.fv-canvas', { timeout: 90_000 })
  await expect(page.getByRole('button', { name: /Run simulation/ }).first()).toBeEnabled({ timeout: 90_000 })
  await expect(page.locator('canvas.fv-canvas')).toHaveCount(1)

  await open('Two stage high power rocket')
  await run()
  await toVisualizer()
  const types = (await page.locator('.viz-mark').evaluateAll((els) => els.map((e) => e.getAttribute('data-events')))).flatMap((x) => (x ?? '').split(' '))
  expect(types).toContain('STAGE_SEPARATION')
  expect(types.filter((t) => t === 'APOGEE').length).toBeGreaterThanOrEqual(2) // both stages have their own apogee
  await expect(page.getByLabel('Stage to follow and read out')).toBeVisible()
  const sep = page.locator('.viz-mark[data-event="STAGE_SEPARATION"]').first()
  await sep.click()
  await page.waitForTimeout(400)
  await page.screenshot({ path: join(SHOTS, 'visualizer-separation.png') })
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('Shift+ArrowRight')
  await page.getByRole('radio', { name: 'Follow rocket' }).click()
  await page.getByLabel('Stage to follow and read out').selectOption({ index: 1 })
  await page.waitForTimeout(400)
  expect((await pixels()).colourful).toBeGreaterThan(5)
  await page.screenshot({ path: join(SHOTS, 'visualizer-booster.png') })
  // run all the way to the landing of both stages
  await page.keyboard.press('End')
  expect(await num(readout('altitude'))).toBe(0)
  await page.getByRole('radio', { name: 'Side view' }).click()
  await page.waitForTimeout(500)
  expect((await pixels()).colourful).toBeGreaterThan(15)
  expect(errors).toEqual([])
})
