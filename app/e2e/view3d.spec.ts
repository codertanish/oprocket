import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { buildScene3D, fitDistance, PRESETS } from '../src/renderer/src/lib/scene3d'
import type { TreeNode } from '../src/shared/types'

const APP_DIR = resolve(__dirname, '..')
const SHOTS = join(APP_DIR, 'screenshots')

// ---------------------------------------------------------------- pure geometry (no Electron / WebGL)
const node = (o: Partial<TreeNode> & { id: string; type: string }): TreeNode => ({
  typeLabel: o.type, name: o.id, absX: 0, length: 0, mass: 0, totalMass: 0, massOverridden: false, geometry: { kind: 'none' }, properties: [], children: [], ...o
}) as TreeNode

test.describe('scene3d (pure)', () => {
  const finProps = [{ name: 'thickness', label: 'Thickness', kind: 'number' as const, value: 0.003, readOnly: false }]
  const rocket = (children: TreeNode[]): TreeNode => node({ id: 'r', type: 'Rocket', children: [node({ id: 's', type: 'AxialStage', children })] })
  const tube = node({ id: 'bt', type: 'BodyTube', absX: 0.1, length: 0.3, geometry: { kind: 'body', profile: [[0, 0.0125], [0.3, 0.0125]], length: 0.3, foreRadius: 0.0125, aftRadius: 0.0125 }, children: [] })

  test('fins: one part per instance, angles come from the instance positions', () => {
    const r = 0.0125
    const inst = [0, 120, 240].map((d) => ({ x: 0.35, y: r * Math.cos((d * Math.PI) / 180), z: r * Math.sin((d * Math.PI) / 180) }))
    const fins = node({ id: 'f', type: 'TrapezoidFinSet', absX: 0.35, absY: 0.0125 as never, length: 0.05, instances: inst, properties: finProps,
      geometry: { kind: 'fin', points: [[0, 0], [0.02, 0.03], [0.05, 0.03], [0.05, 0]], count: 3, baseRotation: 0, bodyRadius: r } })
    const sc = buildScene3D(rocket([{ ...tube, children: [fins] }]))
    const f = sc.parts.filter((p) => p.kind === 'fin')
    expect(f).toHaveLength(3)
    expect(f.map((p) => Math.round(((p as { angle: number }).angle * 180) / Math.PI))).toEqual([0, 120, -120])
    expect(sc.empty).toBe(false)
    expect(sc.maxR).toBeCloseTo(0.0425, 3)
    expect(sc.bounds.max[0]).toBeCloseTo(0.4, 3)
  })

  test('wall thickness: hollow body parts carry their wall, solid ones do not, tubes and rings carry their bore', () => {
    const wallProps = (t: number, filled = false) => [
      { name: 'thickness', label: '', kind: 'number' as const, value: t, readOnly: false },
      { name: 'filled', label: '', kind: 'boolean' as const, value: filled, readOnly: false }
    ]
    const body = (id: string, t: number, filled = false): TreeNode => ({ ...tube, id, properties: wallProps(t, filled) })
    const part = (sc: ReturnType<typeof buildScene3D>, id: string): any => sc.parts.find((p) => p.id === id)
    const sc = buildScene3D(rocket([body('thin', 0.0005), body('thick', 0.004), body('solid', 0.004, true)]))
    expect(part(sc, 'thin').wall).toBeCloseTo(0.0005, 6)
    expect(part(sc, 'thick').wall).toBeCloseTo(0.004, 6)
    expect(part(sc, 'solid').wall).toBe(0)
    const ring = (id: string, type: string, props: TreeNode['properties']): TreeNode =>
      node({ id, type, absX: 0.2, length: 0.05, properties: props, geometry: { kind: 'box', length: 0.05, radius: 0.0125 } as never })
    const num = (name: string, value: number) => ({ name, label: '', kind: 'number' as const, value, readOnly: false })
    const sc2 = buildScene3D(rocket([{ ...tube, children: [
      ring('cring', 'CenteringRing', [num('innerRadius', 0.009)]),
      ring('itube', 'InnerTube', [num('thickness', 0.001)]),
      ring('bulk', 'Bulkhead', [num('innerRadius', 0.009)])
    ] }]))
    expect(part(sc2, 'cring').inner).toBeCloseTo(0.009, 6)
    expect(part(sc2, 'itube').inner).toBeCloseTo(0.0115, 6)
    expect(part(sc2, 'bulk').inner).toBe(0)
  })

  test('tube fins sit one tube radius outside the body surface; groups draw nothing', () => {
    const r = 0.0125, tr = 0.005
    const tf = node({ id: 't', type: 'TubeFinSet', absX: 0.3, length: 0.05, instances: [{ x: 0.3, y: r, z: 0 }, { x: 0.3, y: -r, z: 0 }],
      properties: [{ name: 'bodyRadius', label: '', kind: 'number', value: r, readOnly: true }], geometry: { kind: 'box', length: 0.05, radius: tr } })
    const sc = buildScene3D(rocket([{ ...tube, children: [tf] }]))
    const cyl = sc.parts.filter((p) => p.kind === 'cylinder') as { cy: number; role: string }[]
    expect(cyl).toHaveLength(2)
    expect(cyl[0].role).toBe('external')
    expect(cyl[0].cy).toBeCloseTo(r + tr, 6)
    expect(cyl[1].cy).toBeCloseTo(-(r + tr), 6)
  })

  test('odd data never throws: NaN/null/empty profiles are tolerated, empty rocket is flagged empty', () => {
    const bad = node({ id: 'b', type: 'BodyTube', length: 1, geometry: { kind: 'body', profile: [[0, null as never], [1, NaN]], length: 1, foreRadius: 0, aftRadius: 0 } })
    const none = node({ id: 'n', type: 'BodyTube', absX: null as never, geometry: { kind: 'body', profile: [], length: 0, foreRadius: 0, aftRadius: 0 } })
    const oneFin = node({ id: 'f', type: 'TrapezoidFinSet', geometry: { kind: 'fin', points: [[0, 0]], count: 0, baseRotation: null as never, bodyRadius: null as never } })
    expect(() => buildScene3D(rocket([bad, none, oneFin]))).not.toThrow()
    expect(buildScene3D(rocket([none, oneFin])).empty).toBe(true)
    expect(buildScene3D(node({ id: 'r', type: 'Rocket' })).empty).toBe(true)
  })

  test('fit distance grows with the rocket and shrinks for a wider viewport', () => {
    const b = { min: [0, -0.0125, -0.0125] as [number, number, number], max: [0.5, 0.0125, 0.0125] as [number, number, number] }
    const d1 = fitDistance(b, PRESETS.side.dir, PRESETS.side.up, 32, 1.5, 1.1, 0.0125)
    const d2 = fitDistance({ ...b, max: [1, 0.0125, 0.0125] }, PRESETS.side.dir, PRESETS.side.up, 32, 1.5, 1.1, 0.0125)
    const d3 = fitDistance(b, PRESETS.side.dir, PRESETS.side.up, 32, 3, 1.1, 0.0125)
    expect(d2).toBeGreaterThan(d1 * 1.8)
    expect(d3).toBeLessThan(d1)
    expect(d1).toBeGreaterThan(0)
  })
})

test.describe('3D view in the app', () => {
  let app: ElectronApplication
  let page: Page
  const errors: string[] = []

  test.beforeAll(async () => {
    mkdirSync(SHOTS, { recursive: true })
    // Machines without a usable GPU (CI): set E2E_SOFTWARE_GL=1 to render WebGL with SwiftShader (test-only flags, the app itself never sets them).
    const gl = process.env.E2E_SOFTWARE_GL ? ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] : []
    app = await electron.launch({ args: [APP_DIR, '--user-data-dir=' + mkdtempSync(join(tmpdir(), 'oprocket-e2e-profile-')), ...gl] })
    page = await app.firstWindow()
    page.on('pageerror', (e) => { errors.push(e.message); console.log('[pageerror]', e.message) })
    await page.waitForSelector('.engine-chip[data-state=ready]', { timeout: 90_000 })
  })
  // exit hard: the last test leaves an unsaved edit and a normal close would wait for the "discard changes?" dialog
  test.afterAll(async () => { await app?.evaluate(({ app: a }) => a.exit(0)).catch(() => undefined) })

  async function open(example: string): Promise<void> {
    if (await page.locator('.home-btn').count()) await page.locator('.home-btn').click()
    await page.getByRole('button', { name: 'Open ' + example }).click()
    await page.waitForSelector('.trow', { timeout: 60_000 })
  }
  async function to3d(): Promise<void> {
    await page.getByRole('radiogroup', { name: 'View' }).getByRole('radio', { name: '3D' }).click()
    await page.waitForSelector('canvas.v3d-canvas', { timeout: 30_000 })
    await page.waitForTimeout(700) // first fit + render
  }
  const setTheme = async (t: 'light' | 'dark'): Promise<void> => {
    await app.evaluate(({ nativeTheme }, theme) => { nativeTheme.themeSource = theme }, t)
    await page.emulateMedia({ colorScheme: t })
    await page.waitForTimeout(500)
  }

  test('3D view: screenshots (light + dark) of fins, pods, boosters and stages', async () => {
    const examples: [string, string][] = [
      ['A simple model rocket', 'simple'],
      ['Pods--powered with recovery deployment', 'pods'],
      ['Parallel booster staging', 'boosters'],
      ['Two stage high power rocket', 'twostage'],
      ['Tube fin rocket', 'tubefins']
    ]
    for (const theme of ['light', 'dark'] as const) {
      await setTheme(theme)
      for (const [name, slug] of examples) {
        await open(name)
        await to3d()
        await page.screenshot({ path: join(SHOTS, `view3d-${slug}-${theme}.png`) })
        if (theme === 'light') {
          await page.getByRole('button', { name: 'Internals' }).click()
          await page.waitForTimeout(400)
          await page.screenshot({ path: join(SHOTS, `view3d-${slug}-internals.png`) })
          await page.getByRole('button', { name: 'Internals' }).click()
        }
      }
    }
    await setTheme('light')
    expect(errors).toEqual([])
  })

  test('3D view: renders, picks, multi-selects and takes drops from the palette', async () => {
    await open('A simple model rocket')
    await to3d()
    const canvas = page.locator('canvas.v3d-canvas')
    const box = (await canvas.boundingBox())!
    expect(box.width).toBeGreaterThan(300)
    expect(box.height).toBeGreaterThan(200)
    await expect(page.locator('.v3d-msg')).toHaveCount(0)

    // the canvas is not blank: the rocket's dark outline shows up in a screenshot of it (WebGL read-back is unreliable)
    const png = (await canvas.screenshot()).toString('base64')
    const dark = await page.evaluate(async (b64) => {
      const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode()
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height
      const x = c.getContext('2d')!; x.drawImage(img, 0, 0)
      const d = x.getImageData(0, 0, c.width, c.height).data
      let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 300) n++
      return n
    }, png)
    expect(dark).toBeGreaterThan(300)

    // use the "Side" preset so the geometry is where we expect it, then click the body tube
    await page.getByRole('button', { name: 'Side', exact: true }).click()
    await page.waitForTimeout(600)
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2
    await page.mouse.click(cx, cy)
    await expect(page.locator('.insp-title input')).toHaveValue('Body tube', { timeout: 5000 })
    await expect(page.locator('.trow.sel')).toHaveCount(1)

    // Ctrl+click on a second part (a fin, aft and above the body) extends the selection
    let got = 1
    outer: for (const fx of [0.34, 0.3, 0.38, 0.26]) {
      for (const dy of [-42, -52, -34, -62]) {
        await page.mouse.click(cx, cy) // reset to the body tube only
        await page.keyboard.down('Control')
        await page.mouse.click(cx + fx * box.width, cy + dy)
        await page.keyboard.up('Control')
        got = await page.locator('.trow.sel').count()
        if (got === 2) break outer
      }
    }
    await page.screenshot({ path: join(SHOTS, 'view3d-multiselect.png') })
    expect(got).toBe(2)

    // click on empty space clears the selection
    await page.mouse.click(box.x + 30, box.y + box.height - 30)
    await expect(page.locator('.trow.sel')).toHaveCount(0)

    // an orbit drag must not change the selection
    await page.mouse.click(cx, cy)
    await expect(page.locator('.trow.sel')).toHaveCount(1)
    await page.mouse.move(cx, cy + 40); await page.mouse.down(); await page.mouse.move(cx + 80, cy + 60, { steps: 6 }); await page.mouse.up()
    await expect(page.locator('.trow.sel')).toHaveCount(1)

    // drag a part from the palette onto the canvas: it is added (the tree gains a row)
    await page.getByRole('button', { name: 'Side', exact: true }).click()
    await page.waitForTimeout(500)
    const rows0 = await page.locator('.trow').count()
    await page.locator('.pal-item', { hasText: 'Launch lug' }).dragTo(canvas, { targetPosition: { x: box.width / 2, y: box.height / 2 } })
    await expect(page.locator('.trow')).toHaveCount(rows0 + 1, { timeout: 10_000 })
    expect(errors).toEqual([])
  })
})
