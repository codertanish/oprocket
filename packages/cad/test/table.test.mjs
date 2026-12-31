// Parts tables as Onshape produces them (Parts list / BOM export), and as people write them by hand.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { analyzeCad, buildDesign, detectFormat } from '../index.js'
import { engine, engineAvailable, flatten, prop, stopEngine } from './helpers.mjs'

const skip = !engineAvailable() && 'engine jar not built'
before(async () => { if (!skip) await engine() })
after(stopEngine)

// Onshape's Parts list has name, material and mass; the fin columns are added by hand (or by a FeatureScript custom table)
const CSV_FINS = `Name,Length (in),Outer diameter (in),Wall thickness (in),X position (in),Mass (g),Material,Root chord (in),Tip chord (in),Span (in),Sweep (in)
NC_Nose[shape=ogive],6,2,0.08,0,40,Balsa,,,,
BT_Airframe,18,2,0.08,6,120,Cardboard,,,,
FIN_Fins[count=4],,,0.12,16,12,,4,2,2.5,1.5
Bracket,1,1,,10,5,,,,,
IGNORE_Rail,10,0.2,,0,1,,,,,
`

test('format detection', () => {
  assert.equal(detectFormat('a.csv', ''), 'table')
  assert.equal(detectFormat('a.json', ''), 'table')
  assert.equal(detectFormat('a.STEP', ''), 'step')
  assert.equal(detectFormat('a.stp', ''), 'step')
  assert.equal(detectFormat('noext', 'ISO-10303-21;\nHEADER;'), 'step')
  assert.equal(detectFormat('noext', '[{"name":"BT_x"}]'), 'table')
  assert.equal(detectFormat('a.txt', 'hello'), null)
  assert.throws(() => analyzeCad({ text: 'hello', fileName: 'a.txt' }), /Cannot tell/)
})

test('CSV with units in the column titles', () => {
  const plan = analyzeCad({ text: CSV_FINS, fileName: 'bom.csv' })
  const by = (re) => plan.parts.find((p) => re.test(p.name))
  const nose = by(/^NC_/)
  assert.equal(nose.type, 'NoseCone')
  assert.ok(Math.abs(nose.create.props.length - 0.1524) < 1e-9)
  assert.ok(Math.abs(nose.create.props.aftRadius - 0.0254) < 1e-9)
  assert.equal(nose.create.props.shapeType, 'OGIVE')
  assert.equal(nose.create.material, 'Balsa')
  const tube = by(/^BT_/)
  assert.ok(Math.abs(tube.create.props.length - 0.4572) < 1e-9)
  assert.ok(Math.abs(tube.create.props.thickness - 0.002032) < 1e-9)
  assert.equal(tube.create.props.overrideMass, 0.12)
  const fins = by(/^FIN_/)
  assert.equal(fins.create.type, 'TrapezoidFinSet')
  assert.equal(fins.create.props.finCount, 4)
  assert.ok(Math.abs(fins.create.props.height - 0.0635) < 1e-9)
  assert.equal(by(/Bracket/).status, 'unmatched')
  assert.equal(by(/IGNORE/).status, 'ignored')
  assert.equal(plan.counts.errors, 0, JSON.stringify(plan.parts.map((p) => p.messages)))
})

test('JSON table, bare numbers use the length unit option', () => {
  const rows = [
    { name: 'NC_Cone', length: 100, od: 50, thickness: 2, shape: 'conical' },
    { name: 'BT_Body', length: 300, od: 50, id: 46, x: 100 },
    { name: 'CR_Ring', length: 5, od: 46, id: 20, x: 380 }
  ]
  const plan = analyzeCad({ text: JSON.stringify({ parts: rows }), fileName: 'p.json' })
  assert.equal(plan.counts.imported, 3)
  assert.ok(Math.abs(plan.parts[1].create.props.thickness - 0.002) < 1e-9)
  assert.equal(plan.parts[0].create.props.shapeType, 'CONICAL')
  const inches = analyzeCad({ text: JSON.stringify(rows), fileName: 'p.json' }, { lengthUnit: 'in' })
  assert.ok(Math.abs(inches.parts[0].create.props.length - 2.54) < 1e-9)
})

test('missing columns are reported per part', () => {
  const plan = analyzeCad({ text: 'name,length\nBT_Body,300\nFIN_F,50\n', fileName: 'p.csv' })
  assert.equal(plan.counts.errors, 2)
  assert.match(plan.parts[0].messages.join(' '), /'od'/)
  assert.match(plan.parts[1].messages.join(' '), /root_chord/)
  assert.throws(() => analyzeCad({ text: '{"nope": 1}', fileName: 'p.json' }), /array of objects/)
  assert.throws(() => analyzeCad({ text: 'name\n', fileName: 'p.csv' }), /header line/)
})

test('semicolon CSV and BOM (European spreadsheets)', () => {
  const plan = analyzeCad({ text: '\uFEFFName;Length;OD;X\nBT_Body;300;50;0\n', fileName: 'p.csv' })
  assert.equal(plan.counts.imported, 1)
})

test('a table builds a design in OpenRocket', { skip, timeout: 60000 }, async () => {
  const c = await engine()
  const plan = analyzeCad({ text: CSV_FINS, fileName: 'bom.csv' })
  const built = await buildDesign(plan, (m, p) => c.call(m, p))
  try {
    assert.equal(built.failed.length, 0, JSON.stringify(built.failed))
    const parts = flatten(built.tree)
    assert.deepEqual(parts.map((n) => n.type).sort(), ['BodyTube', 'NoseCone', 'TrapezoidFinSet'])
    const fins = parts.find((n) => n.type === 'TrapezoidFinSet')
    assert.equal(prop(fins, 'finCount'), 4)
    assert.ok(Math.abs(parts.find((n) => n.type === 'BodyTube').absX - 0.1524) < 1e-6)
  } finally { await c.call('doc.close', { docId: built.docId }) }
})
