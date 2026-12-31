// Regenerates onshape-style.step: a STEP file the way a user would hand it over after modelling and naming parts in Onshape.
//   z-up, nose at the top (-Z = nose to tail), inches, Onshape-style names with "<1>" instance suffixes, fins as separate bodies without
//   [n=..] hints, a few unnamed or reference parts, and no OPRocket metadata in the product descriptions.
// Run:  node test/fixtures/make-onshape-fixture.mjs      (needs the built engine)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { exportCad } from '../../index.js'
import { engine, stopEngine } from '../helpers.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const c = await engine()
const d = await c.call('doc.new')
const docId = d.docId
let tree = (await c.call('rocket.get', { docId })).tree
const stage = tree.children[0].id
const add = async (type, parentId, properties) => { try { return (await c.call('component.add', { docId, type, parentId, properties })).id } catch (e) { throw new Error(type + ': ' + e.message) } }
const mm = (v) => v / 1000

await c.call('component.setProperties', { docId, id: tree.id, properties: { name: 'Onshape demo rocket' } })
await add('NoseCone', stage, { name: 'Nose', shapeType: 'OGIVE', length: mm(180), aftRadiusAutomatic: false, aftRadius: mm(30), thickness: mm(2), aftShoulderLength: mm(30), aftShoulderRadius: mm(28), aftShoulderThickness: mm(2) })
const upper = await add('BodyTube', stage, { name: 'Upper', length: mm(500), outerRadiusAutomatic: false, outerRadius: mm(30), thickness: mm(2) })
const lower = await add('BodyTube', stage, { name: 'Lower', length: mm(350), outerRadiusAutomatic: false, outerRadius: mm(30), thickness: mm(2) })
await add('InnerTube', lower, { name: 'Motor mount', length: mm(160), outerRadius: mm(19), thickness: mm(1), axialMethod: 'BOTTOM', axialOffset: 0 })
await add('CenteringRing', lower, { name: 'Ring', length: mm(6), outerRadiusAutomatic: false, outerRadius: mm(28), innerRadiusAutomatic: false, innerRadius: mm(19), axialMethod: 'BOTTOM', axialOffset: 0 })
await add('CenteringRing', lower, { name: 'Ring', length: mm(6), outerRadiusAutomatic: false, outerRadius: mm(28), innerRadiusAutomatic: false, innerRadius: mm(19), axialMethod: 'BOTTOM', axialOffset: -mm(150) })
await add('TrapezoidFinSet', lower, { name: 'Fins', finCount: 3, rootChord: mm(120), tipChord: mm(60), height: mm(70), sweep: mm(50), thickness: mm(3), axialMethod: 'BOTTOM', axialOffset: 0 })
await add('MassComponent', upper, { name: 'Payload', length: mm(80), radiusAutomatic: false, radius: mm(24), componentMass: 0.25, axialMethod: 'TOP', axialOffset: mm(60) })
// two odd parts: something the user did not name, and a reference part
await add('Bulkhead', upper, { name: 'Bracket', length: mm(5), outerRadiusAutomatic: false, outerRadius: mm(26), axialMethod: 'TOP', axialOffset: mm(300) })
await add('MassComponent', upper, { name: 'Rail', length: mm(120), radiusAutomatic: false, radius: mm(4), componentMass: 0.01, axialMethod: 'TOP', axialOffset: mm(200) })

tree = (await c.call('rocket.get', { docId })).tree
const out = exportCad(tree, { format: 'step', axis: '-Z', stepUnit: 'in', timestamp: new Date('2025-01-01T00:00:00Z') })
let text = out.files[0].text
// Onshape names: no OPRocket hints, instance suffixes, a few different spellings
const rename = [
  [/NC_Nose/g, 'NC_Ogive Nose <1>'],
  [/BT_Upper/g, 'BT_Upper tube <1>'],
  [/BT_Lower\[?[^'\\]*?\]?(?=')/g, 'bodytube-Lower <1>'],
  [/IT_Motor mount\[[^\]]*\]/g, 'IT_Motor mount[mount=1]'],
  [/CR_Ring\[[^\]]*\]/g, 'CR_Ring'],
  [/FIN_Fins\[[^\]]*\]/g, 'FIN_Fins'],
  [/BH_Bracket/g, 'Part 9'],
  [/MASS_Rail/g, 'IGNORE_Rail']
]
for (const [re, to] of rename) text = text.replace(re, to)
// drop the OPRocket metadata that would make this file look exported by us
text = text.replace(/'OPRocket \{[^']*\}'/g, "''")
text = text.replace(/OPRocket CAD export/g, 'Onshape export').replace(/OPRocket export[^']*/g, '')
fs.writeFileSync(path.join(here, 'onshape-style.step'), text, 'utf8')
console.log(out.parts.map((p) => p.name).join('\n'))
await c.call('doc.close', { docId })
await stopEngine()
