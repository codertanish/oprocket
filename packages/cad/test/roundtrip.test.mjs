// Export -> import round trip on the real OpenRocket example designs, through the real engine.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { analyzeCad, buildDesign, exportCad } from '../index.js'
import { engine, engineAvailable, exampleFiles, flatten, openExample, prop, stopEngine } from './helpers.mjs'

const skip = !engineAvailable() && 'engine jar not built'
before(async () => { if (!skip) await engine() })
after(stopEngine)

// designs made of on-axis parts only: every component must come back with the same dimensions and position
const STRICT = [
  '3D printable nose cone and fins.ork', 'A simple model rocket.ork', 'ARC payload rocket.ork', 'Base drag hack (short-wide).ork',
  'Chute release.ork', 'Deployable payload.ork', 'Dual parachute deployment.ork', 'Simulation extensions.ork', 'Simulation scripting.ork',
  'Three stage low power rocket.ork', 'Tube fin rocket.ork', 'Two stage high power rocket.ork'
]
// pods, strap-on boosters, clusters, patterns: imported as far as they are reconstructable, the rest is reported
const LOOSE = {
  'Airstart timing.ork': 12, 'Clustered motors.ork': 12, 'Parallel booster staging.ork': 6,
  'Pods--airframes and winglets.ork': 10, 'Pods--powered with recovery deployment.ork': 25
}

const DIMS = ['outerRadius', 'innerRadius', 'thickness', 'aftRadius', 'foreRadius', 'radius', 'rootChord', 'tipChord', 'sweep', 'height', 'finCount',
  'shapeType', 'tabHeight', 'tabLength', 'outerDiameter', 'innerDiameter', 'totalHeight', 'aftShoulderLength', 'aftShoulderRadius', 'aftShoulderCapped']
const norm = (s) => s.replace(/\[/g, '(').replace(/\]/g, ')') // the file format reserves [ ] for hints
const base = (t) => t.replace('Freeform', 'Trapezoid')

async function roundTrip(file) {
  const c = await engine()
  const { docId, tree } = await openExample(file)
  const out = exportCad(tree, { format: 'step', timestamp: new Date(0) })
  const plan = analyzeCad({ text: out.files[0].text, fileName: 'x.step' })
  const built = await buildDesign(plan, (m, p) => c.call(m, p))
  await c.call('doc.close', { docId })
  return { tree, out, plan, built }
}

function compare(orig, got, skippedIds) {
  const pool = flatten(got)
  const problems = []
  for (const n of flatten(orig)) {
    if (skippedIds.has(n.id)) continue
    let best = -1, bestD = Infinity
    pool.forEach((g, i) => {
      if (norm(g.name) === norm(n.name) && base(g.type) === base(n.type)) {
        const d = Math.abs((g.absX ?? 0) - (n.absX ?? 0)) + Math.abs((prop(g, 'outerRadius') ?? 0) - (prop(n, 'outerRadius') ?? 0))
        if (d < bestD) { bestD = d; best = i }
      }
    })
    if (best < 0) { problems.push(`missing ${n.type} "${n.name}"`); continue }
    const g = pool.splice(best, 1)[0]
    if (Math.abs((g.absX ?? 0) - (n.absX ?? 0)) > 1e-4) problems.push(`${n.name}: x ${n.absX} vs ${g.absX}`)
    const noShoulder = prop(n, 'aftShoulderThickness') === 0 && prop(n, 'aftShoulderCapped') === false
    for (const k of DIMS) {
      if (noShoulder && k.startsWith('aftShoulder')) continue
      const a = prop(n, k), b = prop(g, k)
      if (a === undefined) continue
      if (typeof a === 'number') { if (typeof b !== 'number' || Math.abs(a - b) > Math.max(2e-5, Math.abs(a) * 1e-4)) problems.push(`${n.name}: ${k} ${a} vs ${b}`) } else if (a !== b) problems.push(`${n.name}: ${k} ${a} vs ${b}`)
    }
  }
  return problems
}

for (const file of STRICT) {
  test(`round trip, every component: ${file}`, { skip, timeout: 120000 }, async () => {
    const { tree, out, plan, built } = await roundTrip(file)
    assert.equal(built.failed.length, 0, JSON.stringify(built.failed))
    assert.equal(plan.counts.errors, 0, JSON.stringify(plan.parts.filter((p) => p.status === 'error').map((p) => [p.name, p.messages])))
    const problems = compare(tree, built.tree, new Set(out.skipped.map((s) => s.id)))
    assert.deepEqual(problems, [])
  })
}

for (const [file, atLeast] of Object.entries(LOOSE)) {
  test(`round trip, reconstructable part: ${file}`, { skip, timeout: 120000 }, async () => {
    const { plan, built } = await roundTrip(file)
    assert.equal(built.failed.length, 0, JSON.stringify(built.failed))
    assert.ok(built.created.length >= atLeast, `only ${built.created.length} parts created`)
    // everything that was not rebuilt is listed with a reason, nothing disappears silently
    for (const p of plan.parts) if (!p.include && p.status !== 'merged') assert.ok(p.messages.length > 0, `${p.name} has no explanation`)
  })
}

test('pods and boosters are reported as not reconstructed', { skip, timeout: 120000 }, async () => {
  const { plan } = await roundTrip('Parallel booster staging.ork')
  const ignored = plan.parts.filter((p) => p.status === 'ignored')
  assert.ok(ignored.length > 0)
  assert.ok(ignored.every((p) => p.messages.some((m) => /pods and strap-on boosters/.test(m))))
})

test('the nose cone shape formulas match the engine for every shape', { skip, timeout: 120000 }, async () => {
  const { profileRadius } = await import('../src/shapes.js')
  const c = await engine()
  const d = await c.call('doc.new')
  const r = await c.call('rocket.get', { docId: d.docId })
  const stage = r.tree.children[0].id
  const shapes = [['CONICAL', 1], ['OGIVE', 1], ['OGIVE', 0.6], ['ELLIPSOID', 1], ['POWER', 0.5], ['POWER', 0.75], ['PARABOLIC', 0.5], ['PARABOLIC', 1], ['HAACK', 0], ['HAACK', 0.333]]
  let worst = 0, checked = 0
  for (const [shape, param] of shapes) {
    for (const clipped of [false, true]) {
      const nc = await c.call('component.add', { docId: d.docId, type: 'NoseCone', parentId: stage, properties: { shapeType: shape, length: 0.2, aftRadiusAutomatic: false, aftRadius: 0.03, thickness: 0.002 } })
      const node = nc.tree.children[0].children.at(-1)
      await c.call('component.setProperties', { docId: d.docId, id: node.id, properties: { shapeParameter: param, clipped } }).catch(() => {})
      const t2 = (await c.call('rocket.get', { docId: d.docId })).tree
      const n = t2.children[0].children.at(-1)
      assert.ok(n.geometry?.profile?.length > 10)
      assert.equal(prop(n, 'shapeType'), shape)
      if (!['CONICAL', 'ELLIPSOID'].includes(shape)) assert.ok(Math.abs(prop(n, 'shapeParameter') - param) < 1e-9, `${shape} parameter ${prop(n, 'shapeParameter')} vs ${param}`)
      checked++
      const cfg = { shape: prop(n, 'shapeType'), param: prop(n, 'shapeParameter'), clipped: prop(n, 'clipped'), length: prop(n, 'length'), foreRadius: prop(n, 'foreRadius') ?? 0, aftRadius: prop(n, 'aftRadius') }
      for (const [x, rr] of n.geometry.profile) worst = Math.max(worst, Math.abs(profileRadius(cfg, x) - rr))
      await c.call('component.delete', { docId: d.docId, id: n.id }).catch(() => {})
    }
  }
  assert.equal(checked, shapes.length * 2)
  assert.ok(worst < 1e-7, `largest difference ${worst}`)
  await c.call('doc.close', { docId: d.docId })
})
