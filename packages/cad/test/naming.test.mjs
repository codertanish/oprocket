import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatPartName, HINTS, namingRulesMarkdown, parsePartName, PREFIXES } from '../index.js'
import { hintValue, parseQuantity } from '../src/naming.js'

test('prefixes, labels and hints', () => {
  const p = parsePartName('FIN_Main[count=3,thickness=3mm]')
  assert.equal(p.prefix, 'FIN')
  assert.equal(p.label, 'Main')
  assert.deepEqual(p.hints, { count: '3', thickness: '3mm' })
  assert.equal(parsePartName('nc_Ogive nose').prefix, 'NC', 'case does not matter')
  assert.equal(parsePartName('BT Body tube').prefix, 'BT', 'space is accepted after a canonical prefix')
  assert.equal(parsePartName('BT_Airframe <2>').label, 'Airframe', 'Onshape instance suffix')
  assert.equal(parsePartName('BT_Airframe:3').label, 'Airframe')
  assert.equal(parsePartName('nose-Cone').prefix, 'NC', 'long alias')
  assert.equal(parsePartName('Part 9').prefix, null)
  assert.equal(parsePartName('Bracket').prefix, null)
  assert.equal(parsePartName('SKIP_thing').prefix, 'IGNORE')
  assert.equal(parsePartName('NC_').prefix, 'NC')
  assert.equal(parsePartName('BTX_Not a prefix').prefix, null)
})

test('hint values: units and errors', () => {
  assert.equal(parseQuantity('3mm', 'len'), 0.003)
  assert.equal(parseQuantity('3', 'len'), 0.003, 'a bare length is millimetres')
  assert.ok(Math.abs(parseQuantity('0.5in', 'len') - 0.0127) < 1e-12)
  assert.equal(parseQuantity('250g', 'mass'), 0.25)
  assert.equal(parseQuantity('250', 'mass'), 0.25, 'a bare mass is grams')
  assert.ok(Math.abs(parseQuantity('90', 'angle') - Math.PI / 2) < 1e-12, 'a bare angle is degrees')
  assert.ok(Number.isNaN(parseQuantity('abc', 'len')))
  const errors = []
  assert.equal(hintValue({ count: 'x' }, 'count', errors), undefined)
  assert.equal(errors.length, 1)
  assert.equal(hintValue({ count: '4' }, 'count', errors), 4)
})

test('names written by the exporter parse back to the same prefix and label', () => {
  for (const pre of PREFIXES) {
    if (pre.prefix === 'IGNORE') continue
    const name = formatPartName(pre.prefix, 'Some part', { n: 2 })
    const p = parsePartName(name)
    assert.equal(p.prefix, pre.prefix, name)
    assert.equal(p.label, 'Some part')
    assert.equal(p.hints.n, '2')
  }
})

test('labels are made safe for the name syntax', () => {
  const name = formatPartName('BT', 'Body [tube] / "A"', {})
  const p = parsePartName(name)
  assert.equal(p.prefix, 'BT')
  assert.ok(!/[\[\]]/.test(p.label))
})

test('the rules document lists every prefix and hint', () => {
  const md = namingRulesMarkdown()
  for (const p of PREFIXES) assert.ok(md.includes(p.prefix + '_') || md.includes('`' + p.prefix + '`'), p.prefix)
  for (const h of HINTS) assert.ok(md.includes(h.key), h.key)
})

test('docs/CAD.md documents every prefix, alias and hint', async () => {
  const { readFileSync } = await import('node:fs')
  const { REPO } = await import('./helpers.mjs')
  const { join } = await import('node:path')
  const doc = readFileSync(join(REPO, 'docs', 'CAD.md'), 'utf8')
  for (const p of PREFIXES) {
    assert.ok(doc.includes('`' + p.prefix + '_`'), `prefix ${p.prefix}`)
    for (const a of p.aliases) assert.ok(doc.includes('`' + a + '_`'), `alias ${a}`)
  }
  for (const h of HINTS) assert.ok(doc.includes('| `' + h.key + '` |'), `hint ${h.key}`)
})
