// A hand-made "as if from Onshape" file: Z-up, nose up, inches, Onshape-style names, loose fin bodies, unnamed and reference parts.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { analyzeCad, buildDesign } from '../index.js'
import { engine, engineAvailable, FIXTURES, flatten, prop, stopEngine } from './helpers.mjs'

const text = fs.readFileSync(path.join(FIXTURES, 'onshape-style.step'), 'utf8')
const skip = !engineAvailable() && 'engine jar not built'
before(async () => { if (!skip) await engine() })
after(stopEngine)
const mm = (v) => Math.round(v * 10000) / 10 // metres -> mm with 0.1 µm resolution

const byName = (plan, re) => plan.parts.find((p) => re.test(p.name))

test('unit, axis and origin are detected', () => {
  const plan = analyzeCad({ text, fileName: 'Onshape demo.step' })
  assert.equal(plan.source.unit, 'inch')
  assert.equal(plan.source.axis, '-Z')
  assert.equal(plan.source.axisDetected, true)
  assert.equal(plan.name, 'Onshape demo rocket')
})

test('every part is either recognised or listed with a reason', () => {
  const plan = analyzeCad({ text, fileName: 'x.step' })
  assert.equal(plan.parts.length, 12)
  const nose = byName(plan, /Ogive Nose/)
  assert.equal(nose.status, 'matched')
  assert.equal(nose.type, 'NoseCone')
  assert.equal(nose.create.props.shapeType, 'OGIVE')
  assert.ok(Math.abs(nose.create.props.length - 0.18) < 1e-5)
  assert.ok(Math.abs(nose.create.props.aftRadius - 0.03) < 1e-5)
  assert.ok(Math.abs(nose.create.props.thickness - 0.002) < 1e-5)
  assert.ok(Math.abs(nose.create.props.aftShoulderLength - 0.03) < 1e-5)
  assert.equal(byName(plan, /Upper tube/).type, 'BodyTube')
  assert.equal(byName(plan, /bodytube-Lower/).type, 'BodyTube', 'long alias with a dash')
  assert.equal(byName(plan, /Upper tube/).label, 'Upper tube', 'the <1> suffix is not part of the name')
  // not named by the rules: not silently dropped
  const odd = byName(plan, /Part 9/)
  assert.equal(odd.status, 'unmatched')
  assert.equal(odd.include, false)
  assert.ok(odd.messages.join(' ').includes('Rename it'), odd.messages.join(' '))
  assert.equal(byName(plan, /IGNORE_Rail/).status, 'ignored')
  assert.equal(plan.counts.unmatched, 1)
  assert.equal(plan.counts.ignored, 1)
  assert.equal(plan.counts.errors, 0)
})

test('loose fins with the same name become one fin set', () => {
  const plan = analyzeCad({ text, fileName: 'x.step' })
  const fins = plan.parts.filter((p) => /^FIN_/.test(p.name))
  assert.equal(fins.filter((p) => p.include).length, 1)
  assert.equal(fins.filter((p) => p.status === 'merged').length, 2)
  const f = fins.find((p) => p.include).create
  assert.equal(f.type, 'TrapezoidFinSet')
  assert.equal(f.props.finCount, 3)
  for (const [k, v] of Object.entries({ rootChord: 0.12, tipChord: 0.06, height: 0.07, sweep: 0.05, thickness: 0.003 })) assert.ok(Math.abs(f.props[k] - v) < 2e-5, `${k} ${f.props[k]}`)
})

test('unmatched parts: skip, import as mass, or choose a type', () => {
  const odd = (plan) => byName(plan, /Part 9/)
  const asMass = analyzeCad({ text, fileName: 'x.step' }, { unmatched: 'mass' })
  assert.equal(odd(asMass).include, true)
  assert.equal(odd(asMass).type, 'MassComponent')
  const plan0 = analyzeCad({ text, fileName: 'x.step' })
  const chosen = analyzeCad({ text, fileName: 'x.step' }, { typeOverrides: { [odd(plan0).key]: 'BH' } })
  assert.equal(odd(chosen).type, 'Bulkhead')
  assert.equal(odd(chosen).include, true)
  const guessed = analyzeCad({ text, fileName: 'x.step' }, { useGuesses: true })
  assert.equal(odd(guessed).status, 'guessed')
})

test('a wrong axis or unit given by the user is honoured', () => {
  const sideways = analyzeCad({ text, fileName: 'x.step' }, { axis: '+X' })
  // the geometry does not fit a rocket lying along X: the plan still lists every part
  assert.equal(sideways.parts.length, 12)
  assert.equal(sideways.source.axisDetected, false)
  const big = analyzeCad({ text, fileName: 'x.step' }, { units: 'm' })
  assert.ok(big.rocketLength > 1)
})

test('name hints override the geometry', () => {
  const edited = text.replace(/'FIN_Fins'/g, "'FIN_Fins[count=4,thickness=4mm]'")
  const plan = analyzeCad({ text: edited, fileName: 'x.step' })
  const f = plan.parts.find((p) => p.include && /^FIN_/.test(p.name)).create
  assert.equal(f.props.finCount, 4)
  assert.ok(Math.abs(f.props.thickness - 0.004) < 1e-9)
})

test('mass, material and colour hints reach the plan', () => {
  const edited = text.replace(/'MASS_Payload'/g, "'MASS_Payload[mass=250g,material=Aluminum,color=#ff0000]'")
  const plan = analyzeCad({ text: edited, fileName: 'x.step' })
  const m = plan.parts.find((p) => /MASS_Payload/.test(p.name)).create
  assert.equal(m.type, 'MassComponent')
  assert.equal(m.props.componentMass, 0.25)
  assert.equal(m.material, 'Aluminum')
  assert.equal(m.color, '#ff0000')
})

test('the design is built in OpenRocket with the measured dimensions', { skip, timeout: 60000 }, async () => {
  const c = await engine()
  const plan = analyzeCad({ text, fileName: 'x.step' })
  const built = await buildDesign(plan, (m, p) => c.call(m, p))
  try {
    assert.equal(built.failed.length, 0, JSON.stringify(built.failed))
    const parts = flatten(built.tree)
    const of = (t) => parts.filter((n) => n.type === t)
    assert.equal(of('NoseCone').length, 1)
    assert.equal(of('BodyTube').length, 2)
    assert.equal(of('CenteringRing').length, 2)
    assert.equal(of('InnerTube').length, 1)
    assert.equal(of('TrapezoidFinSet').length, 1)
    assert.equal(mm(prop(of('NoseCone')[0], 'length')), 180)
    const upper = of('BodyTube')[0], lower = of('BodyTube')[1]
    assert.equal(mm(prop(upper, 'length')), 500)
    assert.equal(mm(prop(lower, 'length')), 350)
    assert.equal(mm(prop(upper, 'outerRadius')), 30)
    assert.equal(mm(prop(upper, 'thickness')), 2)
    assert.equal(mm(lower.absX), 680)
    assert.equal(prop(of('TrapezoidFinSet')[0], 'finCount'), 3)
    assert.equal(mm(of('TrapezoidFinSet')[0].absX), 680 + 350 - 120)
    assert.equal(mm(prop(of('InnerTube')[0], 'outerRadius')), 19)
    assert.equal(mm(of('InnerTube')[0].absX), 680 + 350 - 160)
    const payload = parts.find((n) => n.type === 'MassComponent')
    assert.equal(mm(prop(payload, 'radius')), 24) // the measured size; the mass is not in the geometry (use [mass=250g] in the name)
    assert.equal(mm(prop(payload, 'length')), 80)
    assert.equal(mm(payload.absX), 180 + 60)
  } finally { await c.call('doc.close', { docId: built.docId }) }
})

test('analysing again with other options does not change the result of the first analysis (the parsed file is cached)', () => {
  const a = JSON.stringify(analyzeCad({ text, fileName: 'x.step' }))
  analyzeCad({ text, fileName: 'x.step' }, { axis: '+X' })
  analyzeCad({ text, fileName: 'x.step' }, { units: 'm', unmatched: 'mass' })
  analyzeCad({ text, fileName: 'x.step' }, { useGuesses: true })
  assert.equal(JSON.stringify(analyzeCad({ text, fileName: 'x.step' })), a)
})

test('size hints (od, id, length) override what is measured', () => {
  const plan = analyzeCad({ text: text.replace(/'BT_Upper tube <1>'/g, "'BT_Upper tube <1>[od=70mm,id=64mm,length=0.5m]'"), fileName: 'x.step' })
  const t = plan.parts.find((p) => /Upper tube/.test(p.name)).create.props
  assert.ok(Math.abs(t.outerRadius - 0.035) < 1e-9)
  assert.ok(Math.abs(t.thickness - 0.003) < 1e-9)
  assert.ok(Math.abs(t.length - 0.5) < 1e-9)
})
