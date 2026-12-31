// Rocket design (the engine's rocket.get tree)  ->  list of CAD parts with exact solid descriptions.
//
// A solid is one of
//   { kind: 'revolve', origin, axis, ref, loop }    a closed profile in the half plane (s, r) turned about `axis`
//        loop = [{ t:'line', a:[s,r], b:[s,r] } | { t:'curve', pts:[[s,r], ...] }, ...]   (consecutive, closed)
//   { kind: 'extrude', origin, u, v, n, outline, t0, t1 }   a polygon in the plane (u, v) pushed along n from t0 to t1
// Everything is metres, in the rocket frame: x from the nose tip towards the tail, y/z across the rocket.

import { cleanPolygon, polyArea, v3 } from './geom.js'
import { profileRadius, stations, SHAPE_INFO } from './shapes.js'
import { formatPartName, prefixForType, safeLabel } from './naming.js'

const TWO_PI = Math.PI * 2
const BODY_TYPES = new Set(['NoseCone', 'BodyTube', 'Transition'])
const GROUP_TYPES = new Set(['Rocket', 'AxialStage', 'ParallelStage', 'PodSet'])
const TUBE_TYPES = new Set(['BodyTube', 'InnerTube', 'TubeCoupler', 'CenteringRing', 'EngineBlock', 'Bulkhead', 'LaunchLug', 'Sleeve'])

const props = (n) => {
  if (!n._p) { const m = new Map(); for (const p of n.properties ?? []) m.set(p.name, p.value); Object.defineProperty(n, '_p', { value: m, enumerable: false }) }
  return n._p
}
const num = (n, name, d = 0) => { const v = props(n).get(name); return typeof v === 'number' && Number.isFinite(v) ? v : d }
const str = (n, name, d = '') => { const v = props(n).get(name); return typeof v === 'string' ? v : d }
const bool = (n, name, d = false) => { const v = props(n).get(name); return typeof v === 'boolean' ? v : d }

// ----------------------------------------------------------------------------- loop building

const snap = (p) => (Math.abs(p[1]) < 1e-9 ? [p[0], 0] : p)

/** Little path builder in the (s, r) half plane that drops zero-length pieces. */
class Path {
  constructor(start) { this.start = start; this.cur = start; this.segs = [] }
  line(p) {
    p = snap(p)
    if (Math.hypot(p[0] - this.cur[0], p[1] - this.cur[1]) < 1e-9) return this
    this.segs.push({ t: 'line', a: this.cur, b: p }); this.cur = p; return this
  }
  curve(pts) {
    pts = pts.map(snap)
    const all = [this.cur, ...pts.filter((p, i) => i > 0 || Math.hypot(p[0] - this.cur[0], p[1] - this.cur[1]) > 1e-9)]
    if (all.length === 2) return this.line(all[1])
    if (all.length < 2) return this
    this.segs.push({ t: 'curve', pts: all }); this.cur = all[all.length - 1]; return this
  }
  close() { this.line(this.start); return this.segs }
}

/** Counter-clockwise (in s right / r up) orientation: material on the left of the travel direction. */
function orientCcw(segs) {
  const poly = []
  for (const g of segs) { if (g.t === 'line') poly.push(g.a); else poly.push(...g.pts.slice(0, -1)) }
  if (polyArea(poly) >= 0) return segs
  return segs.slice().reverse().map((g) => (g.t === 'line' ? { t: 'line', a: g.b, b: g.a } : { t: 'curve', pts: g.pts.slice().reverse() }))
}

/** Rectangle ring: s in [0, L], r in [ri, ro]. ri = 0 gives a solid cylinder. */
function ringLoop(L, ro, ri) {
  const p = new Path([0, ri])
  p.line([0, ro]).line([L, ro]).line([L, ri])
  return orientCcw(p.close())
}

/**
 * Nose cone / transition wall (with optional fore and aft shoulders) as a closed profile.
 * c: {L, foreR, aftR, shape, param, clipped, t, filled, fore:{len,r,t,capped}|null, aft:{...}|null, smooth, samples}
 */
function bodyLoop(c) {
  const { L, foreR, aftR } = c
  const straight = Math.abs(foreR - aftR) < 1e-12 || !SHAPE_INFO[c.shape] || (c.shape === 'CONICAL') || (c.shape === 'OGIVE' && c.param < 1e-3)
  const prof = { length: L, foreRadius: foreR, aftRadius: aftR, shape: c.shape, param: c.param, clipped: c.clipped }
  const outer = (x) => profileRadius(prof, x)
  const t = c.filled ? 0 : Math.max(0, c.t)
  const hollow = t > 1e-9 && Math.max(foreR, aftR) > t + 1e-9
  const rin = (x) => Math.max(outer(x) - t, 0)
  // sample stations along the body (dense at both ends)
  const curveTo = (path, fromX, toX, fn) => {
    const n = c.samples
    const pts = []
    for (const u of stations(n)) { const x = fromX + (toX - fromX) * u; pts.push([x, fn(x)]) }
    path.curve(pts)
  }
  const p0 = c.fore ? [-c.fore.len, c.fore.r] : [0, foreR]
  const path = new Path(p0)
  if (c.fore) { path.line([0, c.fore.r]); path.line([0, foreR]) }
  // outer surface
  if (straight || !c.smooth) {
    if (straight) path.line([L, aftR])
    else { const n = c.samples; for (const u of stations(n).slice(1)) path.line([L * u, outer(L * u)]) }
  } else curveTo(path, 0, L, outer)
  // aft shoulder + aft face
  if (c.aft) {
    const a = c.aft
    path.line([L, a.r]).line([L + a.len, a.r])
    if (a.capped) path.line([L + a.len, 0]).line([L + a.len - a.t, 0]).line([L + a.len - a.t, Math.max(a.r - a.t, 0)])
    else path.line([L + a.len, Math.max(a.r - a.t, 0)])
    path.line([L, Math.max(a.r - a.t, 0)])
  }
  // inner surface, back to the front
  if (!hollow) {
    path.line([L, 0]).line([0, 0])
  } else {
    const rinAft = rin(L), rinFore = rin(0)
    path.line([L, rinAft])
    // where the bore closes (radius reaches zero) when the part is pointed
    let xEnd = 0
    if (rinFore <= 1e-12 && foreR <= t) {
      // closed tip at the front: the bore ends at x where outer = t
      let lo = 0, hi = L
      for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; if (outer(m) - t > 0) hi = m; else lo = m }
      xEnd = (lo + hi) / 2
      if (straight || !c.smooth) { if (straight) path.line([xEnd, 0]); else { const n = c.samples; for (const u of stations(n)) { const x = L - (L - xEnd) * u; path.line([x, rin(x)]) } } }
      else curveTo(path, L, xEnd, (x) => rin(x))
      path.line([xEnd, 0]).line([0, 0])
    } else if (rinAft <= 1e-12) {
      // closed tip at the back (reducer going to a point): not produced by OpenRocket parts we know, but keep the loop valid
      path.line([L, 0]).line([0, 0])
    } else {
      if (straight) path.line([0, rinFore])
      else if (!c.smooth) { const n = c.samples; for (const u of stations(n).slice(1)) { const x = L * (1 - u); path.line([x, rin(x)]) } }
      else curveTo(path, L, 0, (x) => rin(x))
      if (c.fore) {
        const f = c.fore
        path.line([0, Math.max(f.r - f.t, 0)])
        if (f.capped) path.line([-f.len + f.t, Math.max(f.r - f.t, 0)]).line([-f.len + f.t, 0]).line([-f.len, 0])
        else path.line([-f.len, Math.max(f.r - f.t, 0)])
      } else path.line([0, foreR])
    }
  }
  if (c.fore && !hollow) {
    // solid body with a fore shoulder: the shoulder cavity is cut into the front face
    const f = c.fore
    path.line([0, Math.max(f.r - f.t, 0)])
    if (f.capped) path.line([-f.len + f.t, Math.max(f.r - f.t, 0)]).line([-f.len + f.t, 0]).line([-f.len, 0])
    else path.line([-f.len, Math.max(f.r - f.t, 0)])
  }
  return orientCcw(path.close())
}

// ----------------------------------------------------------------------------- the model

/**
 * Build the CAD parts for a rocket tree.
 * opts: { smooth = true (B-spline nose cones; false = faceted cones), samples = 48, internals = true (parachutes, cords, mass components), instances = 'all' | 'first' }
 * Returns { parts, skipped: [{id,name,type,reason}], rocketName, stages }.
 */
export function buildParts(tree, opts = {}) {
  const smooth = opts.smooth !== false
  const samples = Math.max(8, Math.min(200, opts.samples ?? 48))
  const wantInternals = opts.internals !== false
  const firstOnly = opts.instances === 'first'
  const parts = []
  const skipped = []
  let stageCount = 0
  const countStages = (n) => { if (n.type === 'AxialStage') stageCount++; n.children?.forEach(countStages) }
  countStages(tree)

  const positionsOf = (n) => {
    const base = n.instances && n.instances.length ? n.instances.map((i) => ({ x: i.x, y: i.y, z: i.z })) : [{ x: n.absX ?? 0, y: n.absY ?? 0, z: n.absZ ?? 0 }]
    return firstOnly ? base.slice(0, 1) : base
  }
  const nameCount = new Map()

  const add = (n, solid, extra = {}) => {
    const prefix = prefixForType(n.type)
    if (!prefix) { skipped.push({ id: n.id, name: n.name, type: n.type, reason: 'no CAD naming prefix for this component type' }); return }
    const hints = { ...extra.hints }
    const key = `${n.id}`
    const part = {
      componentId: n.id, componentName: n.name, type: n.type, prefix, hints, solid,
      meta: {
        type: n.type,
        material: str(n, 'material') || undefined,
        massOverride: bool(n, 'massOverridden') ? num(n, 'overrideMass', NaN) : undefined,
        color: str(n, 'color') || undefined
      },
      color: str(n, 'color') || undefined,
      group: key,
      instanceIndex: extra.instanceIndex ?? 0
    }
    Object.defineProperty(part, 'node', { value: n, enumerable: false })
    parts.push(part)
    nameCount.set(key, (nameCount.get(key) ?? 0) + 1)
  }

  const visit = (n, parent, ctx) => {
    let stage = ctx.stage
    if (n.type === 'AxialStage') stage = ctx.stageSeq = (ctx.stageSeq ?? 0) + 1
    if (!GROUP_TYPES.has(n.type)) buildNode(n, parent, { ...ctx, stage })
    for (const c of n.children ?? []) visit(c, n, { ...ctx, stage })
  }

  const buildNode = (n, parent, ctx) => {
    const g = n.geometry ?? { kind: 'none' }
    const pos = positionsOf(n)
    const stageHint = stageCount > 1 && BODY_TYPES.has(n.type) ? ctx.stage : undefined
    const mount = (n.type === 'InnerTube' || n.type === 'BodyTube') && bool(n, 'motorMount') ? 1 : undefined
    const multi = pos.length > 1
    const hint = (i, more = {}) => ({ ...(stageHint ? { stage: stageHint } : {}), ...(mount ? { mount } : {}), ...(multi ? { n: i + 1 } : {}), ...more })

    if (n.type === 'NoseCone' || n.type === 'Transition') {
      const L = num(n, 'length', g.length ?? 0)
      const foreR = num(n, 'foreRadius', g.foreRadius ?? 0), aftR = num(n, 'aftRadius', g.aftRadius ?? 0)
      if (!(L > 0) || Math.max(foreR, aftR) <= 0) { skipped.push({ id: n.id, name: n.name, type: n.type, reason: 'zero length or radius' }); return }
      const shape = str(n, 'shapeType', 'CONICAL')
      const shoulder = (pre) => {
        const len = num(n, pre + 'Length'), r = num(n, pre + 'Radius')
        if (!(len > 1e-6) || !(r > 1e-6)) return null
        const t = Math.min(Math.max(num(n, pre + 'Thickness'), 0), r), capped = bool(n, pre + 'Capped')
        if (t < 1e-6 && !capped) return null // a shoulder with no wall has no material
        return { len, r, t, capped }
      }
      const loop = bodyLoop({
        L, foreR, aftR, shape, param: num(n, 'shapeParameter', 1), clipped: bool(n, 'clipped'),
        t: num(n, 'thickness'), filled: bool(n, 'filled'),
        fore: n.type === 'Transition' ? shoulder('foreShoulder') : null, aft: shoulder('aftShoulder'), smooth, samples
      })
      pos.forEach((p, i) => add(n, { kind: 'revolve', origin: [p.x, p.y, p.z], axis: [1, 0, 0], ref: [0, 1, 0], loop }, { hints: hint(i), instanceIndex: i }))
      return
    }

    if (TUBE_TYPES.has(n.type) || n.type === 'TubeFinSet' || (g.kind === 'box' && n.type !== 'RailButton')) {
      if (!wantInternals && ['MassComponent', 'Parachute', 'ShockCord', 'Streamer'].includes(n.type)) return
      const L = num(n, 'length', g.length ?? 0)
      let ro = num(n, 'outerRadius', NaN)
      if (!Number.isFinite(ro)) ro = num(n, 'radius', g.radius ?? 0)
      let ri = 0
      if (n.type !== 'MassComponent' && n.type !== 'Parachute' && n.type !== 'ShockCord' && n.type !== 'Bulkhead') {
        const innerR = num(n, 'innerRadius', NaN)
        if (Number.isFinite(innerR)) ri = innerR
        else if (num(n, 'thickness') > 0) ri = ro - num(n, 'thickness')
        if (bool(n, 'filled')) ri = 0
        if (ri >= ro - 1e-9 && ro > 0 && !bool(n, 'filled')) { skipped.push({ id: n.id, name: n.name, type: n.type, reason: 'zero wall thickness' }); return }
        if (!(ri > 1e-9) || ri >= ro - 1e-9) ri = 0
      }
      if (!(L > 0) || !(ro > 0)) { skipped.push({ id: n.id, name: n.name, type: n.type, reason: n.type === 'Streamer' ? 'a streamer has no solid shape' : 'zero length or radius' }); return }
      const loop = ringLoop(L, ro, ri)
      const parentPos = parent ? positionsOf(parent) : [{ x: 0, y: 0, z: 0 }]
      pos.forEach((p, i) => {
        let y = p.y, z = p.z
        if (n.type === 'TubeFinSet') {
          const pj = parentPos[Math.min(parentPos.length - 1, Math.floor((i * parentPos.length) / pos.length))]
          const bodyR = num(n, 'bodyRadius')
          const d = Math.hypot(p.y - pj.y, p.z - pj.z)
          if (d > 1e-7) { const k = (bodyR || d) + ro; y = pj.y + ((p.y - pj.y) / d) * k; z = pj.z + ((p.z - pj.z) / d) * k }
        }
        add(n, { kind: 'revolve', origin: [p.x, y, z], axis: [1, 0, 0], ref: [0, 1, 0], loop }, { hints: hint(i), instanceIndex: i })
      })
      return
    }

    if (g.kind === 'fin') {
      const raw = (g.points ?? []).map(([x, y]) => [x, y])
      if (raw.length < 3) { skipped.push({ id: n.id, name: n.name, type: n.type, reason: 'fin outline has fewer than 3 points' }); return }
      const bodyR = num(n, 'bodyRadius', g.bodyRadius ?? 0)
      const thickness = Math.max(num(n, 'thickness', 0.002), 1e-4)
      const count = Math.max(1, Math.round(g.count ?? num(n, 'finCount', 1)))
      let pts = raw.map(([x, y]) => [x, bodyR + y])
      // fin tab: a rectangle sunk into the body below the root chord
      const tabH = num(n, 'tabHeight'), tabL = num(n, 'tabLength')
      const rootLen = pts[pts.length - 1][0] - pts[0][0]
      if (tabH > 1e-6 && tabL > 1e-6) {
        const method = str(n, 'tabOffsetMethod', 'MIDDLE'), off = num(n, 'tabOffset')
        let start = method === 'MIDDLE' ? off + (rootLen - tabL) / 2 : method === 'BOTTOM' ? off + (rootLen - tabL) : off
        start = Math.max(0, Math.min(start, rootLen - 1e-6))
        const end = Math.min(rootLen, start + tabL)
        const x0 = pts[0][0], rootY = bodyR
        pts = [...pts, [x0 + end, rootY], [x0 + end, rootY - tabH], [x0 + start, rootY - tabH], [x0 + start, rootY]]
      }
      let outline = cleanPolygon(pts)
      if (polyArea(outline) < 0) outline.reverse()
      const parentPos = parent ? positionsOf(parent) : [{ x: 0, y: 0, z: 0 }]
      const base = num(n, 'baseRotation', g.baseRotation ?? 0)
      const inst = positionsOf(n)
      inst.forEach((p, i) => {
        const pj = parentPos[Math.min(parentPos.length - 1, Math.floor((i * parentPos.length) / inst.length))]
        let angle = base + ((i % count) * TWO_PI) / count
        const dy = p.y - pj.y, dz = p.z - pj.z
        if (n.instances && Math.hypot(dy, dz) > 1e-7) angle = Math.atan2(dz, dy)
        const c = Math.cos(angle), s = Math.sin(angle)
        // plane through the axis of the host: u = along the rocket, v = radially out at `angle`
        const solid = { kind: 'extrude', origin: [0, pj.y, pj.z], u: [1, 0, 0], v: [0, c, s], n: [0, -s, c], outline: outline.map(([x, v]) => [p.x + x, v]), t0: -thickness / 2, t1: thickness / 2 }
        add(n, solid, { hints: { ...(count > 1 || inst.length > 1 ? { count, n: i + 1 } : {}) }, instanceIndex: i })
      })
      return
    }

    if (n.type === 'RailButton') {
      const od = num(n, 'outerDiameter'), id = num(n, 'innerDiameter'), total = num(n, 'totalHeight'), base = num(n, 'baseHeight'), flange = num(n, 'flangeHeight')
      if (!(od > 0) || !(total > 0)) { skipped.push({ id: n.id, name: n.name, type: n.type, reason: 'zero size' }); return }
      const ro = od / 2, rn = Math.min(ro, id > 0 ? id / 2 : ro * 0.6)
      const b = Math.min(base, total * 0.5), f = Math.min(flange, total - b)
      const prof = new Path([0, 0])
      prof.line([0, ro]).line([b, ro]).line([b, rn]).line([total - f, rn]).line([total - f, ro]).line([total, ro]).line([total, 0])
      const loop = orientCcw(prof.close())
      const parentPos = parent ? positionsOf(parent) : [{ x: 0, y: 0, z: 0 }]
      pos.forEach((p, i) => {
        const pj = parentPos[Math.min(parentPos.length - 1, Math.floor((i * parentPos.length) / pos.length))]
        const angle = Math.atan2(p.z - pj.z, p.y - pj.y)
        const dir = [0, Math.cos(angle), Math.sin(angle)]
        const ref = [0, -Math.sin(angle), Math.cos(angle)]
        add(n, { kind: 'revolve', origin: [p.x, p.y, p.z], axis: dir, ref, loop }, { hints: hint(i), instanceIndex: i })
      })
      return
    }
    skipped.push({ id: n.id, name: n.name, type: n.type, reason: 'no solid geometry' })
  }

  visit(tree, null, { stage: 1 })
  // names
  const used = new Map()
  for (const p of parts) {
    p.name = formatPartName(p.prefix, p.componentName, p.hints)
    used.set(p.name, (used.get(p.name) ?? 0) + 1)
  }
  return { parts, skipped, rocketName: safeLabel(tree.name || 'Rocket'), stageCount }
}

/** Is the loop (list of segments) valid for turning: every point has r >= 0 */
export function loopPoints(loop, curveSamples = 1) {
  const out = []
  for (const g of loop) {
    if (g.t === 'line') out.push(g.a)
    else out.push(...g.pts.slice(0, -1))
  }
  return out
}
export { v3 }
