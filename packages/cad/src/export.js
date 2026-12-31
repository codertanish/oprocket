// Export a rocket design (rocket.get tree) as CAD files. No file system access: returns the files as data.

import { axisRotation, m3 } from './geom.js'
import { buildParts } from './model.js'
import { writeStep } from './step-write.js'
import { stlAscii, stlBinary, tessellate } from './mesh.js'
import { writeDxf, writeSvg } from './flat.js'

export const EXPORT_FORMATS = {
  step: { ext: 'step', mime: 'model/step', label: 'STEP (AP214), one solid per component, millimetres' },
  stl: { ext: 'stl', mime: 'model/stl', label: 'STL, all parts in one ASCII file (one named solid per part), millimetres' },
  'stl-parts': { ext: 'stl', mime: 'model/stl', label: 'STL, one binary file per part, millimetres' },
  dxf: { ext: 'dxf', mime: 'application/dxf', label: 'DXF flat profiles of fins, centering rings, bulkheads and engine blocks, millimetres' },
  svg: { ext: 'svg', mime: 'image/svg+xml', label: 'SVG flat profiles of fins, centering rings, bulkheads and engine blocks, millimetres' },
  csv: { ext: 'csv', mime: 'text/csv', label: 'Parts table (CSV): name, type, position and dimensions' }
}

function rotateSolid(s, M) {
  const R = (v) => m3.apply(M, v)
  if (s.kind === 'revolve') return { ...s, origin: R(s.origin), axis: R(s.axis), ref: R(s.ref) }
  return { ...s, origin: R(s.origin), u: R(s.u), v: R(s.v), n: R(s.n) }
}

export const fileSafe = (s) => String(s || 'rocket').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 100) || 'rocket'

const num = (n, name, d = 0) => { const v = n.properties?.find((p) => p.name === name)?.value; return typeof v === 'number' && Number.isFinite(v) ? v : d }
const mmv = (v) => (Number.isFinite(v) ? Number((v * 1000).toFixed(4)) : '')

/** One row per exported part for the parts table. */
function tableRows(parts) {
  const rows = []
  const seen = new Set()
  for (const p of parts) {
    const n = p.node
    const type = p.type
    const row = { name: p.name, type, x_mm: mmv(n.absX ?? 0), length_mm: mmv(n.length ?? num(n, 'length')) }
    if (type === 'NoseCone' || type === 'Transition') {
      row.od_mm = mmv(2 * num(n, 'aftRadius')); if (type === 'Transition') row.fore_od_mm = mmv(2 * num(n, 'foreRadius'))
      row.thickness_mm = n.properties.find((q) => q.name === 'filled')?.value ? 0 : mmv(num(n, 'thickness'))
      row.shape = String(n.properties.find((q) => q.name === 'shapeType')?.value ?? '').toLowerCase(); row.param = num(n, 'shapeParameter')
    } else if (type.endsWith('FinSet') && type !== 'TubeFinSet') {
      if (seen.has(n.id)) continue
      seen.add(n.id)
      row.count = num(n, 'finCount', 1); row.rotation_deg = Number(((num(n, 'baseRotation') * 180) / Math.PI).toFixed(4)); row.thickness_mm = mmv(num(n, 'thickness'))
      const g = n.geometry?.points ?? []
      if (type === 'TrapezoidFinSet') { row.root_chord_mm = mmv(num(n, 'rootChord')); row.tip_chord_mm = mmv(num(n, 'tipChord')); row.span_mm = mmv(num(n, 'height')); row.sweep_mm = mmv(num(n, 'sweep')) } else { row.root_chord_mm = mmv(n.length); row.span_mm = mmv(Math.max(0, ...g.map((q) => q[1]))) }
    } else if (type === 'RailButton') {
      row.od_mm = mmv(num(n, 'outerDiameter')); row.id_mm = mmv(num(n, 'innerDiameter')); row.length_mm = mmv(num(n, 'totalHeight'))
    } else {
      const ro = num(n, 'outerRadius', num(n, 'radius', n.geometry?.radius ?? 0))
      row.od_mm = mmv(2 * ro)
      const ri = num(n, 'innerRadius')
      if (ri > 0) { row.id_mm = mmv(2 * ri); row.thickness_mm = mmv(ro - ri) }
    }
    row.mass_g = mmv(num(n, 'mass') ) // mass is kg: x1000 = grams
    rows.push(row)
  }
  return rows
}

function csvText(rows) {
  const cols = []
  for (const r of rows) for (const k of Object.keys(r)) if (!cols.includes(k)) cols.push(k)
  const esc = (v) => { const s = v === undefined || v === null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
  return [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\r\n') + '\r\n'
}

/**
 * options:
 *   format   'step' (default) | 'stl' | 'stl-parts' | 'dxf' | 'svg' | 'csv'
 *   axis     direction in the CAD file that points from the nose tip to the tail: '+X' (default) '-X' '+Y' '-Y' '+Z' '-Z'
 *   structure 'assembly' (default) | 'flat'   (STEP only)
 *   smooth   B-spline nose cones (default true); false = faceted cones
 *   internals include parachutes, shock cords and mass components (default true)
 *   instances 'all' (default) | 'first'
 *   stepUnit  STEP only: length unit declared in the file, 'mm' (default) | 'in' | 'm'
 *   baseName file name without extension
 */
export function exportCad(tree, options = {}) {
  const format = options.format ?? 'step'
  if (!EXPORT_FORMATS[format]) throw new Error(`Unknown export format '${format}' (use ${Object.keys(EXPORT_FORMATS).join(', ')})`)
  const axis = options.axis ?? '+X'
  const M = axisRotation(axis)
  const built = buildParts(tree, options)
  const warnings = []
  const parts = built.parts.map((p) => {
    const q = { ...p, solid: rotateSolid(p.solid, M) }
    Object.defineProperty(q, 'node', { value: p.node, enumerable: false })
    return q
  })
  const base = fileSafe(options.baseName ?? built.rocketName)
  const out = { format, axis, units: format === 'step' && options.stepUnit ? options.stepUnit : 'mm', rocketName: built.rocketName, files: [], skipped: built.skipped, warnings, parts: [] }
  for (const p of parts) out.parts.push({ name: p.name, type: p.type, prefix: p.prefix, componentId: p.componentId, componentName: p.componentName })
  for (const s of built.skipped) warnings.push(`${s.name} (${s.type}) was not exported: ${s.reason}`)
  if (!parts.length) warnings.push('The design has no components with solid geometry to export.')
  const dup = new Map()
  for (const p of parts) dup.set(p.name, (dup.get(p.name) ?? 0) + 1)
  const dups = [...dup].filter(([, c]) => c > 1).map(([n]) => n)
  if (dups.length) warnings.push(`Several parts share a name (${dups.slice(0, 3).join(', ')}${dups.length > 3 ? ', ...' : ''}); that is fine for re-import, but rename them in CAD if you need unique names.`)

  if (format === 'step') {
    const text = writeStep(
      parts.map((p) => ({ name: p.name, solid: p.solid, color: p.color, description: 'OPRocket ' + JSON.stringify(Object.fromEntries(Object.entries(p.meta).filter(([, v]) => v !== undefined))) })),
      {
        rocketName: built.rocketName, structure: options.structure, lengthUnit: options.stepUnit, fileName: `${base}.step`, timestamp: options.timestamp,
        note: `OPRocket export. Units: ${{ in: 'inches', m: 'metres' }[options.stepUnit] ?? 'millimetres'}. Rocket axis: nose-to-tail along ${axis}, nose tip at the origin.`
      }
    )
    out.files.push({ name: `${base}.step`, mime: EXPORT_FORMATS.step.mime, text })
  } else if (format === 'stl' || format === 'stl-parts') {
    const solids = parts.map((p) => ({ name: p.name, tris: tessellate(p.solid, { segments: options.segments }) }))
    if (format === 'stl') out.files.push({ name: `${base}.stl`, mime: 'model/stl', text: stlAscii(solids) })
    else {
      const used = new Map()
      for (const s of solids) {
        let fn = fileSafe(s.name)
        const c = used.get(fn) ?? 0
        used.set(fn, c + 1)
        if (c) fn += `-${c + 1}`
        out.files.push({ name: `${fn}.stl`, mime: 'model/stl', bytes: stlBinary(s.tris, s.name) })
      }
    }
  } else if (format === 'dxf' || format === 'svg') {
    const items = []
    const seen = new Set()
    for (const p of built.parts) {
      if (seen.has(p.componentId)) continue
      if (p.solid.kind === 'extrude') {
        seen.add(p.componentId)
        items.push({ name: p.name.replace(/\[.*$/, ''), outline: p.solid.outline })
      } else if (['CenteringRing', 'Bulkhead', 'EngineBlock'].includes(p.type)) {
        seen.add(p.componentId)
        const rs = []
        for (const g of p.solid.loop) for (const q of g.t === 'line' ? [g.a, g.b] : g.pts) rs.push(q[1])
        const ro = Math.max(...rs), ri = Math.min(...rs.filter((r) => r > 1e-9))
        items.push({ name: p.name.replace(/\[.*$/, ''), circles: ri > 0 && ri < ro - 1e-9 ? [{ r: ro }, { r: ri }] : [{ r: ro }] })
      }
    }
    if (!items.length) warnings.push('There are no fins, centering rings, bulkheads or engine blocks to lay out flat.')
    out.files.push({ name: `${base}-profiles.${format}`, mime: EXPORT_FORMATS[format].mime, text: format === 'dxf' ? writeDxf(items) : writeSvg(items) })
  } else if (format === 'csv') {
    out.files.push({ name: `${base}-parts.csv`, mime: 'text/csv', text: csvText(tableRows(parts)) })
  }
  return out
}
