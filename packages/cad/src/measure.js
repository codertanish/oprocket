// Measuring a CAD part: from a "shape" (boundary points + faces, in the ROCKET frame: x from the nose tip towards the tail,
// metres) to the OpenRocket properties of the component it stands for. Pure functions, no I/O.

import { cleanPolygon, deg, polyArea, simplifyLine, wrapPi } from './geom.js'
import { fitShape, SHAPE_INFO } from './shapes.js'

const TOL = 2e-6 // 2 micrometres: the tolerance for "the same plane / radius"
const TWO_PI = Math.PI * 2

/** Generic extents of a shape. */
export function extents(shape) {
  const { min, max } = shape.bbox
  return {
    x0: min[0], x1: max[0], length: max[0] - min[0],
    cy: (min[1] + max[1]) / 2, cz: (min[2] + max[2]) / 2,
    wy: max[1] - min[1], wz: max[2] - min[2]
  }
}

const rOf = (p, cy, cz) => Math.hypot(p[1] - cy, p[2] - cz)

/** Faces whose surface is turned about the x axis (or a pole of it): cylinders with their axis along x. */
function axialCylinders(shape, cy, cz) {
  const out = []
  for (const f of shape.faces) {
    if (f.kind !== 'cylinder' || !f.z || Math.abs(Math.abs(f.z[0]) - 1) > 1e-6) continue
    if (Math.hypot(f.o[1] - cy, f.o[2] - cz) > Math.max(1e-5, f.r * 1e-3)) continue
    const xs = f.loops.flatMap((l) => l.pts.map((p) => p[0]))
    out.push({ r: f.r, xa: Math.min(...xs), xb: Math.max(...xs), face: f })
  }
  return out
}

/** Planar faces perpendicular to x: { x, outerR, innerR (or 0), loops }. */
function endPlanes(shape, cy, cz) {
  const out = []
  for (const f of shape.faces) {
    if (f.kind !== 'plane' || !f.normal || Math.abs(Math.abs(f.normal[0]) - 1) > 1e-6) continue
    const x = f.o[0]
    const radii = f.loops.map((l) => ({ outer: l.outer, r: Math.max(0, ...l.pts.map((p) => rOf(p, cy, cz))), rmin: Math.min(...l.pts.map((p) => rOf(p, cy, cz))) }))
    const outerLoop = radii.find((r) => r.outer) ?? radii[0]
    const inner = radii.filter((r) => r !== outerLoop)
    out.push({ x, outerR: outerLoop?.r ?? 0, innerR: inner.length ? Math.max(...inner.map((r) => r.r)) : 0, holes: inner.length })
  }
  return out
}

// ------------------------------------------------------------------------------------ tubes and discs

/**
 * Hollow or solid cylinder about the part's own centre line. Returns { R, Ri, x0, x1, length, cy, cz, round }.
 * Ri = 0 for a solid part.
 */
export function measureTube(shape) {
  const e = extents(shape)
  const R = Math.max(e.wy, e.wz) / 2
  let Ri = 0
  const cyls = axialCylinders(shape, e.cy, e.cz).filter((c) => c.r < R - 1e-6)
  if (cyls.length) Ri = Math.max(...cyls.map((c) => c.r))
  else {
    // no bore cylinder: look at the end faces (an annulus has a hole loop)
    const holes = endPlanes(shape, e.cy, e.cz).filter((p) => p.holes > 0)
    if (holes.length) Ri = Math.max(...holes.map((p) => p.innerR))
  }
  const round = Math.abs(e.wy - e.wz) <= 0.03 * Math.max(e.wy, e.wz) + 1e-6
  return { R, Ri, x0: e.x0, x1: e.x1, length: e.length, cy: e.cy, cz: e.cz, round }
}

// ------------------------------------------------------------------------------------ nose cones and transitions

function polylineFn(pts) {
  // pts: [x, r] sorted by x; returns f(x) by linear interpolation (undefined outside)
  const a = pts.slice().sort((p, q) => p[0] - q[0])
  const xmin = a[0][0], xmax = a[a.length - 1][0]
  return {
    xmin, xmax,
    at(x) {
      if (x < xmin - 1e-9 || x > xmax + 1e-9) return undefined
      // several points can share an x (circle samples): take the largest r there, which is the profile point
      let best
      for (let i = 0; i < a.length; i++) {
        if (Math.abs(a[i][0] - x) < 1e-9) best = Math.max(best ?? -Infinity, a[i][1])
      }
      if (best !== undefined) return best
      for (let i = 0; i < a.length - 1; i++) {
        if (a[i][0] < x && x < a[i + 1][0]) { const t = (x - a[i][0]) / (a[i + 1][0] - a[i][0]); return a[i][1] + t * (a[i + 1][1] - a[i][1]) }
      }
      return undefined
    }
  }
}

/**
 * Nose cone / transition. `kind` = 'nose' | 'transition'.
 * Returns { x0 (front of the body, shoulders excluded), length, foreR, aftR, shape, param, clipped, thickness, filled, aftShoulder, foreShoulder, rms }.
 */
export function measureTurnedBody(shape, kind) {
  const e = extents(shape)
  const cy = e.cy, cz = e.cz
  const R = Math.max(e.wy, e.wz) / 2
  // shoulders: coaxial cylinders at the ends of the part, smaller than the body
  const cyls = axialCylinders(shape, cy, cz)
  const planes = endPlanes(shape, cy, cz)
  const shoulderAt = (atAft) => {
    const end = atAft ? e.x1 : e.x0
    const here = cyls.filter((c) => Math.abs((atAft ? c.xb : c.xa) - end) < 1e-5)
    if (!here.length) return null
    const outerC = here.reduce((a, b) => (b.r > a.r ? b : a))
    if (outerC.r >= R - 1e-6 && kind === 'nose') return null
    const len = outerC.xb - outerC.xa
    if (len < 1e-5) return null
    const inner = cyls.filter((c) => c !== outerC && c.r < outerC.r - 1e-6 && Math.abs((atAft ? c.xb : c.xa) - (end + (atAft ? -1 : 1) * 0)) < Math.max(1e-5, len) && c.xa >= outerC.xa - 1e-6 && c.xb <= outerC.xb + 1e-6)
    const endPlane = planes.find((p) => Math.abs(p.x - end) < 1e-5 && p.outerR <= outerC.r + 1e-6)
    const innerR = inner.length ? Math.max(...inner.map((c) => c.r)) : 0
    const capped = innerR > 0 && (endPlane ? endPlane.holes === 0 : false)
    return { len, r: outerC.r, t: innerR > 0 ? outerC.r - innerR : outerC.r, capped }
  }
  const aft = shoulderAt(true)
  const fore = kind === 'transition' ? shoulderAt(false) : null
  const bx0 = e.x0 + (fore?.len ?? 0), bx1 = e.x1 - (aft?.len ?? 0)
  const L = bx1 - bx0

  // profile faces: everything that is neither a plane nor a plain cylinder
  const curved = shape.faces.filter((f) => f.kind !== 'plane' && f.kind !== 'cylinder' && f.loops.length)
  const fns = curved.map((f) => {
    const pts = []
    const seen = new Set()
    for (const l of f.loops) for (const p of l.pts) {
      const q = [p[0], rOf(p, cy, cz)]
      const k = `${Math.round(q[0] * 1e7)},${Math.round(q[1] * 1e7)}`
      if (!seen.has(k)) { seen.add(k); pts.push(q) }
    }
    return pts.length >= 2 ? polylineFn(pts) : null
  }).filter(Boolean).filter((f) => f.xmax > bx0 + TOL && f.xmin < bx1 - TOL)
  // a curved face that lies entirely inside the shoulders is not part of the profile
  const out = { x0: bx0, length: L, foreShoulder: fore, aftShoulder: aft }
  if (!fns.length || L <= 0) {
    out.foreR = kind === 'nose' ? 0 : R; out.aftR = R; out.shape = 'CONICAL'; out.param = 0; out.clipped = false; out.thickness = 0; out.filled = true; out.rms = 0; out.fallback = true
    return out
  }
  const stationsX = []
  const n = 64
  for (let i = 0; i <= n; i++) stationsX.push(bx0 + (L * (1 - Math.cos((Math.PI * i) / n))) / 2)
  const sample = (x) => {
    const vals = fns.map((f) => f.at(Math.min(Math.max(x, f.xmin), f.xmax))).filter((v) => v !== undefined)
    return vals
  }
  const outerPts = [], thick = []
  for (const x of stationsX) {
    const vals = fns.filter((f) => x >= f.xmin - 1e-9 && x <= f.xmax + 1e-9).map((f) => f.at(x)).filter((v) => v !== undefined).sort((a, b) => b - a)
    if (!vals.length) continue
    outerPts.push([x - bx0, vals[0]])
    if (vals.length > 1 && vals[1] > 1e-6 && vals[0] - vals[1] > 1e-6) thick.push(vals[0] - vals[1])
  }
  const at = (x) => { const v = fns.filter((f) => x >= f.xmin - 1e-9 && x <= f.xmax + 1e-9).map((f) => f.at(x)).filter((v) => v !== undefined); return v.length ? Math.max(...v) : undefined }
  out.foreR = at(bx0) ?? (outerPts[0]?.[1] ?? 0)
  out.aftR = at(bx1) ?? (outerPts[outerPts.length - 1]?.[1] ?? R)
  if (kind === 'nose' && out.foreR < 1e-4 * Math.max(out.aftR, 1e-3)) out.foreR = 0
  thick.sort((a, b) => a - b)
  out.thickness = thick.length >= 2 ? thick[Math.floor(thick.length / 2)] : 0
  out.filled = out.thickness <= 0
  const fit = fitShape(outerPts, L, out.foreR, out.aftR, { allowClip: kind === 'transition' })
  out.shape = fit.shape; out.param = fit.param; out.clipped = fit.clipped; out.rms = fit.rms
  return out
}

// ------------------------------------------------------------------------------------ fins

/**
 * Fin plate. Looks for the largest planar face whose normal is perpendicular to the rocket axis.
 * Returns { angle (rad about +x from +y toward +z), outline: [[x, v]...] (v = radial distance from the axis), thickness, x0, rootRadius?, ok }
 */
export function measureFin(shape, axisOffset = [0, 0]) {
  const planes = shape.faces.filter((f) => f.kind === 'plane' && f.normal && Math.abs(f.normal[0]) < 1e-3 && f.loops.length)
  if (!planes.length) return { ok: false, reason: 'no flat fin face found' }
  const area = (f) => { const l = f.loops.find((x) => x.outer) ?? f.loops[0]; return Math.abs(polyArea(l.pts.map((p) => [p[1], p[2]]))) + Math.abs(polyArea(l.pts.map((p) => [p[0], p[1]]))) + Math.abs(polyArea(l.pts.map((p) => [p[0], p[2]]))) }
  planes.sort((a, b) => area(b) - area(a))
  const f = planes[0]
  const loop = (f.loops.find((x) => x.outer) ?? f.loops[0]).pts
  const [oy, oz] = axisOffset
  const n = f.normal
  // the plate contains the axis: its normal is (0, -sin a, cos a)
  let angle = Math.atan2(-n[1], n[2])
  // pick the sign so that the plate lies on the +radial side
  const cen = loop.reduce((s, p) => [s[0] + p[1] - oy, s[1] + p[2] - oz], [0, 0])
  if (cen[0] * Math.cos(angle) + cen[1] * Math.sin(angle) < 0) angle = wrapPi(angle + Math.PI)
  const c = Math.cos(angle), s = Math.sin(angle)
  const outline = loop.map((p) => [p[0], (p[1] - oy) * c + (p[2] - oz) * s])
  // thickness: extent along the plate normal
  const { min, max } = shape.bbox
  const nn = [0, -s, c]
  const proj = []
  for (const p of shape.points) proj.push((p[1] - oy) * nn[1] + (p[2] - oz) * nn[2])
  const thickness = Math.max(...proj) - Math.min(...proj)
  return { ok: true, angle, outline, thickness, plane: f }
}

/**
 * Turn a measured fin outline into OpenRocket fin parameters.
 * rootRadius = outer radius of the body the fin sits on (the radial coordinate of the root line).
 * Returns { type: 'TrapezoidFinSet' | 'FreeformFinSet', x0, rootChord, tipChord, sweep, height, points (freeform), tab: {height, length, offset} | null }
 */
export function finParameters(outline, rootRadius, hintShape) {
  // convert to (x, y) with y = radial height above the root line
  let pts = outline.map(([x, v]) => [x, v - rootRadius])
  pts = cleanPolygon(pts, 1e-7)
  const eps = 2e-5
  // tab = the part of the outline sunk below the root line
  let tab = null
  let below = pts.filter((p) => p[1] < -eps)
  // OpenRocket sinks the root a fraction of a millimetre into a curved body: that is not a tab
  if (below.length && Math.min(...below.map((p) => p[1])) > -6e-4) { pts = pts.map(([x, y]) => [x, y < 0 ? 0 : y]); below = [] }
  if (below.length) {
    const hMin = Math.min(...pts.map((p) => p[1]))
    const bx = below.map((p) => p[0])
    tab = { height: -hMin, xa: Math.min(...bx), xb: Math.max(...bx) }
    pts = cleanPolygon(pts.filter((p) => p[1] >= -eps), 1e-7)
  }
  pts = pts.map(([x, y]) => [x, Math.abs(y) < eps ? 0 : y])
  if (polyArea(pts) > 0) pts.reverse() // clockwise: root front -> up the leading edge -> tip -> down the trailing edge -> root aft
  const rootIdx = pts.map((p, i) => (p[1] === 0 ? i : -1)).filter((i) => i >= 0)
  if (rootIdx.length < 2) return { ok: false, reason: 'the fin outline never touches the body (check the fin root radius)' }
  const iFront = rootIdx.reduce((a, i) => (pts[i][0] < pts[a][0] ? i : a), rootIdx[0])
  const ring = pts.slice(iFront).concat(pts.slice(0, iFront))
  const xr0 = ring[0][0]
  let end = ring.length - 1
  while (end > 0 && ring[end][1] !== 0) end--
  const wall = ring.slice(0, end + 1)
  if (wall.length < 3) return { ok: false, reason: 'the fin outline is degenerate' }
  const rootChord = wall[wall.length - 1][0] - xr0
  const rel = wall.map(([x, y]) => [x - xr0, y])
  const tabOut = tab ? { height: tab.height, length: tab.xb - tab.xa, offset: tab.xa - xr0 } : null
  const mid = rel.slice(1, -1)
  const trap = hintShape ? hintShape === 'trapezoid' : (mid.length === 2 && Math.abs(mid[0][1] - mid[1][1]) < 1e-6) || mid.length === 1
  if (trap && mid.length === 2 && mid[1][0] >= mid[0][0] - 1e-9) {
    return { ok: true, type: 'TrapezoidFinSet', x0: xr0, rootChord, tipChord: mid[1][0] - mid[0][0], sweep: mid[0][0], height: mid[0][1], tab: tabOut }
  }
  if (trap && mid.length === 1) return { ok: true, type: 'TrapezoidFinSet', x0: xr0, rootChord, tipChord: 0, sweep: mid[0][0], height: mid[0][1], tab: tabOut }
  const simple = simplifyLine(rel, 2e-5)
  return { ok: true, type: 'FreeformFinSet', x0: xr0, rootChord, points: simple, height: Math.max(...rel.map((p) => p[1])), tab: tabOut }
}

// ------------------------------------------------------------------------------------ rail button

/** A button standing on the body: revolved about a radial axis. Returns { x, angle, outerD, innerD, total, base, flange, ok }. */
export function measureRailButton(shape, axisOffset = [0, 0]) {
  const e = extents(shape)
  const [oy, oz] = axisOffset
  const dy = e.cy - oy, dz = e.cz - oz
  const angle = Math.atan2(dz, dy)
  const c = Math.cos(angle), s = Math.sin(angle)
  const xc = (e.x0 + e.x1) / 2
  const pts = shape.points.map((p) => ({ x: p[0], h: (p[1] - oy) * c + (p[2] - oz) * s, w: -(p[1] - oy) * s + (p[2] - oz) * c }))
  const hMin = Math.min(...pts.map((p) => p.h)), hMax = Math.max(...pts.map((p) => p.h))
  const wc = (Math.min(...pts.map((p) => p.w)) + Math.max(...pts.map((p) => p.w))) / 2
  const rr = pts.map((p) => ({ h: p.h, r: Math.hypot(p.x - xc, p.w - wc) }))
  const rMax = Math.max(...rr.map((p) => p.r))
  const neck = rr.filter((p) => p.r > 1e-6 && p.h > hMin + 1e-6 && p.h < hMax - 1e-6 && p.r < rMax - 1e-6)
  const rn = neck.length ? Math.min(...neck.map((p) => p.r)) : 0
  let base = 0, flange = 0
  if (rn > 0) {
    const levels = rr.filter((p) => Math.abs(p.r - rn) < 1e-6).map((p) => p.h)
    base = Math.min(...levels) - hMin
    flange = hMax - Math.max(...levels)
  }
  const total = hMax - hMin
  return { ok: Number.isFinite(total) && total > 0, x: xc, angle: wrapPi(angle), outerD: 2 * rMax, innerD: rn > 0 ? 2 * rn : 2 * rMax, total, base, flange, hMin }
}

export { deg, TWO_PI, SHAPE_INFO }
