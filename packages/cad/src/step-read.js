// STEP (ISO 10303-21) reader: product structure + B-rep solids -> "shapes" (named point clouds with their planar / turned faces).
// It reads what Onshape, FreeCAD/OpenCascade, SolidWorks, Fusion... write for solid parts (AP203 / AP214 / AP242):
// analytic surfaces, B-spline surfaces and curves, assemblies with placements, units. It does not tessellate faces; the
// importer only needs boundary curves (sampled), exact planar loops and the surface types.

import { bsplineEval, expandKnots, m3, v3, xf } from './geom.js'

// ------------------------------------------------------------------------------------ tokenizer / parser

export function decodeStepString(s) {
  // \X2\0041\X0\ (UTF-16), \X4\..\X0\ (UTF-32), \X\41 (ISO 8859-1), \S\x, \P?\ ignored
  return s
    .replace(/\\X2\\((?:[0-9A-Fa-f]{4})+)\\X0\\/g, (_, h) => String.fromCharCode(...h.match(/.{4}/g).map((x) => parseInt(x, 16))))
    .replace(/\\X4\\((?:[0-9A-Fa-f]{8})+)\\X0\\/g, (_, h) => String.fromCodePoint(...h.match(/.{8}/g).map((x) => parseInt(x, 16))))
    .replace(/\\X\\([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\S\\(.)/g, (_, c) => String.fromCharCode(c.charCodeAt(0) + 128))
    .replace(/\\P[A-I]\\/g, '')
    .replace(/\\\\/g, '\\')
}

class Scanner {
  constructor(text) { this.t = text; this.i = 0 }
  ws() {
    const t = this.t
    for (;;) {
      const c = t.charCodeAt(this.i)
      if (c === 32 || c === 10 || c === 13 || c === 9) this.i++
      else if (c === 47 && t.charCodeAt(this.i + 1) === 42) { const e = t.indexOf('*/', this.i + 2); this.i = e < 0 ? t.length : e + 2 }
      else break
    }
  }
  peek() { this.ws(); return this.t[this.i] }
  value() {
    this.ws()
    const t = this.t
    const c = t[this.i]
    if (c === '#') {
      let j = this.i + 1
      while (t.charCodeAt(j) >= 48 && t.charCodeAt(j) <= 57) j++
      const id = Number(t.slice(this.i + 1, j)); this.i = j
      return { r: id }
    }
    if (c === "'") {
      let j = this.i + 1, out = ''
      for (;;) {
        const q = t.indexOf("'", j)
        if (q < 0) { out += t.slice(j); j = t.length; break }
        out += t.slice(j, q)
        if (t[q + 1] === "'") { out += "'"; j = q + 2 } else { j = q + 1; break }
      }
      this.i = j
      return decodeStepString(out)
    }
    if (c === '.') { const e = t.indexOf('.', this.i + 1); const v = t.slice(this.i + 1, e); this.i = e + 1; return { e: v.toUpperCase() } }
    if (c === '$') { this.i++; return null }
    if (c === '*') { this.i++; return '*' }
    if (c === '(') {
      this.i++
      const arr = []
      for (;;) {
        this.ws()
        if (t[this.i] === ')') { this.i++; break }
        if (t[this.i] === ',') { this.i++; continue }
        if (this.i >= t.length) break
        arr.push(this.value())
      }
      return arr
    }
    if (c === '-' || c === '+' || (c >= '0' && c <= '9')) {
      let j = this.i + 1
      while (j < t.length && /[0-9.eE+\-]/.test(t[j])) j++
      const v = Number(t.slice(this.i, j)); this.i = j
      return v
    }
    // typed parameter: NAME(args)
    let j = this.i
    while (j < t.length && /[A-Za-z0-9_]/.test(t[j])) j++
    if (j === this.i) { this.i++; return null }
    const name = t.slice(this.i, j); this.i = j
    this.ws()
    if (t[this.i] === '(') { const v = this.value(); return { type: name.toUpperCase(), v } }
    return { type: name.toUpperCase(), v: [] }
  }
  simple() {
    this.ws()
    const t = this.t
    let j = this.i
    while (j < t.length && /[A-Za-z0-9_]/.test(t[j])) j++
    const name = t.slice(this.i, j).toUpperCase(); this.i = j
    this.ws()
    const args = t[this.i] === '(' ? this.value() : []
    return { name, args }
  }
}

/** Parse a STEP file into { header, schema, ents: Map(id -> {id, name, args, parts}) }. */
export function parseStepText(text) {
  if (!/ISO-10303-21/.test(text.slice(0, 400))) throw new Error('This is not a STEP file (ISO-10303-21 header missing).')
  const di = text.search(/\bDATA\s*;/)
  if (di < 0) throw new Error('STEP file has no DATA section.')
  const header = text.slice(0, di)
  const schema = /FILE_SCHEMA\s*\(\s*\(\s*'([^']*)'/i.exec(header)?.[1] ?? ''
  const sc = new Scanner(text)
  sc.i = text.indexOf(';', di) + 1
  const ents = new Map()
  for (;;) {
    sc.ws()
    if (sc.i >= text.length) break
    if (text.startsWith('ENDSEC', sc.i)) break
    if (text[sc.i] !== '#') { const nx = text.indexOf(';', sc.i); if (nx < 0) break; sc.i = nx + 1; continue }
    const idv = sc.value()
    sc.ws()
    if (text[sc.i] !== '=') { const nx = text.indexOf(';', sc.i); if (nx < 0) break; sc.i = nx + 1; continue }
    sc.i++
    sc.ws()
    let parts
    if (text[sc.i] === '(') {
      sc.i++
      parts = []
      for (;;) { sc.ws(); if (text[sc.i] === ')' || sc.i >= text.length) { sc.i++; break } parts.push(sc.simple()) }
    } else parts = [sc.simple()]
    const nx = text.indexOf(';', sc.i); sc.i = nx < 0 ? text.length : nx + 1
    ents.set(idv.r, { id: idv.r, name: parts[0].name, args: parts[0].args, parts })
  }
  return { header, schema, ents }
}

// ------------------------------------------------------------------------------------ geometry evaluation

const isRef = (v) => v && typeof v === 'object' && !Array.isArray(v) && 'r' in v
const isEnum = (v, e) => v && typeof v === 'object' && v.e === e

class Model {
  constructor(parsed) {
    this.ents = parsed.ents
    this.schema = parsed.schema
    this.header = parsed.header
    this.cache = new Map()
    this.warnings = new Set()
  }
  e(ref) { return isRef(ref) ? this.ents.get(ref.r) : undefined }
  part(ent, name) { return ent?.parts.find((p) => p.name === name) }
  point(ref) { const e = this.e(ref); return e && e.name === 'CARTESIAN_POINT' ? e.args[1].map(Number) : [0, 0, 0] }
  dir(ref) { const e = this.e(ref); return e && e.name === 'DIRECTION' ? v3.norm(e.args[1].map(Number)) : [0, 0, 1] }
  /** AXIS2_PLACEMENT_3D -> {o, z, x, y} */
  placement(ref) {
    const e = this.e(ref)
    if (!e || !/^AXIS2_PLACEMENT_3D$|^AXIS1_PLACEMENT$/.test(e.name)) return { o: [0, 0, 0], z: [0, 0, 1], x: [1, 0, 0], y: [0, 1, 0] }
    const o = this.point(e.args[1])
    const z = e.args[2] ? this.dir(e.args[2]) : [0, 0, 1]
    let x = e.args[3] ? this.dir(e.args[3]) : null
    if (!x || Math.abs(v3.dot(x, z)) > 0.999999) x = Math.abs(z[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]
    x = v3.norm(v3.sub(x, v3.scale(z, v3.dot(x, z))))
    return { o, z, x, y: v3.cross(z, x) }
  }
}

/** Sample a circle/ellipse arc between two points, in the direction implied by `ccw`. */
function sampleConic(pl, a, b, p1, p2, ccw, full) {
  const ang = (p) => { const d = v3.sub(p, pl.o); return Math.atan2(v3.dot(d, pl.y) / b, v3.dot(d, pl.x) / a) }
  const t1 = ang(p1)
  let span
  if (full) span = ccw ? 2 * Math.PI : -2 * Math.PI
  else {
    let t2 = ang(p2)
    if (ccw) { while (t2 <= t1) t2 += 2 * Math.PI; span = t2 - t1 } else { while (t2 >= t1) t2 -= 2 * Math.PI; span = t2 - t1 }
  }
  const n = Math.max(2, Math.ceil(Math.abs(span) / (Math.PI / 36)))
  const pts = []
  for (let i = 0; i <= n; i++) {
    const t = t1 + (span * i) / n
    const c = Math.cos(t) * a, s = Math.sin(t) * b
    pts.push([pl.o[0] + c * pl.x[0] + s * pl.y[0], pl.o[1] + c * pl.x[1] + s * pl.y[1], pl.o[2] + c * pl.x[2] + s * pl.y[2]])
  }
  pts[0] = p1; if (!full) pts[n] = p2
  return pts
}

function bsplineData(M, ent) {
  // simple entity: B_SPLINE_CURVE_WITH_KNOTS(name, degree, ctrl, form, closed, selfint, mult, knots, spec)
  // complex entity: (B_SPLINE_CURVE(degree, ctrl, form, closed, selfint) B_SPLINE_CURVE_WITH_KNOTS(mult, knots, spec) RATIONAL_B_SPLINE_CURVE(weights) ...)
  const simple = ent.parts.length === 1 ? ent.parts[0] : null
  const base = simple ?? M.part(ent, 'B_SPLINE_CURVE')
  if (!base) return null
  const off = simple ? 1 : 0
  const degree = Number(base.args[off])
  const ctrl = (base.args[off + 1] ?? []).map((r) => M.point(r))
  let U
  const kn = simple ? (simple.name === 'B_SPLINE_CURVE_WITH_KNOTS' ? { mult: simple.args[6], knots: simple.args[7] } : null) : (() => { const k = M.part(ent, 'B_SPLINE_CURVE_WITH_KNOTS'); return k ? { mult: k.args[0], knots: k.args[1] } : null })()
  if (kn) U = expandKnots((kn.knots ?? []).map(Number), (kn.mult ?? []).map(Number))
  else {
    // uniform / quasi-uniform / bezier without explicit knots: clamped uniform
    const n = ctrl.length
    U = []
    for (let i = 0; i <= degree; i++) U.push(0)
    for (let i = 1; i < n - degree; i++) U.push(i)
    for (let i = 0; i <= degree; i++) U.push(n - degree)
  }
  const rat = M.part(ent, 'RATIONAL_B_SPLINE_CURVE')
  const w = rat ? (rat.args[0] ?? []).map(Number) : null
  return { degree, ctrl, U, w }
}

/** Polyline of an EDGE_CURVE, running from its start vertex to its end vertex. */
function sampleEdge(M, edgeEnt) {
  const hit = M.cache.get(edgeEnt.id)
  if (hit) return hit
  const [, v1r, v2r, geomRef, same] = edgeEnt.args
  const vp = (r) => { const v = M.e(r); return v && v.name === 'VERTEX_POINT' ? M.point(v.args[1]) : [0, 0, 0] }
  const p1 = vp(v1r), p2 = vp(v2r)
  const sense = !isEnum(same, 'F')
  let ge = M.e(geomRef)
  let pts = [p1, p2]
  let full = false
  // unwrap SURFACE_CURVE / SEAM_CURVE / TRIMMED_CURVE / COMPOSITE...
  for (let k = 0; k < 5 && ge && ['SURFACE_CURVE', 'SEAM_CURVE', 'INTERSECTION_CURVE', 'TRIMMED_CURVE', 'BOUNDED_SURFACE_CURVE'].includes(ge.name); k++) {
    ge = M.e(ge.name === 'TRIMMED_CURVE' ? ge.args[1] : ge.args[1])
  }
  if (ge) {
    const close = Math.hypot(...v3.sub(p1, p2)) < 1e-9 * Math.max(1, Math.hypot(...p1))
    if (ge.name === 'LINE') pts = [p1, p2]
    else if (ge.name === 'CIRCLE' || ge.name === 'ELLIPSE') {
      const pl = M.placement(ge.args[1])
      const a = Number(ge.args[2]), b = ge.name === 'ELLIPSE' ? Number(ge.args[3]) : a
      full = close
      pts = sampleConic(pl, a, b, p1, p2, sense, close)
      pts.circle = close ? { o: pl.o, n: pl.z, r: Math.max(a, b), ellipse: ge.name === 'ELLIPSE' } : null
    } else if (ge.parts.some((p) => p.name.startsWith('B_SPLINE_CURVE'))) {
      const d = bsplineData(M, ge)
      if (d && d.ctrl.length > d.degree) {
        const u0 = d.U[d.degree], u1 = d.U[d.ctrl.length]
        const N = Math.max(32, d.ctrl.length * 8)
        const all = []
        for (let i = 0; i <= N; i++) all.push(bsplineEval(d.degree, d.U, d.ctrl, u0 + ((u1 - u0) * i) / N, d.w))
        const nearest = (p) => { let bi = 0, bd = Infinity; all.forEach((q, i) => { const dd = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2; if (dd < bd) { bd = dd; bi = i } }); return bi }
        let i1 = nearest(p1), i2 = nearest(p2)
        if (close) { i1 = 0; i2 = N }
        if (!sense && !close) { /* geometry runs v2 -> v1; the slice below is direction agnostic */ }
        const seg = i1 <= i2 ? all.slice(i1, i2 + 1) : all.slice(i2, i1 + 1).reverse()
        pts = seg.length >= 2 ? seg : [p1, p2]
        pts[0] = p1; pts[pts.length - 1] = p2
      }
    } else if (ge.name === 'POLYLINE') pts = (ge.args[1] ?? []).map((r) => M.point(r))
    else if (ge.name === 'COMPOSITE_CURVE') pts = [p1, p2]
  }
  M.cache.set(edgeEnt.id, pts)
  return pts
}

function loopPolyline(M, loopEnt) {
  const pts = []
  const circles = []
  if (!loopEnt) return { pts, circles }
  if (loopEnt.name === 'EDGE_LOOP') {
    for (const r of loopEnt.args[1] ?? []) {
      const oe = M.e(r)
      if (!oe) continue
      const edge = M.e(oe.args[3])
      if (!edge) continue
      let seg = edge.name === 'EDGE_CURVE' ? sampleEdge(M, edge) : []
      if (seg.circle) circles.push(seg.circle)
      const fwd = !isEnum(oe.args[4], 'F')
      if (!fwd) seg = seg.slice().reverse()
      for (let i = pts.length ? 1 : 0; i < seg.length; i++) pts.push(seg[i])
    }
  } else if (loopEnt.name === 'POLY_LOOP') for (const r of loopEnt.args[1] ?? []) pts.push(M.point(r))
  else if (loopEnt.name === 'VERTEX_LOOP') { const v = M.e(loopEnt.args[1]); if (v) pts.push(M.point(v.args[1])) }
  return { pts, circles }
}

function surfaceInfo(M, surfRef) {
  const s = M.e(surfRef)
  if (!s) return { kind: 'other' }
  switch (s.name) {
    case 'PLANE': { const pl = M.placement(s.args[1]); return { kind: 'plane', o: pl.o, z: pl.z } }
    case 'CYLINDRICAL_SURFACE': { const pl = M.placement(s.args[1]); return { kind: 'cylinder', o: pl.o, z: pl.z, r: Number(s.args[2]) } }
    case 'CONICAL_SURFACE': { const pl = M.placement(s.args[1]); return { kind: 'cone', o: pl.o, z: pl.z, r: Number(s.args[2]), semi: Number(s.args[3]) } }
    case 'SPHERICAL_SURFACE': { const pl = M.placement(s.args[1]); return { kind: 'sphere', o: pl.o, z: pl.z, r: Number(s.args[2]) } }
    case 'TOROIDAL_SURFACE': { const pl = M.placement(s.args[1]); return { kind: 'torus', o: pl.o, z: pl.z, r: Number(s.args[2]), r2: Number(s.args[3]) } }
    case 'SURFACE_OF_REVOLUTION': { const pl = M.placement(s.args[2]); return { kind: 'revolution', o: pl.o, z: pl.z } }
    case 'SURFACE_OF_LINEAR_EXTRUSION': return { kind: 'extrusion' }
    default: return { kind: s.parts.some((p) => p.name.startsWith('B_SPLINE_SURFACE')) ? 'bspline' : 'other' }
  }
}

function shellFaces(M, ent) {
  if (!ent) return []
  if (ent.name === 'CLOSED_SHELL' || ent.name === 'OPEN_SHELL') return (ent.args[1] ?? []).map((r) => M.e(r)).filter(Boolean)
  return []
}

/** Faces of a solid entity (MANIFOLD_SOLID_BREP, BREP_WITH_VOIDS, SHELL_BASED_SURFACE_MODEL...). */
function solidFaces(M, ent) {
  if (ent.parts.some((p) => p.name === 'MANIFOLD_SOLID_BREP') || ent.name === 'MANIFOLD_SOLID_BREP' || ent.name === 'BREP_WITH_VOIDS') {
    const base = M.part(ent, 'MANIFOLD_SOLID_BREP') ?? ent
    const outer = M.e(base.args[1])
    const faces = shellFaces(M, outer)
    if (ent.name === 'BREP_WITH_VOIDS') for (const v of ent.args[2] ?? []) { const o = M.e(v); const sh = o && M.e(o.args[1]); faces.push(...shellFaces(M, sh)) }
    return faces
  }
  if (ent.name === 'SHELL_BASED_SURFACE_MODEL') {
    const faces = []
    for (const r of ent.args[1] ?? []) { const sh = M.e(r); const inner = sh && (sh.name === 'CLOSED_SHELL' || sh.name === 'OPEN_SHELL' ? sh : M.e(sh.args?.[1])); faces.push(...shellFaces(M, inner)) }
    return faces
  }
  return []
}

/** Build the shape summary of one solid in file units. Returns null when the entity carries no faces. */
function buildShape(M, ent, T) {
  const faces = solidFaces(M, ent)
  if (!faces.length) return null
  const pts = []
  const fr = []
  const bb = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }
  const grow = (p) => { for (let i = 0; i < 3; i++) { if (p[i] < bb.min[i]) bb.min[i] = p[i]; if (p[i] > bb.max[i]) bb.max[i] = p[i] } }
  const seen = new Set()
  const tp = (p) => xf.apply(T, p)
  for (const f of faces) {
    if (!/FACE/.test(f.name)) continue
    const surf = surfaceInfo(M, f.args[2])
    const sameSense = !isEnum(f.args[3], 'F')
    const loops = []
    for (const br of f.args[1] ?? []) {
      const b = M.e(br)
      if (!b) continue
      const lp = loopPolyline(M, M.e(b.args[1]))
      const outer = b.name === 'FACE_OUTER_BOUND'
      const poly = lp.pts.map(tp)
      loops.push({ outer, pts: poly })
      for (const c of lp.circles) {
        const o = tp(c.o), nn = xf.applyDir(T, c.n)
        // exact extent of a full circle
        for (let k = 0; k < 3; k++) { const e = c.r * Math.sqrt(Math.max(0, 1 - nn[k] * nn[k])); const lo = [...o], hi = [...o]; lo[k] -= e; hi[k] += e; grow(lo); grow(hi) }
      }
      for (const p of poly) { grow(p) }
      for (let i = 0; i < poly.length; i++) { const k = poly[i].map((v) => Math.round(v * 1e6)).join(','); if (!seen.has(k)) { seen.add(k); pts.push(poly[i]) } }
    }
    const rec = { kind: surf.kind, loops }
    if (surf.o) rec.o = tp(surf.o)
    if (surf.z) { rec.z = v3.norm(xf.applyDir(T, surf.z)); if (surf.kind === 'plane') rec.normal = sameSense ? rec.z : v3.scale(rec.z, -1) }
    if (surf.r !== undefined) rec.r = surf.r
    if (surf.semi !== undefined) rec.semi = surf.semi
    fr.push(rec)
  }
  if (!pts.length) return null
  // the grown bbox already includes exact circle extents; points alone would under-estimate it
  return { points: pts, bbox: bb, faces: fr }
}

// ------------------------------------------------------------------------------------ product structure

function unitScale(M) {
  // find a LENGTH_UNIT with SI_UNIT or CONVERSION_BASED_UNIT
  // the unit the geometric contexts use comes first (a conversion-based unit like INCH is defined in terms of a plain millimetre unit)
  const used = []
  for (const e of M.ents.values()) {
    const g = M.part(e, 'GLOBAL_UNIT_ASSIGNED_CONTEXT')
    if (g) for (const r of g.args[0] ?? []) { const u = M.ents.get(r?.r); if (u) used.push(u) }
  }
  for (const e of [...used, ...M.ents.values()]) {
    if (!e.parts.some((p) => p.name === 'LENGTH_UNIT')) continue
    const si = M.part(e, 'SI_UNIT')
    if (si) {
      const prefix = si.args[0]?.e
      const f = { MILLI: 1e-3, CENTI: 1e-2, KILO: 1e3, MICRO: 1e-6, DECI: 1e-1, NANO: 1e-9 }[prefix] ?? 1
      return { scale: f, name: prefix ? prefix.toLowerCase() + 'metre' : 'metre' }
    }
    const cb = M.part(e, 'CONVERSION_BASED_UNIT')
    if (cb) {
      const name = String(cb.args[0] ?? '').toLowerCase()
      const ms = M.e(cb.args[1]?.r !== undefined ? cb.args[1] : null)
      const factor = ms?.args?.[0]?.v?.[0]
      if (name.includes('inch')) return { scale: 0.0254, name: 'inch' }
      if (name.includes('foot')) return { scale: 0.3048, name: 'foot' }
      if (typeof factor === 'number') return { scale: factor, name }
    }
  }
  return { scale: 0.001, name: 'millimetre (assumed: no unit found)', assumed: true }
}

/** AXIS2_PLACEMENT_3D -> rigid transform taking the local frame to the world. */
function frameToXf(pl) { return { m: m3.fromColumns(pl.x, pl.y, pl.z), t: pl.o } }

/**
 * Read a STEP file. Returns
 * { unit:{scale,name,assumed}, schema, parts:[{ name, description, productId, solidIndex, shape }], warnings[] }
 * where every shape is in METRES in the frame of the file (assembly placements applied).
 */
export function readStep(text) {
  const parsed = parseStepText(text)
  const M = new Model(parsed)
  const unit = unitScale(M)
  const warnings = []
  const ents = [...M.ents.values()]

  // product definitions
  const pdInfo = new Map() // pd id -> {name, desc, productId}
  for (const e of ents) {
    if (e.name !== 'PRODUCT_DEFINITION') continue
    const pdf = M.e(e.args[2])
    const prod = pdf && (M.e(pdf.args[2]) ?? null)
    const prodEnt = prod && prod.name === 'PRODUCT' ? prod : pdf && M.e(pdf.args[2])
    if (prodEnt) pdInfo.set(e.id, { name: String(prodEnt.args[1] || prodEnt.args[0] || ''), desc: String(prodEnt.args[2] ?? ''), productId: String(prodEnt.args[0] ?? '') })
    else pdInfo.set(e.id, { name: '', desc: '', productId: '' })
  }
  // product definition shape -> definition
  const pdsToDef = new Map()
  for (const e of ents) if (e.name === 'PRODUCT_DEFINITION_SHAPE' && isRef(e.args[2])) pdsToDef.set(e.id, e.args[2].r)
  // pd -> representations
  const pdReps = new Map()
  for (const e of ents) {
    if (e.name !== 'SHAPE_DEFINITION_REPRESENTATION') continue
    const def = pdsToDef.get(e.args[0]?.r)
    if (!def) continue
    const list = pdReps.get(def) ?? []
    list.push(e.args[1].r)
    pdReps.set(def, list)
  }
  // assembly relations
  const children = new Map() // parent pd -> [{child pd, nauoId}]
  const nauos = new Map()
  for (const e of ents) {
    if (e.name !== 'NEXT_ASSEMBLY_USAGE_OCCURRENCE' && e.name !== 'ASSEMBLY_COMPONENT_USAGE' && e.name !== 'PROMISSORY_USAGE_OCCURRENCE') continue
    const a = { id: e.id, parent: e.args[3]?.r, child: e.args[4]?.r, name: String(e.args[1] ?? e.args[0] ?? '') }
    nauos.set(e.id, a)
    if (!children.has(a.parent)) children.set(a.parent, [])
    children.get(a.parent).push(a)
  }
  // placement of each NAUO: child frame -> parent frame
  const nauoXf = new Map()
  for (const e of ents) {
    if (e.name !== 'CONTEXT_DEPENDENT_SHAPE_REPRESENTATION') continue
    const rr = M.e(e.args[0])
    const pds = M.e(e.args[1])
    const nauoId = pds && pdsToDef.get(pds.id)
    if (!rr || !nauoId || !nauos.has(nauoId)) continue
    const rrwt = M.part(rr, 'REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION')
    const base = M.part(rr, 'REPRESENTATION_RELATIONSHIP') ?? rr.parts[0]
    const tr = rrwt ? M.e(rrwt.args[0]) : null
    if (!tr || tr.name !== 'ITEM_DEFINED_TRANSFORMATION') continue
    const A = frameToXf(M.placement(tr.args[2])), B = frameToXf(M.placement(tr.args[3]))
    const a = nauos.get(nauoId)
    const childReps = new Set(pdReps.get(a.child) ?? [])
    const rep1 = base.args[2]?.r
    // rep1 is normally the child's representation: child frame (A) is placed at B in the parent
    const child2parent = childReps.has(rep1) || !childReps.size ? xf.compose(B, xf.invert(A)) : xf.compose(A, xf.invert(B))
    nauoXf.set(nauoId, child2parent)
  }

  const out = []
  const emitted = new Set()
  const emitRep = (repId, T, info, depth, mapping) => {
    const rep = M.e({ r: repId })
    if (!rep) return
    let k = 0
    const items = (rep.parts.find((p) => p.args.some(Array.isArray))?.args.find(Array.isArray) ?? rep.args[1] ?? [])
    for (const it of items) {
      const item = M.e(it)
      if (!item) continue
      if (item.name === 'MAPPED_ITEM') {
        const src = M.e(item.args[1])
        const tgt = frameToXf(M.placement(item.args[2]))
        const org = src ? frameToXf(M.placement(src.args[0])) : xf.identity()
        if (src && depth < 12) emitRep(src.args[1].r, xf.compose(T, xf.compose(tgt, xf.invert(org))), info, depth + 1, true)
        continue
      }
      const sh = buildShape(M, item, T)
      if (!sh) {
        if (/SHELL_BASED|TESSELLATED|FACETED/.test(item.name)) warnings.push(`'${info.name || item.name}': ${item.name} geometry is not supported (needs a B-rep solid)`)
        continue
      }
      emitted.add(item.id)
      out.push({ name: info.name || String(item.args[0] || ''), description: info.desc, productId: info.productId, solidIndex: k++, solidName: String(item.args[0] ?? ''), shape: sh })
    }
  }
  const visitPd = (pd, T, depth) => {
    if (depth > 12) return
    const info = pdInfo.get(pd) ?? { name: '', desc: '', productId: '' }
    for (const repId of pdReps.get(pd) ?? []) emitRep(repId, T, info, depth, false)
    for (const c of children.get(pd) ?? []) {
      const rel = nauoXf.get(c.id) ?? xf.identity()
      visitPd(c.child, xf.compose(T, rel), depth + 1)
    }
  }
  const childSet = new Set()
  for (const list of children.values()) for (const c of list) childSet.add(c.child)
  const roots = [...pdInfo.keys()].filter((id) => !childSet.has(id))
  for (const r of roots) visitPd(r, xf.identity(), 0)
  const assemblyRoots = roots.filter((id) => (children.get(id) ?? []).length)
  const rootName = assemblyRoots.length === 1 ? pdInfo.get(assemblyRoots[0])?.name ?? '' : ''
  // solids that no product points at (bare geometry files)
  for (const e of ents) {
    if (emitted.has(e.id)) continue
    if (e.name !== 'MANIFOLD_SOLID_BREP' && e.name !== 'BREP_WITH_VOIDS') continue
    const sh = buildShape(M, e, xf.identity())
    if (sh) out.push({ name: String(e.args[0] ?? ''), description: '', productId: '', solidIndex: 0, solidName: String(e.args[0] ?? ''), shape: sh })
  }
  // to metres
  const k = unit.scale
  for (const p of out) {
    const s = p.shape
    s.points = s.points.map((q) => [q[0] * k, q[1] * k, q[2] * k])
    s.bbox = { min: s.bbox.min.map((v) => v * k), max: s.bbox.max.map((v) => v * k) }
    for (const f of s.faces) {
      if (f.o) f.o = f.o.map((v) => v * k)
      if (f.r !== undefined) f.r *= k
      if (f.r2 !== undefined) f.r2 *= k
      for (const l of f.loops) l.pts = l.pts.map((q) => [q[0] * k, q[1] * k, q[2] * k])
    }
  }
  if (!out.length) warnings.push('No solid bodies were found in this STEP file.')
  return { unit, schema: parsed.schema, parts: out, warnings, rootName }
}
