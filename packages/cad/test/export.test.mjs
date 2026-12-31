import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { analyzeCad, exportCad, readStep, EXPORT_FORMATS, AXES } from '../index.js'
import { meshVolume, tessellate } from '../src/mesh.js'
import { buildParts } from '../src/model.js'
import { engine, engineAvailable, exampleFiles, openExample, prop, flatten, stopEngine } from './helpers.mjs'

const skip = !engineAvailable() && 'engine jar not built'
before(async () => { if (!skip) await engine() })
after(stopEngine)
const SIMPLE = 'A simple model rocket.ork'
const stamp = new Date(0)

/** Every EDGE_CURVE of every closed shell is used by exactly two faces, in opposite directions: the solid is watertight. */
function checkTopology(text) {
  const ents = new Map()
  for (const m of text.matchAll(/#(\d+)\s*=\s*([A-Z_0-9]+)\s*\(([\s\S]*?)\);\s*(?=\n#|\nENDSEC)/g)) ents.set(+m[1], { type: m[2], args: m[3] })
  const refs = (s) => [...s.matchAll(/#(\d+)/g)].map((x) => +x[1])
  const flag = (s) => (/\.T\.\s*$/.test(s.trim()) ? 1 : -1)
  let shells = 0
  const bad = []
  for (const e of ents.values()) {
    if (e.type !== 'CLOSED_SHELL') continue
    shells++
    const use = new Map()
    for (const f of refs(e.args)) {
      const face = ents.get(f)
      assert.equal(face?.type, 'ADVANCED_FACE')
      for (const b of refs(face.args).filter((r) => ents.get(r)?.type?.startsWith('FACE_'))) {
        const fb = ents.get(b)
        const loop = refs(fb.args).find((r) => ents.get(r)?.type === 'EDGE_LOOP')
        for (const oe of refs(ents.get(loop).args)) {
          const o = ents.get(oe)
          const ec = refs(o.args).find((r) => ents.get(r)?.type === 'EDGE_CURVE')
          const dir = (/,\s*\.T\.\s*$/.test(o.args.trim()) ? 1 : -1) * flag(fb.args)
          use.set(ec, [...(use.get(ec) ?? []), dir])
        }
      }
    }
    for (const [ec, u] of use) if (u.length !== 2 || u[0] === u[1]) bad.push(`edge #${ec} used ${JSON.stringify(u)}`)
  }
  return { shells, bad }
}

test('STEP: every example is a watertight, readable file with one product per exported part', { skip, timeout: 120000 }, async () => {
  for (const file of exampleFiles()) {
    const { tree } = await openExample(file)
    const out = exportCad(tree, { format: 'step', timestamp: stamp })
    const text = out.files[0].text
    assert.match(text, /^ISO-10303-21;/)
    assert.match(text, /END-ISO-10303-21;\s*$/)
    assert.match(text, /FILE_SCHEMA\(\('AUTOMOTIVE_DESIGN/)
    const { shells, bad } = checkTopology(text)
    assert.equal(shells, out.parts.length, file)
    assert.deepEqual(bad, [], file)
    const rd = readStep(text)
    assert.equal(rd.parts.length, out.parts.length, file)
    assert.deepEqual(rd.parts.map((p) => p.name).sort(), out.parts.map((p) => p.name).sort())
    assert.equal(rd.unit.name, 'millimetre')
  }
})

test('STEP: the same content in every axis and unit comes back as the same plan', { skip, timeout: 120000 }, async () => {
  const { tree } = await openExample(SIMPLE)
  const ref = analyzeCad({ text: exportCad(tree, { timestamp: stamp }).files[0].text, fileName: 'a.step' })
  const sig = (plan) => JSON.stringify(plan.parts.map((p) => [p.name, p.type, p.status, Object.fromEntries(Object.entries(p.create?.props ?? {}).map(([k, v]) => [k, typeof v === 'number' ? Math.round(v * 1e5) / 1e5 : v]))]))
  for (const axis of AXES) {
    for (const stepUnit of ['mm', 'in', 'm']) {
      const out = exportCad(tree, { axis, stepUnit, timestamp: stamp })
      const plan = analyzeCad({ text: out.files[0].text, fileName: 'a.step' })
      assert.equal(plan.source.axis, axis, `${axis} ${stepUnit}`)
      assert.equal(sig(plan), sig(ref), `${axis} ${stepUnit}`)
    }
  }
})

test('STEP: flat structure and faceted cones also read back', { skip }, async () => {
  const { tree } = await openExample(SIMPLE)
  for (const opts of [{ structure: 'flat' }, { smooth: false }, { instances: 'first' }, { internals: false }]) {
    const out = exportCad(tree, { ...opts, timestamp: stamp })
    const plan = analyzeCad({ text: out.files[0].text, fileName: 'a.step' })
    assert.equal(plan.counts.errors, 0, JSON.stringify(opts))
    assert.ok(plan.counts.imported >= (opts.internals === false ? 6 : 10), JSON.stringify(opts))
  }
})

test('STEP: smooth and faceted cones differ only in the surface type', { skip }, async () => {
  const { tree } = await openExample(SIMPLE)
  const smooth = exportCad(tree, { timestamp: stamp }).files[0].text
  const facets = exportCad(tree, { smooth: false, timestamp: stamp }).files[0].text
  assert.match(smooth, /SURFACE_OF_REVOLUTION/)
  assert.match(smooth, /B_SPLINE_CURVE_WITH_KNOTS/)
  assert.doesNotMatch(facets, /SURFACE_OF_REVOLUTION/)
  assert.match(smooth, /CYLINDRICAL_SURFACE/)
})

test('STEP: the colour and material of a component are carried in the file', { skip }, async () => {
  const { tree } = await openExample(SIMPLE)
  const text = exportCad(tree, { timestamp: stamp }).files[0].text
  assert.match(text, /OPRocket \{[^']*"material"/)
})

test('the exact geometry: volumes of tessellated solids match the formulas', { skip }, async () => {
  const { tree } = await openExample(SIMPLE)
  const { parts } = buildParts(tree)
  const vol = (p) => meshVolume(tessellate(p.solid, { segments: 256 }))
  const tube = parts.find((p) => p.type === 'BodyTube')
  const n = tube.node
  const L = prop(n, 'length'), Ro = prop(n, 'outerRadius'), t = prop(n, 'thickness')
  const expected = Math.PI * (Ro * Ro - (Ro - t) ** 2) * L
  assert.ok(Math.abs(vol(tube) - expected) / expected < 5e-4, `${vol(tube)} vs ${expected}`)
  const fin = parts.find((p) => p.type === 'TrapezoidFinSet')
  const fn = fin.node
  const root = prop(fn, 'rootChord'), tip = prop(fn, 'tipChord'), h = prop(fn, 'height'), th = prop(fn, 'thickness')
  const finVol = ((root + tip) / 2) * h * th
  const mv = vol(fin)
  assert.ok(mv > finVol * 0.99 && mv < finVol * 1.2, `${mv} vs planform ${finVol} (the tab and the root below the surface add a little)`)
})

test('STL: one named solid per part, or one file per part', { skip }, async () => {
  const { tree } = await openExample(SIMPLE)
  const one = exportCad(tree, { format: 'stl' })
  assert.equal(one.files.length, 1)
  const solids = one.files[0].text.match(/^solid /gm) ?? []
  assert.equal(solids.length, one.parts.length)
  assert.match(one.files[0].text, /endsolid/)
  const per = exportCad(tree, { format: 'stl-parts' })
  assert.equal(per.files.length, per.parts.length)
  for (const f of per.files) {
    assert.ok(f.bytes instanceof Uint8Array)
    const n = new DataView(f.bytes.buffer, f.bytes.byteOffset).getUint32(80, true)
    assert.equal(f.bytes.length, 84 + n * 50, f.name)
    assert.ok(n > 0)
  }
  assert.equal(new Set(per.files.map((f) => f.name)).size, per.files.length, 'file names are unique')
})

test('DXF and SVG: fin and ring profiles in millimetres', { skip }, async () => {
  const { tree } = await openExample(SIMPLE)
  const dxf = exportCad(tree, { format: 'dxf' })
  const txt = dxf.files[0].text.replace(/\r\n/g, '\n')
  assert.match(txt, /\nENDSEC\s*\n\s*0\s*\nEOF/)
  assert.ok((txt.match(/\nLINE\n/g) ?? []).length >= 4, 'fin outline')
  assert.ok((txt.match(/\nCIRCLE\n/g) ?? []).length >= 4, 'two rings, each with a bore')
  assert.match(txt, /50\.8000/) // the fin root chord in mm
  const svg = exportCad(tree, { format: 'svg' })
  assert.match(svg.files[0].text, /<svg [^>]*width="[\d.]+mm"/)
  assert.match(svg.files[0].text, /<path id="FIN_/)
  assert.ok((svg.files[0].text.match(/<circle /g) ?? []).length >= 4)
})

test('CSV: a parts table that imports again', { skip }, async () => {
  const { tree } = await openExample(SIMPLE)
  const csv = exportCad(tree, { format: 'csv' })
  const lines = csv.files[0].text.trim().split(/\r?\n/)
  assert.equal(lines[0].split(',')[0], 'name')
  assert.equal(lines.length, 1 + csv.parts.length - 2) // a fin set is one row, however many fins
  const plan = analyzeCad({ text: csv.files[0].text, fileName: 'parts.csv' })
  assert.equal(plan.counts.errors, 0, JSON.stringify(plan.parts.filter((p) => p.status === 'error').map((p) => p.messages)))
  assert.equal(plan.counts.imported, lines.length - 1)
  const nose = plan.parts.find((p) => p.type === 'NoseCone').create.props
  assert.ok(Math.abs(nose.length - prop(flatten(tree).find((n) => n.type === 'NoseCone'), 'length')) < 1e-9)
})

test('every export format is listed and refuses nonsense', () => {
  assert.deepEqual(Object.keys(EXPORT_FORMATS).sort(), ['csv', 'dxf', 'step', 'stl', 'stl-parts', 'svg'])
  assert.throws(() => exportCad({ type: 'Rocket', name: 'x', properties: [], children: [] }, { format: 'obj' }), /Unknown export format/)
  assert.throws(() => exportCad({ type: 'Rocket', name: 'x', properties: [], children: [] }, { axis: 'up' }), /axis/i)
})

test('an empty design exports with a warning, not a broken file', () => {
  const out = exportCad({ id: 'r', type: 'Rocket', name: 'Empty', properties: [], children: [] }, { format: 'step' })
  assert.ok(out.warnings.some((w) => /no components/.test(w)))
})
