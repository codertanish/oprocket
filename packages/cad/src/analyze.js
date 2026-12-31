// Turn parts read from a CAD file (STEP shapes or a parts table) into an import PLAN: for every part which OpenRocket
// component it becomes, with which properties, where it sits, and everything that could not be understood.
// The plan is plain JSON (shown in the import dialog, returned by the MCP tool) and is executed by build.js.

import { axisRotation, deg, m3, rad, v3, wrapPi, bboxOf } from './geom.js'
import { PREFIXES, hintValue, parsePartName } from './naming.js'
import { extents, finParameters, measureFin, measureRailButton, measureTube, measureTurnedBody } from './measure.js'
import { readStep } from './step-read.js'
import { SHAPE_INFO } from './shapes.js'

const TWO_PI = Math.PI * 2
const mm = (v) => `${(v * 1000).toFixed(v * 1000 >= 100 ? 0 : 1)} mm`
const entryOf = (prefix) => PREFIXES.find((p) => p.prefix === prefix)

/** Component types that, per OpenRocket, may be the parent of each type (in order of preference). */
export const HOST_TYPES = {
  InnerTube: ['BodyTube', 'TubeCoupler', 'InnerTube'],
  TubeCoupler: ['BodyTube', 'NoseCone', 'Transition', 'TubeCoupler', 'InnerTube'],
  CenteringRing: ['BodyTube', 'InnerTube', 'TubeCoupler', 'Transition', 'NoseCone'],
  Bulkhead: ['BodyTube', 'TubeCoupler', 'NoseCone', 'Transition', 'InnerTube'],
  EngineBlock: ['InnerTube', 'BodyTube', 'TubeCoupler'],
  MassComponent: ['BodyTube', 'NoseCone', 'Transition', 'InnerTube', 'TubeCoupler'],
  Parachute: ['BodyTube', 'TubeCoupler', 'NoseCone', 'Transition'],
  ShockCord: ['BodyTube', 'TubeCoupler', 'NoseCone', 'Transition'],
  LaunchLug: ['BodyTube', 'Transition'],
  RailButton: ['BodyTube', 'Transition'],
  TrapezoidFinSet: ['BodyTube', 'Transition', 'NoseCone'],
  FreeformFinSet: ['BodyTube', 'Transition', 'NoseCone'],
  TubeFinSet: ['BodyTube', 'Transition']
}
const STAGE_LEVEL = new Set(['NoseCone', 'BodyTube', 'Transition'])
const TUBE_LEVEL = new Set(['InnerTube', 'TubeCoupler'])

// ------------------------------------------------------------------------------------ geometry normalisation

/** Detect which CAD axis is the rocket axis and which way the nose points. Returns { axis: '+X'.., detected: bool, notes[] } */
export function detectAxis(items) {
  const notes = []
  const body = items.filter((p) => ['NC', 'BT', 'TR', 'IT', 'TC'].includes(p.prefix))
  const pool = body.length ? body : items
  const votes = [0, 0, 0]
  for (const p of pool) for (const f of p.shape.faces) {
    if (!f.z || !['cylinder', 'cone', 'revolution', 'torus', 'sphere'].includes(f.kind)) continue
    const k = f.z.map(Math.abs).indexOf(Math.max(...f.z.map(Math.abs)))
    if (Math.abs(f.z[k]) > 0.999) votes[k]++
  }
  let k
  if (votes.some((v) => v > 0)) k = votes.indexOf(Math.max(...votes))
  else {
    const ext = [0, 0, 0]
    for (const p of pool) for (let i = 0; i < 3; i++) ext[i] += p.shape.bbox.max[i] - p.shape.bbox.min[i]
    k = ext.indexOf(Math.max(...ext))
    notes.push('The rocket axis was guessed from the longest direction of the parts (no round faces found).')
  }
  const centre = (p) => (p.shape.bbox.min[k] + p.shape.bbox.max[k]) / 2
  const noses = items.filter((p) => p.prefix === 'NC')
  const others = pool.filter((p) => p.prefix !== 'NC')
  let sign = 1
  if (noses.length && others.length) {
    const cn = noses.reduce((s, p) => s + centre(p), 0) / noses.length
    const co = others.reduce((s, p) => s + centre(p), 0) / others.length
    sign = co >= cn ? 1 : -1
  } else notes.push('No nose cone (NC_) found to tell which end is the nose: assuming the nose is at the lower coordinate.')
  return { axis: `${sign > 0 ? '+' : '-'}${'XYZ'[k]}`, notes }
}

/** Move a shape from the CAD frame into the rocket frame: p_rocket = Rt (p_cad - o) - (xShift, 0, 0). */
function toRocketFrame(shape, Rt, o, xShift) {
  const tp = (p) => { const q = m3.apply(Rt, v3.sub(p, o)); q[0] -= xShift; return q }
  const td = (d) => m3.apply(Rt, d)
  const { min, max } = shape.bbox
  const corners = []
  for (const x of [min[0], max[0]]) for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]]) corners.push(tp([x, y, z]))
  return {
    points: shape.points.map(tp),
    bbox: bboxOf(corners),
    faces: shape.faces.map((f) => ({
      ...f,
      ...(f.o ? { o: tp(f.o) } : {}),
      ...(f.z ? { z: td(f.z) } : {}),
      ...(f.normal ? { normal: td(f.normal) } : {}),
      loops: f.loops.map((l) => ({ outer: l.outer, pts: l.pts.map(tp) }))
    }))
  }
}

// ------------------------------------------------------------------------------------ guessing

/** A suggestion for a part that has no (recognised) prefix. */
export function guessPrefix(shape) {
  const e = extents(shape)
  const maxW = Math.max(e.wy, e.wz), minW = Math.min(e.wy, e.wz)
  const round = Math.abs(e.wy - e.wz) <= 0.05 * maxW + 1e-6
  const off = Math.hypot(e.cy, e.cz)
  const dims = [e.length, e.wy, e.wz].sort((a, b) => a - b)
  if (round && off <= 0.2 * maxW + 1e-4) {
    const t = measureTube(shape)
    const apex = shape.points.some((p) => Math.hypot(p[1] - e.cy, p[2] - e.cz) < 1e-6 && (Math.abs(p[0] - e.x0) < 1e-6 || Math.abs(p[0] - e.x1) < 1e-6))
    const hasCurved = shape.faces.some((f) => ['revolution', 'bspline', 'cone', 'torus', 'sphere'].includes(f.kind))
    if (apex && hasCurved) return { prefix: 'NC', why: 'pointed, turned shape' }
    if (hasCurved) return { prefix: 'TR', why: 'turned shape with different end diameters' }
    if (e.length < 0.4 * maxW) return t.Ri > 0 ? { prefix: 'CR', why: 'short ring' } : { prefix: 'BH', why: 'solid disc' }
    if (t.Ri > 0) return { prefix: 'BT', why: 'long hollow tube' }
    return { prefix: 'MASS', why: 'solid cylinder' }
  }
  if (dims[0] < 0.2 * dims[1] && shape.faces.some((f) => f.kind === 'plane')) return { prefix: 'FIN', why: 'thin flat plate' }
  return { prefix: 'MASS', why: 'compact solid' }
}

// ------------------------------------------------------------------------------------ measuring one part

const MASS_LIKE = new Set(['MASS', 'PC', 'SC'])

/**
 * Measure a part for a prefix. `ctx` = { axisOffset: [y, z], rootRadiusAt(x) -> radius of the body at x | null }.
 * Returns { ok, type, front, length, R, Ri, ... , warnings[] } (see buildProps for the used fields)
 */
export function measurePart(prefix, shape, hints, ctx) {
  const warnings = []
  const herr = []
  const H = (k) => hintValue(hints, k, herr)
  const e = extents(shape)
  const m = { prefix, warnings, front: e.x0, length: e.length, off: Math.hypot(e.cy - ctx.axisOffset[0], e.cz - ctx.axisOffset[1]), offAngle: Math.atan2(e.cz - ctx.axisOffset[1], e.cy - ctx.axisOffset[0]) }
  const roundCheck = (t) => { if (!t.round) warnings.push(`its cross-section is not round (${mm(e.wy)} x ${mm(e.wz)}); using the larger size`) }

  switch (prefix) {
    case 'NC': case 'TR': {
      m.type = prefix === 'NC' ? 'NoseCone' : 'Transition'
      const b = measureTurnedBody(shape, prefix === 'NC' ? 'nose' : 'transition')
      roundCheck({ round: Math.abs(e.wy - e.wz) <= 0.03 * Math.max(e.wy, e.wz) + 1e-6 })
      Object.assign(m, { front: b.x0, length: b.length, foreR: b.foreR, aftR: b.aftR, shape: b.shape, param: b.param, clipped: b.clipped, thickness: b.thickness, filled: b.filled, aftShoulder: b.aftShoulder, foreShoulder: b.foreShoulder, rms: b.rms })
      if (b.fallback) warnings.push('no curved surface found: treated as a solid cone')
      else if (b.rms > 2e-4 && !hints.shape) warnings.push(`the profile matches OpenRocket's ${String(b.shape).toLowerCase()} shape only to within ${(b.rms * 1000).toFixed(2)} mm: if that is not the shape you meant, add [shape=...] to the name`)
      break
    }
    case 'BT': case 'IT': case 'TC': case 'CR': case 'BH': case 'EB': case 'LL': case 'TF': {
      m.type = { BT: 'BodyTube', IT: 'InnerTube', TC: 'TubeCoupler', CR: 'CenteringRing', BH: 'Bulkhead', EB: 'EngineBlock', LL: 'LaunchLug', TF: 'TubeFinSet' }[prefix]
      const t = measureTube(shape)
      roundCheck(t)
      Object.assign(m, { R: t.R, Ri: prefix === 'BH' ? 0 : t.Ri, off: Math.hypot(t.cy - ctx.axisOffset[0], t.cz - ctx.axisOffset[1]), offAngle: Math.atan2(t.cz - ctx.axisOffset[1], t.cy - ctx.axisOffset[0]) })
      break
    }
    case 'MASS': case 'PC': case 'SC': {
      m.type = { MASS: 'MassComponent', PC: 'Parachute', SC: 'ShockCord' }[prefix]
      m.R = Math.sqrt(Math.max(e.wy * e.wz, 1e-12)) / 2
      break
    }
    case 'RB': {
      m.type = 'RailButton'
      const r = measureRailButton(shape, ctx.axisOffset)
      if (!r.ok) { m.ok = false; m.reason = 'could not measure the button'; return m }
      Object.assign(m, { front: r.x, length: 0, outerD: r.outerD, innerD: r.innerD, total: r.total, base: r.base, flange: r.flange, angle: r.angle })
      break
    }
    case 'FIN': {
      const f = measureFin(shape, ctx.axisOffset)
      if (!f.ok) { m.ok = false; m.reason = f.reason; return m }
      const xm = (f.outline.reduce((a, p) => Math.min(a, p[0]), Infinity) + f.outline.reduce((a, p) => Math.max(a, p[0]), -Infinity)) / 2
      const rootR = ctx.rootRadiusAt(xm)
      const vmin = Math.min(...f.outline.map((p) => p[1]))
      const rootRadius = H('od') !== undefined ? H('od') / 2 : rootR ?? vmin
      if (rootR === null && H('od') === undefined) warnings.push('no body tube under this fin: the fin root is taken at its lowest point')
      const fp = finParameters(f.outline, rootRadius, hints.shape ? hints.shape.toLowerCase().replace('elliptical', 'freeform') : undefined)
      if (!fp.ok) { m.ok = false; m.reason = fp.reason; return m }
      Object.assign(m, { type: hints.shape?.toLowerCase() === 'freeform' || fp.type === 'FreeformFinSet' ? 'FreeformFinSet' : 'TrapezoidFinSet', front: fp.x0, length: fp.rootChord, fin: fp, angle: f.angle, thickness: f.thickness, rootRadius })
      break
    }
    default:
      m.ok = false; m.reason = `no rules for prefix ${prefix}`; return m
  }
  m.ok = true
  // hint overrides (all in SI)
  const x = H('x'); if (x !== undefined) m.front = x
  const len = H('length'); if (len !== undefined) m.length = len
  const od = H('od'); if (od !== undefined && m.type !== 'RailButton' && !m.fin) { if (m.aftR !== undefined) m.aftR = od / 2; else m.R = od / 2 }
  const fod = H('fore_od'); if (fod !== undefined && m.foreR !== undefined) m.foreR = fod / 2
  const id = H('id'); if (id !== undefined && m.R !== undefined) m.Ri = id / 2
  const th = H('thickness'); if (th !== undefined) { if (m.fin) m.thickness = th; else if (m.R !== undefined) m.Ri = Math.max(0, m.R - th); else { m.thickness = th; m.filled = th <= 0 } }
  const filled = H('filled'); if (filled !== undefined) { m.filled = filled; if (m.R !== undefined && filled) m.Ri = 0 }
  if (hints.shape && m.shape !== undefined) {
    const up = hints.shape.toUpperCase().replace('POWERSERIES', 'POWER').replace('PARABOLICSERIES', 'PARABOLIC').replace('HAACKSERIES', 'HAACK')
    if (SHAPE_INFO[up]) { m.shape = up; m.param = SHAPE_INFO[up].def; m.clipped = SHAPE_INFO[up].clippable && m.type === 'Transition' } else warnings.push(`unknown shape '${hints.shape}'`)
  }
  const prm = H('param'); if (prm !== undefined && m.shape !== undefined) m.param = prm
  const rot = H('rotation'); if (rot !== undefined) m.angle = rot
  m.hintErrors = herr
  return m
}

// ------------------------------------------------------------------------------------ properties for the engine

const AUTO_OUTER = new Set(['BodyTube', 'TubeCoupler', 'CenteringRing', 'EngineBlock', 'Bulkhead', 'TubeFinSet'])
const HAS_RADIAL = new Set(['InnerTube', 'TubeCoupler', 'CenteringRing', 'Bulkhead', 'EngineBlock', 'MassComponent', 'Parachute', 'ShockCord'])
const clampPos = (v) => (Number.isFinite(v) ? v : 0)

/** OpenRocket property map (SI) for a measured part. Position (axialMethod/offset) is added by the planner. */
export function buildProps(m, hints, label) {
  const p = {}
  if (label) p.name = label
  const herr = []
  const mass = hintValue(hints, 'mass', herr)
  switch (m.type) {
    case 'NoseCone': case 'Transition': {
      p.length = m.length
      if (m.type === 'Transition') { Object.assign(p, { foreRadiusAutomatic: false, aftRadiusAutomatic: false, foreRadius: m.foreR, aftRadius: m.aftR }) } else {
        p.aftRadiusAutomatic = false; p.aftRadius = m.aftR
        if (m.foreR > 1e-6) { p.foreRadiusAutomatic = false; p.foreRadius = m.foreR }
      }
      p.shapeType = m.shape
      if (SHAPE_INFO[m.shape]?.param) p.shapeParameter = Math.min(SHAPE_INFO[m.shape].max, Math.max(SHAPE_INFO[m.shape].min, m.param))
      if (m.type === 'Transition' && SHAPE_INFO[m.shape]?.clippable) p.clipped = !!m.clipped
      p.filled = !!m.filled
      if (!m.filled && m.thickness > 0) p.thickness = m.thickness
      const sh = (pre, s) => {
        if (!s) return
        p[pre + 'ShoulderRadius'] = s.r; p[pre + 'ShoulderLength'] = s.len; p[pre + 'ShoulderThickness'] = Math.min(s.t, s.r); p[pre + 'ShoulderCapped'] = !!s.capped
      }
      sh('aft', m.aftShoulder)
      if (m.type === 'Transition') sh('fore', m.foreShoulder)
      break
    }
    case 'BodyTube': {
      p.length = m.length; p.outerRadiusAutomatic = false; p.outerRadius = m.R
      if (m.Ri > 1e-9 && m.Ri < m.R - 1e-9) { p.filled = false; p.thickness = m.R - m.Ri } else p.filled = true
      if (hints.mount !== undefined && hintValue(hints, 'mount')) p.motorMount = true
      break
    }
    case 'InnerTube': case 'TubeCoupler': case 'CenteringRing': case 'Bulkhead': case 'EngineBlock': case 'LaunchLug': case 'TubeFinSet': {
      p.length = m.length
      if (AUTO_OUTER.has(m.type)) p.outerRadiusAutomatic = false
      if (m.type === 'CenteringRing') p.innerRadiusAutomatic = false
      p.outerRadius = m.R
      const ri = m.Ri > 1e-9 && m.Ri < m.R ? m.Ri : 0
      // OpenRocket's launch lug moves its outer radius when the inner radius is set, so it takes the wall thickness instead
      if (m.type === 'LaunchLug') p.thickness = m.R - ri
      else p.innerRadius = ri
      if (m.type === 'InnerTube' && hints.mount !== undefined && hintValue(hints, 'mount')) p.motorMount = true
      break
    }
    case 'MassComponent': case 'Parachute': case 'ShockCord': {
      p.length = m.length; p.radiusAutomatic = false; p.radius = m.R
      break
    }
    case 'RailButton': {
      Object.assign(p, { outerDiameter: m.outerD, innerDiameter: Math.min(m.innerD, m.outerD), totalHeight: m.total })
      if (m.base > 0 || m.flange > 0) { p.baseHeight = m.base; p.flangeHeight = m.flange }
      break
    }
    case 'TrapezoidFinSet': {
      const f = m.fin
      Object.assign(p, { rootChord: f.rootChord, tipChord: f.tipChord, sweep: f.sweep, height: f.height, thickness: m.thickness })
      break
    }
    case 'FreeformFinSet': p.thickness = m.thickness; break
    default: break
  }
  if (m.fin?.tab) Object.assign(p, { tabHeight: m.fin.tab.height, tabLength: m.fin.tab.length, tabOffsetMethod: 'TOP', tabOffset: m.fin.tab.offset })
  if (mass !== undefined) {
    if (m.type === 'MassComponent') p.componentMass = mass
    else { p.massOverridden = true; p.overrideMass = mass }
  }
  const material = hints.material
  const colour = hints.color
  return { props: p, material, color: colour && /^#?[0-9a-f]{6}$/i.test(colour) ? '#' + colour.replace('#', '') : undefined, hintErrors: herr }
}

function summarise(m) {
  const where = `at ${mm(m.front)}`
  switch (m.type) {
    case 'NoseCone': return `${m.shape.toLowerCase()} nose, Ø${mm(2 * m.aftR)} × ${mm(m.length)}${m.filled ? ', solid' : `, wall ${mm(m.thickness)}`}${m.aftShoulder ? `, shoulder ${mm(m.aftShoulder.len)}` : ''}, ${where}`
    case 'Transition': return `${m.shape.toLowerCase()} transition Ø${mm(2 * m.foreR)} → Ø${mm(2 * m.aftR)} × ${mm(m.length)}, ${where}`
    case 'BodyTube': case 'InnerTube': case 'TubeCoupler': case 'TubeFinSet': return `Ø${mm(2 * m.R)} × ${mm(m.length)}${m.Ri > 0 ? `, wall ${mm(m.R - m.Ri)}` : ', solid'}, ${where}`
    case 'CenteringRing': case 'EngineBlock': case 'Bulkhead': case 'LaunchLug': return `Ø${mm(2 * m.R)}${m.Ri > 0 ? ` / bore Ø${mm(2 * m.Ri)}` : ''} × ${mm(m.length)}, ${where}`
    case 'MassComponent': case 'Parachute': case 'ShockCord': return `cylinder Ø${mm(2 * m.R)} × ${mm(m.length)}, ${where}`
    case 'RailButton': return `button Ø${mm(m.outerD)} × ${mm(m.total)}, ${where}`
    case 'TrapezoidFinSet': return `root ${mm(m.fin.rootChord)}, tip ${mm(m.fin.tipChord)}, span ${mm(m.fin.height)}, sweep ${mm(m.fin.sweep)}, ${mm(m.thickness)} thick, ${where}`
    case 'FreeformFinSet': return `freeform outline (${m.fin.points.length} points), root ${mm(m.fin.rootChord)}, span ${mm(m.fin.height)}, ${mm(m.thickness)} thick, ${where}`
    default: return ''
  }
}

// ------------------------------------------------------------------------------------ the planner

/**
 * Shared back half: measured candidates -> plan (stages, order, parents, offsets, warnings).
 * cands: [{ key, name, prefix, label, status, include, m (measured) | null, hints, messages[], build: {props, material, color}, group? }]
 */
export function assemblePlan(cands, base) {
  const warnings = [...(base.warnings ?? [])]
  const parts = cands.map((c) => ({ ...c }))
  const live = parts.filter((p) => p.include && p.m?.ok)

  // fin groups: same label + same prefix + same place = the fins of one set (a new set starts when n restarts, count is reached or the fin sits elsewhere)
  const finGroups = new Map()
  const finLists = new Map()
  for (const p of live) if (p.m.fin || p.m.type === 'TubeFinSet') {
    const k = p.label.toLowerCase() + '|' + p.prefix
    const lists = finLists.get(k) ?? []
    finLists.set(k, lists)
    const last = lists[lists.length - 1]
    const nHint = hintValue(p.hints, 'n')
    const cHint = hintValue(last?.[0]?.hints ?? {}, 'count')
    const lastN = last ? hintValue(last[last.length - 1].hints, 'n') : undefined
    const fresh = !last
      || (nHint !== undefined && lastN !== undefined && nHint <= lastN)
      || (cHint !== undefined && last.length >= cHint)
      || Math.abs(last[0].m.front - p.m.front) > 2e-3
    if (fresh) lists.push([p]); else last.push(p)
  }
  for (const [k, lists] of finLists) lists.forEach((l, i) => finGroups.set(`${k}#${i}`, l))
  for (const grp of finGroups.values()) {
    const nOf = (p) => hintValue(p.hints, 'n') ?? Infinity
    grp.sort((a, b) => nOf(a) - nOf(b))
    const lead = grp[0]
    const hinted = hintValue(lead.hints, 'count')
    const count = hinted ?? (grp.length > 1 ? grp.length : 1)
    lead.fins = { count, angle: wrapPi((lead.m.angle ?? lead.m.offAngle ?? 0) - (Number.isFinite(nOf(lead)) ? ((nOf(lead) - 1) * TWO_PI) / count : 0)), members: grp.length }
    for (const other of grp.slice(1)) { other.include = false; other.status = 'merged'; other.messages = [...(other.messages ?? []), `counted as fin ${grp.indexOf(other) + 1} of "${lead.name}"`] }
    if (grp.length > 1 && hinted !== undefined && hinted !== grp.length && grp.length < hinted) lead.messages.push(`${grp.length} fin part(s) found for count=${hinted}: the first defines the shape`)
  }
  // pods and strap-on boosters: stage-level bodies whose axis is beside the rocket axis are not reconstructed
  const onAxisBodies = parts.filter((p) => p.include && p.m?.ok && STAGE_LEVEL.has(p.m.type) && !(p.offAxis > 5e-4))
  const mainR = Math.max(0, ...onAxisBodies.map((p) => Math.max(p.m.R ?? 0, p.m.foreR ?? 0, p.m.aftR ?? 0)))
  const beside = (p, why) => {
    p.include = false; p.status = 'ignored'
    p.messages = [...(p.messages ?? []), `${why}: pods and strap-on boosters are not reconstructed (move the part onto the rocket axis in CAD, or add a pod set in OpenRocket afterwards)`]
  }
  if (onAxisBodies.length) {
    for (const p of parts) {
      if (!p.include || !p.m?.ok) continue
      if (STAGE_LEVEL.has(p.m.type) && p.offAxis > 5e-4) beside(p, `its axis is ${mm(p.offAxis)} beside the rocket axis`)
      else if ((p.m.type === 'InnerTube' || p.m.type === 'CenteringRing' || p.m.type === 'EngineBlock' || p.m.type === 'TubeCoupler' || p.m.type === 'Bulkhead') && (p.m.off ?? 0) + (p.m.R ?? 0) > mainR + 1e-3) beside(p, 'it lies outside the main body')
    }
  }
  const active = parts.filter((p) => p.include && p.m?.ok)

  // stage-level body parts
  const stageOf = (p) => hintValue(p.hints, 'stage') ?? 1
  const bodyParts = active.filter((p) => STAGE_LEVEL.has(p.m.type))
  const stages = [...new Set(bodyParts.map(stageOf))].sort((a, b) => a - b)
  for (const st of stages) {
    const list = bodyParts.filter((p) => stageOf(p) === st).sort((a, b) => a.m.front - b.m.front)
    list.forEach((p, i) => { p.stage = st; p.stackIndex = i })
  }
  const stackOrder = bodyParts.slice().sort((a, b) => stageOf(a) - stageOf(b) || a.m.front - b.m.front)
  for (let i = 1; i < stackOrder.length; i++) {
    const a = stackOrder[i - 1], b = stackOrder[i]
    const gap = b.m.front - (a.m.front + a.m.length)
    if (Math.abs(gap) > 5e-4) {
      b.messages.push(`${gap > 0 ? 'gap' : 'overlap'} of ${mm(Math.abs(gap))} after "${a.name}": OpenRocket stacks body parts end to end, so this part moves to the end of the previous one`)
    }
  }
  const frontOf = new Map() // key -> front x used for offsets (stacked position for body parts)
  let cursor = 0
  for (const p of stackOrder) { frontOf.set(p.key, cursor); p.placedFront = cursor; cursor += p.m.length }
  const rocketLength = cursor

  // hosts for everything else
  const hosts = active.filter((p) => STAGE_LEVEL.has(p.m.type) || TUBE_LEVEL.has(p.m.type))
  const hostFront = (h) => (STAGE_LEVEL.has(h.m.type) ? h.placedFront : h.m.front)
  const hostEnd = (h) => hostFront(h) + h.m.length
  const innerR = (h) => (h.m.type === 'NoseCone' || h.m.type === 'Transition' ? Math.max(h.m.foreR ?? 0, h.m.aftR ?? 0) : h.m.Ri > 0 ? h.m.Ri : h.m.R)
  const byLabel = (txt) => { const t = txt.toLowerCase(); return hosts.find((h) => h.label.toLowerCase() === t || h.name.toLowerCase() === t || h.clean?.toLowerCase() === t) }
  // part x positions are compared in the CAD frame (original fronts) for containment, offsets use the stacked front of body hosts
  for (const p of active) {
    if (STAGE_LEVEL.has(p.m.type)) { p.parentKey = null; p.offset = 0; continue }
    const allowed = HOST_TYPES[p.m.type] ?? ['BodyTube']
    const ref = p.m.fin ? p.m.front + p.m.length / 2 : p.m.length > 0 ? p.m.front + p.m.length / 2 : p.m.front
    const outerExt = (p.m.R ?? 0) + (p.m.off ?? 0)
    // body hosts keep the CAD position for the containment test
    const cadFront = (h) => h.m.front, cadEnd = (h) => h.m.front + h.m.length
    let cands2 = hosts.filter((h) => allowed.includes(h.m.type) && h !== p)
    const hinted = hintValue(p.hints, 'parent') !== undefined ? byLabel(String(p.hints.parent)) : undefined
    let host = null
    if (hinted && cands2.includes(hinted)) host = hinted
    else {
      if (hinted) p.messages.push(`parent=${p.hints.parent} cannot hold a ${p.m.type}; choosing automatically`)
      const containing = cands2.filter((h) => ref >= cadFront(h) - 1e-4 && ref <= cadEnd(h) + 1e-4)
      let pool = containing.length ? containing : []
      if (!pool.length) {
        // fins and lugs may hang past the end of their tube: take the host with the largest axial overlap
        const a0 = p.m.front, a1 = p.m.front + Math.max(p.m.length, 1e-6)
        const ov = cands2.map((h) => ({ h, o: Math.min(a1, cadEnd(h)) - Math.max(a0, cadFront(h)) })).filter((x) => x.o > 0).sort((x, y) => y.o - x.o)
        if (ov.length) pool = [ov[0].h]
      }
      if (!pool.length && cands2.length) {
        pool = [cands2.slice().sort((a, b) => Math.abs(ref - (cadFront(a) + cadEnd(a)) / 2) - Math.abs(ref - (cadFront(b) + cadEnd(b)) / 2))[0]]
        p.messages.push('lies outside every body part: attached to the nearest one')
      }
      const external = ['LaunchLug', 'RailButton', 'TrapezoidFinSet', 'FreeformFinSet', 'TubeFinSet'].includes(p.m.type)
      if (external) pool = pool.filter((h) => STAGE_LEVEL.has(h.m.type)).sort((a, b) => (a.m.type === 'BodyTube' ? 0 : 1) - (b.m.type === 'BodyTube' ? 0 : 1)) || pool
      else {
        // smallest bore that still contains the part
        const fits = pool.filter((h) => innerR(h) + 1e-4 >= outerExt && (STAGE_LEVEL.has(h.m.type) || h.m.type === 'InnerTube' || h.m.type === 'TubeCoupler'))
        pool = (fits.length ? fits : pool).slice().sort((a, b) => innerR(a) - innerR(b))
      }
      host = pool[0] ?? null
    }
    if (!host) { p.include = false; p.status = 'skipped'; p.messages.push(`no body part to put this ${p.m.type} in (add NC_/BT_/TR_ parts)`); continue }
    p.parentKey = host.key
    p.hostChoices = [host.key, ...cands2.filter((h) => h !== host).map((h) => h.key)]
    p.offset = p.m.front - cadFront(host) // CAD distance from the host's front
    // positions of body hosts are re-stacked, so keep the relative position inside the host
    if (host.m.type === 'NoseCone' || host.m.type === 'BodyTube' || host.m.type === 'Transition') p.offset = p.m.front - cadFront(host)
    if (p.offset < -1e-4 && !p.m.fin) p.messages.push(`starts ${mm(-p.offset)} before the front of "${host.name}"`)
  }
  const kept = parts.filter((p) => p.include && p.m?.ok)
  return { parts, warnings, rocketLength, stages: stages.length ? stages : [1], kept: kept.length }
}

// ------------------------------------------------------------------------------------ STEP -> plan

/**
 * options: { axis: 'auto' | '+X'.., origin: 'auto' | 'file', unmatched: 'skip' | 'mass', useGuesses: bool,
 *            typeOverrides: { [key]: PREFIX | 'IGNORE' }, units: 'auto' | 'mm' | 'in' | 'm' | 'cm' | 'ft' }
 */
// the import dialog re-runs the analysis on every option change: parsing the file again each time would make it sluggish
let lastRead = null
function readStepCached(text) {
  if (lastRead?.text !== text) lastRead = { text, rd: readStep(text) }
  return lastRead.rd
}

export function planFromStep(text, options = {}) {
  const rd = readStepCached(text)
  const warnings = [...rd.warnings]
  let scale = 1
  const u = String(options.units ?? 'auto').toLowerCase()
  if (u !== 'auto') {
    const f = { mm: 0.001, cm: 0.01, m: 1, in: 0.0254, ft: 0.3048 }[u]
    if (!f) throw new Error(`Unknown units '${options.units}' (use mm, cm, m, in, ft or auto)`)
    scale = f / rd.unit.scale
  }
  if (rd.unit.assumed) warnings.push('The file does not state its length unit: millimetres assumed (set the units option to change that).')
  const items = rd.parts.map((p, i) => {
    const sh = scale === 1 ? p.shape : scaleShape(p.shape, scale)
    const parsed = parsePartName(p.name || p.solidName || `Part ${i + 1}`)
    return { ...p, shape: sh, parsed, prefix: parsed.prefix, key: `p${i + 1}` }
  })
  // type overrides chosen in the dialog
  for (const it of items) {
    const o = options.typeOverrides?.[it.key]
    if (o) { it.prefix = o; it.overridden = true }
  }
  // axis
  const ax = options.axis && String(options.axis).toLowerCase() !== 'auto' ? { axis: String(options.axis).toUpperCase(), notes: [] } : detectAxis(items.filter((i) => i.prefix !== 'IGNORE'))
  const axisUsed = ax.axis
  const R = axisRotation(axisUsed)
  const Rt = m3.transpose(R)
  const k = 'XYZ'.indexOf(axisUsed[1])
  // transverse centre of the largest body part
  const bodyish = items.filter((i) => ['NC', 'BT', 'TR'].includes(i.prefix))
  const ref = (bodyish.length ? bodyish : items).slice().sort((a, b) => Math.max(...extent3(b.shape)) - Math.max(...extent3(a.shape)))[0]
  const o = [0, 0, 0]
  if (ref) { const c = [0, 1, 2].map((i) => (ref.shape.bbox.min[i] + ref.shape.bbox.max[i]) / 2); for (let i = 0; i < 3; i++) if (i !== k) o[i] = c[i] }
  const rocketItems = items.map((it) => ({ ...it, shape: toRocketFrame(it.shape, Rt, o, 0) }))
  let xShift = 0
  if ((options.origin ?? 'auto') !== 'file') {
    const bodies = rocketItems.filter((i) => ['NC', 'BT', 'TR'].includes(i.prefix))
    const pool = bodies.length ? bodies : rocketItems.filter((i) => i.prefix !== 'IGNORE')
    if (pool.length) xShift = Math.min(...pool.map((i) => i.shape.bbox.min[0]))
  }
  if (xShift) for (const it of rocketItems) it.shape = toRocketFrame(it.shape, m3.identity(), [0, 0, 0], xShift)

  // body radii first (fins need the radius of the tube they stand on)
  const measured = new Map()
  const ctx0 = { axisOffset: [0, 0], rootRadiusAt: () => null }
  for (const it of rocketItems) {
    if (!['NC', 'BT', 'TR'].includes(it.prefix)) continue
    const m = measurePart(it.prefix, it.shape, it.parsed.hints, ctx0)
    measured.set(it.key, m)
  }
  const bodiesM = [...measured.values()].filter((m) => m.ok)
  const rootRadiusAt = (x) => {
    for (const m of bodiesM) if (x >= m.front - 1e-4 && x <= m.front + m.length + 1e-4) { if (m.type === 'BodyTube') return m.R; if (m.type === 'Transition') return Math.max(m.foreR, m.aftR) * 0 + (m.foreR + (m.aftR - m.foreR) * ((x - m.front) / m.length)) }
    return null
  }
  const ctx = { axisOffset: [0, 0], rootRadiusAt }

  const cands = rocketItems.map((it) => {
    const parsed = it.parsed
    const messages = [...parsed.hintErrors.map((e) => `name hint: ${e}`)]
    let prefix = it.prefix
    let status = 'matched'
    let guess = null
    if (!prefix) {
      guess = guessPrefix(it.shape)
      status = 'unmatched'
      if (options.useGuesses) { prefix = guess.prefix; status = 'guessed'; messages.push(`no prefix in the name: guessed ${guess.prefix} (${guess.why})`) }
      else if (options.unmatched === 'mass') { prefix = 'MASS'; status = 'unmatched'; messages.push('no recognised prefix: imported as a mass component of the measured size') }
      else messages.push(`no recognised prefix (looks like ${guess.prefix}: ${guess.why}). Rename it ${guess.prefix}_${parsed.clean || 'Name'} or pick a type`)
    }
    const hints = { ...parsed.hints }
    const meta = parseDescription(it.description)
    if (meta?.material && hints.material === undefined) hints.material = meta.material
    if (meta?.massOverride !== undefined && hints.mass === undefined) hints.mass = `${meta.massOverride * 1000}g`
    if (meta?.color && hints.color === undefined) hints.color = meta.color
    const base = { key: it.key, name: it.name || parsed.raw, clean: parsed.clean, label: parsed.label || '', prefix: prefix ?? null, status, guess: guess ? { prefix: guess.prefix, why: guess.why } : undefined, hints, messages }
    if (prefix === 'IGNORE') return { ...base, status: 'ignored', include: false, m: null, build: null, messages: [...messages, 'marked as reference geometry'] }
    if (!prefix || (status === 'unmatched' && !(options.unmatched === 'mass'))) return { ...base, include: false, m: null, build: null }
    const m = measurePart(prefix, it.shape, hints, ctx)
    if (!m.ok) return { ...base, status: 'error', include: false, m: null, build: null, messages: [...messages, `could not measure: ${m.reason}`] }
    for (const w of m.warnings) messages.push(w)
    const built = buildProps(m, hints, parsed.label || undefined)
    for (const e of built.hintErrors) messages.push(`name hint: ${e}`)
    return { ...base, include: true, m, build: built, type: m.type, messages, offAxis: m.off > 5e-4 && !['LL', 'RB', 'FIN', 'TF'].includes(prefix) ? m.off : 0 }
  })
  const plan = assemblePlan(cands, { warnings })
  return finishPlan(plan, {
    name: rd.rootName || (rd.parts[0]?.name ?? 'Imported rocket'),
    source: { format: 'step', schema: rd.schema, unit: rd.unit.name, axis: axisUsed, axisDetected: !(options.axis && String(options.axis).toLowerCase() !== 'auto'), originShift: xShift, notes: ax.notes },
    options
  })
}

function parseDescription(d) {
  if (!d || !/^OPRocket \{/.test(d)) return null
  try { return JSON.parse(d.slice('OPRocket '.length)) } catch { return null }
}
const extent3 = (s) => [0, 1, 2].map((i) => s.bbox.max[i] - s.bbox.min[i])
function scaleShape(s, k) {
  const sp = (p) => [p[0] * k, p[1] * k, p[2] * k]
  return { points: s.points.map(sp), bbox: { min: sp(s.bbox.min), max: sp(s.bbox.max) }, faces: s.faces.map((f) => ({ ...f, ...(f.o ? { o: sp(f.o) } : {}), ...(f.r !== undefined ? { r: f.r * k } : {}), loops: f.loops.map((l) => ({ outer: l.outer, pts: l.pts.map(sp) })) })) }
}

/** Plan objects for JSON consumers: drop heavy internals, keep what the dialog / MCP tool shows and what build() needs. */
export function finishPlan(plan, meta) {
  const parts = plan.parts.map((p) => {
    const kept = p.include && p.m?.ok
    const m = p.m
    return {
      key: p.key, name: p.name, label: p.label, prefix: p.prefix, status: p.status, include: !!kept,
      type: kept ? m.type : undefined,
      summary: kept ? summarise(m) : '',
      guess: p.guess, messages: p.messages ?? [],
      stage: p.stage, parentKey: p.parentKey ?? null, hostChoices: p.hostChoices,
      front: kept ? p.placedFront ?? m.front : undefined, length: kept ? m.length : undefined, offset: kept ? p.offset : undefined,
      offAxis: p.offAxis || undefined,
      // creation data (SI)
      create: kept ? creation(p) : undefined
    }
  })
  const counts = { total: parts.length, imported: parts.filter((p) => p.include).length, unmatched: parts.filter((p) => p.status === 'unmatched').length, ignored: parts.filter((p) => p.status === 'ignored').length, errors: parts.filter((p) => p.status === 'error').length }
  return {
    name: String(meta.name || 'Imported rocket').slice(0, 120),
    source: meta.source,
    parts,
    counts,
    stages: plan.stages,
    rocketLength: plan.rocketLength,
    warnings: plan.warnings
  }
}

function creation(p) {
  const m = p.m
  const props = { ...p.build.props }
  const c = { type: m.type, props, material: p.build.material, color: p.build.color }
  const stack = STAGE_LEVEL.has(m.type)
  if (!stack) {
    props.axialMethod = 'TOP'
    props.axialOffset = clampPos(p.offset)
    if (m.fin || m.type === 'TubeFinSet') {
      props.finCount = p.fins?.count ?? 1
      props.angleOffset = wrapPi(p.fins?.angle ?? m.angle ?? m.offAngle ?? 0)
      if (m.type === 'FreeformFinSet') c.finPoints = m.fin.points
    }
    if (m.type === 'LaunchLug' || m.type === 'RailButton') props.angleOffset = wrapPi(m.angle ?? m.offAngle ?? 0)
    if (HAS_RADIAL.has(m.type) && m.off > 5e-4) { props.radialPosition = m.off; props.radialDirection = wrapPi(m.offAngle) }
  }
  return c
}

// ------------------------------------------------------------------------------------ parts table (CSV / JSON)

const COLUMN_ALIASES = {
  name: ['name', 'part', 'part name', 'part number', 'partnumber', 'component'],
  x: ['x', 'position', 'front', 'start', 'x position', 'offset', 'x front'],
  length: ['length', 'len', 'l'],
  od: ['od', 'outer diameter', 'outer_diameter', 'diameter', 'outerdiameter', 'aft diameter', 'aft_od'],
  fore_od: ['fore_od', 'fore diameter', 'fore_diameter', 'foreod'],
  id: ['id', 'inner diameter', 'inner_diameter', 'bore', 'innerdiameter'],
  thickness: ['thickness', 'wall', 'wall thickness', 'wall_thickness'],
  mass: ['mass', 'weight'],
  count: ['count', 'qty', 'quantity', 'fins'],
  rotation: ['rotation', 'angle'],
  root_chord: ['root_chord', 'root chord', 'rootchord', 'root'],
  tip_chord: ['tip_chord', 'tip chord', 'tipchord', 'tip'],
  span: ['span', 'height', 'fin height', 'semi-span'],
  sweep: ['sweep', 'sweep length'],
  shape: ['shape', 'nose shape'],
  param: ['param', 'shape parameter'],
  material: ['material'],
  stage: ['stage'],
  parent: ['parent'],
  color: ['color', 'colour'],
  mount: ['mount', 'motor mount']
}
const aliasToKey = new Map()
for (const [k, list] of Object.entries(COLUMN_ALIASES)) for (const a of list) aliasToKey.set(a, k)

/** Split one CSV line honouring double quotes. */
function csvLine(line, sep) {
  const out = []
  let cur = '', q = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++ } else q = false } else cur += c } else if (c === '"') q = true
    else if (c === sep) { out.push(cur); cur = '' } else cur += c
  }
  out.push(cur)
  return out.map((s) => s.trim())
}

/** Parse CSV text or JSON text into rows [{key: value}] with canonical keys. */
export function readTable(text) {
  const t = text.replace(/^\uFEFF/, '').trim()
  let rows
  if (t.startsWith('[') || t.startsWith('{')) {
    const j = JSON.parse(t)
    const list = Array.isArray(j) ? j : Array.isArray(j.parts) ? j.parts : null
    if (!list) throw new Error('A JSON parts table must be an array of objects or {"parts": [...]}.')
    rows = list.map((r) => canonicalRow(r))
  } else {
    const lines = t.split(/\r?\n/).filter((l) => l.trim())
    if (lines.length < 2) throw new Error('The parts table needs a header line and at least one row.')
    const sep = [';', '\t', ','].reduce((best, s) => (lines[0].split(s).length > lines[0].split(best).length ? s : best), ',')
    const head = csvLine(lines[0], sep)
    rows = lines.slice(1).map((l) => { const cells = csvLine(l, sep); const o = {}; head.forEach((h, i) => { if (cells[i] !== undefined && cells[i] !== '') o[h] = cells[i] }); return canonicalRow(o) })
  }
  return rows.filter((r) => r.name)
}
const UNIT_SUFFIX = /^(.*?)[\s_]*[([]?\s*(mm|cm|m|in|ft|g|kg|oz|lb|deg|rad)\s*[)\]]?$/i
function canonicalRow(r) {
  const o = {}
  const lookup = (k) => aliasToKey.get(k) ?? aliasToKey.get(k.replace(/[\s_-]+/g, ' ')) ?? aliasToKey.get(k.replace(/[\s-]+/g, '_'))
  for (const [k, v] of Object.entries(r)) {
    const h = String(k).trim().toLowerCase()
    let key = lookup(h)
    let value = v
    if (!key) {
      // a unit in the column title ("length_mm", "Outer diameter (in)", "mass [g]"): attach it to every plain number in the column
      const m = UNIT_SUFFIX.exec(h)
      key = m && m[1] ? lookup(m[1]) : undefined
      if (key && m && (typeof v === 'number' || /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(String(v).trim()))) value = `${v}${m[2].toLowerCase()}`
    }
    if (key) o[key] = value
  }
  return o
}

/**
 * Plan from a parts table. Columns are lengths in `lengthUnit` (default mm) unless a cell carries its own unit ("1.5in");
 * mass in grams (or with unit). Hints in the name apply as well; a column overrides a hint.
 */
export function planFromTable(text, options = {}) {
  const rows = readTable(text)
  const warnings = []
  const lenFactor = { mm: 0.001, cm: 0.01, m: 1, in: 0.0254, ft: 0.3048 }[String(options.lengthUnit ?? 'mm').toLowerCase()] ?? 0.001
  const q = (v, kind) => {
    if (v === undefined || v === null || v === '') return undefined
    if (typeof v === 'number') return kind === 'len' ? v * lenFactor : kind === 'mass' ? v * 0.001 : kind === 'angle' ? rad(v) : v
    const s = String(v).trim()
    if (/^[-+]?[\d.]+(e[-+]?\d+)?$/i.test(s)) { const n = Number(s); return kind === 'len' ? n * lenFactor : kind === 'mass' ? n * 0.001 : kind === 'angle' ? rad(n) : n }
    return parseWithUnit(s, kind, lenFactor)
  }
  const cands = rows.map((row, i) => {
    const parsed = parsePartName(row.name)
    const hints = { ...parsed.hints }
    for (const k of ['x', 'length', 'od', 'fore_od', 'id', 'thickness', 'mass', 'count', 'rotation', 'shape', 'param', 'material', 'stage', 'parent', 'color', 'mount']) if (row[k] !== undefined) hints[k] = String(row[k])
    const messages = parsed.hintErrors.map((e) => `name hint: ${e}`)
    const key = `p${i + 1}`
    const prefix = options.typeOverrides?.[key] ?? parsed.prefix
    const base = { key, name: String(row.name), clean: parsed.clean, label: parsed.label, prefix, status: 'matched', hints, messages }
    if (prefix === 'IGNORE') return { ...base, status: 'ignored', include: false, m: null, build: null }
    if (!prefix) { messages.push('no recognised prefix: not imported'); return { ...base, status: 'unmatched', include: false, m: null, build: null } }
    const get = (k, kind) => q(row[k], kind)
    const m = tableMeasure(prefix, row, get, hints)
    if (!m.ok) return { ...base, status: 'error', include: false, m: null, build: null, messages: [...messages, m.reason] }
    // table values become hints too, so buildProps sees mass/material
    if (row.mass !== undefined) hints.mass = typeof row.mass === 'number' ? `${row.mass}g` : String(row.mass)
    const built = buildProps(m, hints, parsed.label || undefined)
    return { ...base, include: true, m, build: built, type: m.type, messages }
  })
  const plan = assemblePlan(cands, { warnings })
  return finishPlan(plan, { name: options.name ?? 'Imported rocket', source: { format: 'table', unit: options.lengthUnit ?? 'mm', axis: '+X', axisDetected: false, notes: [] }, options })
}

function parseWithUnit(s, kind, lenFactor) {
  const m = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*([a-z"°]*)\s*$/i.exec(s)
  if (!m) return undefined
  const v = Number(m[1]), u = m[2].toLowerCase()
  if (kind === 'len') { const f = { '': lenFactor, mm: 0.001, cm: 0.01, m: 1, in: 0.0254, '"': 0.0254, ft: 0.3048 }[u]; return f === undefined ? undefined : v * f }
  if (kind === 'mass') { const f = { '': 0.001, g: 0.001, kg: 1, oz: 0.028349523125, lb: 0.45359237 }[u]; return f === undefined ? undefined : v * f }
  if (kind === 'angle') return u === 'rad' ? v : rad(v)
  return v
}

function tableMeasure(prefix, row, get, hints) {
  const warnings = []
  const x = get('x', 'len') ?? 0
  const length = get('length', 'len')
  const od = get('od', 'len'), id = get('id', 'len'), th = get('thickness', 'len')
  const m = { prefix, warnings, front: x, length: length ?? 0, off: 0, offAngle: 0, ok: true }
  const need = (name, v) => { if (v === undefined) { m.ok = false; m.reason = `column '${name}' is needed for ${prefix}_ parts`; return false } return true }
  switch (prefix) {
    case 'BT': case 'IT': case 'TC': case 'CR': case 'BH': case 'EB': case 'LL': case 'TF': {
      m.type = { BT: 'BodyTube', IT: 'InnerTube', TC: 'TubeCoupler', CR: 'CenteringRing', BH: 'Bulkhead', EB: 'EngineBlock', LL: 'LaunchLug', TF: 'TubeFinSet' }[prefix]
      if (!need('od', od) || (length === undefined && need('length', length) === false)) return m
      m.R = od / 2
      m.Ri = id !== undefined ? id / 2 : th !== undefined ? Math.max(0, m.R - th) : 0
      if (prefix === 'BH') m.Ri = 0
      m.angle = get('rotation', 'angle') ?? 0; m.offAngle = m.angle
      break
    }
    case 'MASS': case 'PC': case 'SC':
      m.type = { MASS: 'MassComponent', PC: 'Parachute', SC: 'ShockCord' }[prefix]
      if (!need('od', od) || !need('length', length)) return m
      m.R = od / 2; break
    case 'NC': case 'TR': {
      m.type = prefix === 'NC' ? 'NoseCone' : 'Transition'
      if (!need('length', length) || !need('od', od)) return m
      m.aftR = od / 2; m.foreR = prefix === 'NC' ? 0 : (get('fore_od', 'len') ?? od) / 2
      const sh = String(hints.shape ?? 'ogive').toUpperCase()
      m.shape = SHAPE_INFO[sh] ? sh : 'OGIVE'
      if (!SHAPE_INFO[sh]) warnings.push(`unknown shape '${hints.shape}': ogive used`)
      m.param = row.param !== undefined ? Number(row.param) : SHAPE_INFO[m.shape].def
      m.clipped = prefix === 'TR' && SHAPE_INFO[m.shape].clippable
      m.thickness = th ?? (id !== undefined ? m.aftR - id / 2 : 0)
      m.filled = !(m.thickness > 0)
      break
    }
    case 'FIN': {
      m.type = 'TrapezoidFinSet'
      const root = get('root_chord', 'len'), tip = get('tip_chord', 'len'), span = get('span', 'len'), sweep = get('sweep', 'len')
      if (!need('root_chord', root) || !need('span', span)) return m
      m.fin = { type: 'TrapezoidFinSet', rootChord: root, tipChord: tip ?? 0, sweep: sweep ?? 0, height: span, tab: null, x0: x }
      m.length = root; m.thickness = th ?? 0.002; m.angle = get('rotation', 'angle') ?? 0
      break
    }
    case 'RB': {
      m.type = 'RailButton'
      if (!need('od', od)) return m
      m.outerD = od; m.innerD = id ?? od * 0.6; m.total = length ?? od * 0.7; m.base = 0; m.flange = 0; m.angle = get('rotation', 'angle') ?? 0; m.length = 0
      break
    }
    default: m.ok = false; m.reason = `no rules for prefix ${prefix}`
  }
  return m
}

export { deg, readStep }
