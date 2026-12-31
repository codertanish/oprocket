// STEP (ISO 10303-21, AP214 "automotive design" flavour) writer for the solids built by model.js.
//
// Every part is one PRODUCT with one MANIFOLD_SOLID_BREP made of analytic faces:
//   revolved parts   -> PLANE / CYLINDRICAL_SURFACE / CONICAL_SURFACE faces, and SURFACE_OF_REVOLUTION (B-spline profile) for curved noses
//   fins             -> a polygon prism of PLANE faces
// Units are millimetres. The parts hang under one top-level product (the rocket) with identity placements, so a CAD
// system that flattens the assembly gets every part at its true position.

import { compressKnots, interpolateCubic, v3 } from './geom.js'

let MM = 1000 // output units per metre (set per writeStep call; 'mm' by default)

/** Real number in STEP syntax (always contains a decimal point). */
export function fmt(x) {
  if (!Number.isFinite(x)) throw new Error('non-finite number in STEP output')
  if (Math.abs(x) < 1e-12) return '0.'
  let s = Number(x.toPrecision(15)).toString()
  if (/e/i.test(s)) {
    let [m, e] = s.toUpperCase().split('E')
    if (!m.includes('.')) m += '.'
    return `${m}E${e}`
  }
  if (!s.includes('.')) s += '.'
  return s
}

/** STEP string literal: quotes doubled, backslashes doubled, non-ASCII as \X2\....\X0\ (ISO 10303-21 extended escape). */
export function str(s) {
  let out = ''
  let run = ''
  const flush = () => { if (run) { out += `\\X2\\${run}\\X0\\`; run = '' } }
  for (const ch of String(s ?? '')) {
    const cp = ch.codePointAt(0)
    if (cp > 126 || cp < 32) {
      if (cp > 0xffff) { const v = cp - 0x10000; run += (0xd800 + (v >> 10)).toString(16).toUpperCase().padStart(4, '0') + (0xdc00 + (v & 0x3ff)).toString(16).toUpperCase().padStart(4, '0') } // surrogate pair (UTF-16)
      else run += cp.toString(16).toUpperCase().padStart(4, '0')
      continue
    }
    flush()
    out += ch === "'" ? "''" : ch === '\\' ? '\\\\' : ch
  }
  flush()
  return `'${out}'`
}

class Entities {
  constructor() { this.lines = []; this.n = 0 }
  add(text) { this.n++; this.lines.push(`#${this.n}=${text};`); return this.n }
}

class GeomCache {
  constructor(E) { this.E = E; this.pts = new Map(); this.dirs = new Map() }
  point(p) { // metres in, written in mm
    const q = p.map((v) => Math.round(v * MM * 1e6) / 1e6)
    const k = q.join(',')
    let id = this.pts.get(k)
    if (!id) { id = this.E.add(`CARTESIAN_POINT('',(${q.map(fmt).join(',')}))`); this.pts.set(k, id) }
    return id
  }
  pointMm(p) { return this.point(p.map((v) => v / MM)) }
  dir(d) {
    const u = v3.norm(d)
    const q = u.map((v) => Math.round(v * 1e12) / 1e12)
    const k = q.join(',')
    let id = this.dirs.get(k)
    if (!id) { id = this.E.add(`DIRECTION('',(${q.map(fmt).join(',')}))`); this.dirs.set(k, id) }
    return id
  }
  axis2(origin, z, x) { return this.E.add(`AXIS2_PLACEMENT_3D('',#${this.point(origin)},#${this.dir(z)},#${this.dir(x)})`) }
}

/**
 * Emit the faces of one solid and return the MANIFOLD_SOLID_BREP entity id.
 * `solid` is in metres (see model.js); name goes on the solid.
 */
function emitSolid(E, G, solid, name) {
  const faces = solid.kind === 'revolve' ? revolveFaces(E, G, solid) : extrudeFaces(E, G, solid)
  const shell = E.add(`CLOSED_SHELL('',(${faces.map((f) => '#' + f).join(',')}))`)
  return E.add(`MANIFOLD_SOLID_BREP(${str(name)},#${shell})`)
}

// ------------------------------------------------------------------------------------ revolved solids

function revolveFaces(E, G, solid) {
  const a = v3.norm(solid.axis)
  const e1 = v3.norm(solid.ref)
  const O = solid.origin
  const at = (s, r) => [O[0] + s * a[0] + r * e1[0], O[1] + s * a[1] + r * e1[1], O[2] + s * a[2] + r * e1[2]] // phi = 0 (metres)
  const segs = solid.loop
  const n = segs.length
  const vertexOf = segs.map((g) => (g.t === 'line' ? g.a : g.pts[0]))
  // vertices (loop corners) and the circle edge through each corner that is off the axis
  const vid = new Array(n)
  const circ = new Array(n).fill(0)
  for (let i = 0; i < n; i++) {
    const [s, r] = vertexOf[i]
    vid[i] = E.add(`VERTEX_POINT('',#${G.point(at(s, r))})`)
    if (r > 1e-12) {
      const place = G.axis2([O[0] + s * a[0], O[1] + s * a[1], O[2] + s * a[2]], a, e1)
      const c = E.add(`CIRCLE('',#${place},${fmt(r * MM)})`)
      circ[i] = E.add(`EDGE_CURVE('',#${vid[i]},#${vid[i]},#${c},.T.)`)
    }
  }
  const oe = (edge, fwd) => E.add(`ORIENTED_EDGE('',*,*,#${edge},${fwd ? '.T.' : '.F.'})`)
  const loop = (edges) => E.add(`EDGE_LOOP('',(${edges.map((e) => '#' + e).join(',')}))`)
  const outerBound = (edges) => E.add(`FACE_OUTER_BOUND('',#${loop(edges)},.T.)`)
  const innerBound = (edges) => E.add(`FACE_BOUND('',#${loop(edges)},.T.)`)
  const faces = []
  const TOL = 1e-12

  for (let i = 0; i < n; i++) {
    const g = segs[i]
    const j = (i + 1) % n
    const A = vertexOf[i], B = vertexOf[j]
    if (A[1] <= TOL && B[1] <= TOL && g.t === 'line') continue // on the axis: no surface
    const ds = B[0] - A[0], dr = B[1] - A[1]

    if (g.t === 'line' && Math.abs(ds) < 1e-12) {
      // plane perpendicular to the axis: annulus or disc
      const sgn = dr > 0 ? 1 : -1
      const N = v3.scale(a, sgn)
      const plane = E.add(`PLANE('',#${G.axis2([O[0] + A[0] * a[0], O[1] + A[0] * a[1], O[2] + A[0] * a[2]], N, e1)})`)
      const bounds = []
      const outerIsStart = A[1] > B[1]
      bounds.push(outerBound([outerIsStart ? oe(circ[i], false) : oe(circ[j], true)]))
      const innerCirc = outerIsStart ? circ[j] : circ[i]
      if (innerCirc) bounds.push(innerBound([outerIsStart ? oe(circ[j], true) : oe(circ[i], false)]))
      faces.push(E.add(`ADVANCED_FACE('',(${bounds.map((b) => '#' + b).join(',')}),#${plane},.T.)`))
      continue
    }

    // seam edge at phi = 0
    let curve, sameSense
    let surface
    if (g.t === 'line') {
      const P0 = at(A[0], A[1]), P1 = at(B[0], B[1])
      const d = v3.sub(P1, P0)
      const len = v3.len(d)
      const vec = E.add(`VECTOR('',#${G.dir(d)},${fmt(len * MM)})`)
      curve = E.add(`LINE('',#${G.point(P0)},#${vec})`)
      if (Math.abs(dr) < 1e-12) {
        // cylinder
        surface = E.add(`CYLINDRICAL_SURFACE('',#${G.axis2(O, a, e1)},${fmt(A[1] * MM)})`)
        sameSense = ds < 0
      } else {
        const k = dr / ds // radius change per unit length along +axis
        const sigma = k > 0 ? 1 : -1
        const alpha = Math.atan(Math.abs(k))
        const z = v3.scale(a, sigma)
        const place = G.axis2([O[0] + A[0] * a[0], O[1] + A[0] * a[1], O[2] + A[0] * a[2]], z, e1)
        surface = E.add(`CONICAL_SURFACE('',#${place},${fmt(A[1] * MM)},${fmt(alpha)})`)
        // natural normal (away from the axis) in (s, r): (-sigma sin a, cos a); ours is (dr, -ds)
        const nat = [-sigma * Math.sin(alpha), Math.cos(alpha)]
        sameSense = nat[0] * dr + nat[1] * -ds > 0
      }
    } else {
      const pts3 = g.pts.map(([s, r]) => at(s, r))
      const spl = interpolateCubic(pts3.map((p) => p.map((v) => v * MM)))
      const { knots, mult } = compressKnots(spl.knots)
      curve = E.add(
        `B_SPLINE_CURVE_WITH_KNOTS('',${spl.degree},(${spl.ctrl.map((c) => '#' + G.pointMm(c)).join(',')}),.UNSPECIFIED.,.F.,.F.,(${mult.join(',')}),(${knots.map(fmt).join(',')}),.UNSPECIFIED.)`
      )
      const ax = E.add(`AXIS1_PLACEMENT('',#${G.point(O)},#${G.dir(a)})`)
      surface = E.add(`SURFACE_OF_REVOLUTION('',#${curve},#${ax})`)
      sameSense = false // the natural normal of a turned surface points to the left of the curve direction
    }
    const seam = E.add(`EDGE_CURVE('',#${vid[i]},#${vid[j]},#${curve},.T.)`)
    const edges = [oe(seam, true)]
    if (circ[j]) edges.push(oe(circ[j], true))
    edges.push(oe(seam, false))
    if (circ[i]) edges.push(oe(circ[i], false))
    const b = outerBound(edges)
    faces.push(E.add(`ADVANCED_FACE('',(#${b}),#${surface},${sameSense ? '.T.' : '.F.'})`))
  }
  return faces
}

// ------------------------------------------------------------------------------------ extruded solids

function extrudeFaces(E, G, solid) {
  const { origin, u, v, n: nrm, outline, t0, t1 } = solid
  const P = (p, w) => [origin[0] + p[0] * u[0] + p[1] * v[0] + w * nrm[0], origin[1] + p[0] * u[1] + p[1] * v[1] + w * nrm[1], origin[2] + p[0] * u[2] + p[1] * v[2] + w * nrm[2]]
  const m = outline.length
  const top = outline.map((p) => E.add(`VERTEX_POINT('',#${G.point(P(p, t1))})`))
  const bot = outline.map((p) => E.add(`VERTEX_POINT('',#${G.point(P(p, t0))})`))
  const line = (a, b, va, vb) => {
    const d = v3.sub(b, a)
    const vec = E.add(`VECTOR('',#${G.dir(d)},${fmt(v3.len(d) * MM)})`)
    const c = E.add(`LINE('',#${G.point(a)},#${vec})`)
    return E.add(`EDGE_CURVE('',#${va},#${vb},#${c},.T.)`)
  }
  const topE = [], botE = [], verE = []
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m
    topE.push(line(P(outline[i], t1), P(outline[j], t1), top[i], top[j]))
    botE.push(line(P(outline[i], t0), P(outline[j], t0), bot[i], bot[j]))
    verE.push(line(P(outline[i], t0), P(outline[i], t1), bot[i], top[i]))
  }
  const oe = (edge, fwd) => E.add(`ORIENTED_EDGE('',*,*,#${edge},${fwd ? '.T.' : '.F.'})`)
  const face = (edges, surf, sense = true) => {
    const l = E.add(`EDGE_LOOP('',(${edges.map((e) => '#' + e).join(',')}))`)
    const b = E.add(`FACE_OUTER_BOUND('',#${l},.T.)`)
    return E.add(`ADVANCED_FACE('',(#${b}),#${surf},${sense ? '.T.' : '.F.'})`)
  }
  const faces = []
  const ref = u
  faces.push(face(topE.map((e) => oe(e, true)), E.add(`PLANE('',#${G.axis2(P(outline[0], t1), nrm, ref)})`)))
  faces.push(face(botE.map((e) => oe(e, false)).reverse(), E.add(`PLANE('',#${G.axis2(P(outline[0], t0), v3.scale(nrm, -1), ref)})`)))
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m
    const d2 = [outline[j][0] - outline[i][0], outline[j][1] - outline[i][1]]
    const dl = Math.hypot(d2[0], d2[1])
    const d3 = v3.add(v3.scale(u, d2[0] / dl), v3.scale(v, d2[1] / dl))
    const outward = v3.cross(d3, nrm)
    const plane = E.add(`PLANE('',#${G.axis2(P(outline[i], t0), outward, d3)})`)
    faces.push(face([oe(botE[i], true), oe(verE[j], true), oe(topE[i], false), oe(verE[i], false)], plane))
  }
  return faces
}

// ------------------------------------------------------------------------------------ file

/**
 * parts: [{ name, solid, color?: '#rrggbb', description?: string }]  (solids in metres, already in the output frame)
 * opts: { rocketName, structure: 'assembly' | 'flat', fileName, note, timestamp (Date), lengthUnit: 'mm' (default) | 'in' | 'm' }
 */
export function writeStep(parts, opts = {}) {
  const unit = opts.lengthUnit ?? 'mm'
  if (!['mm', 'in', 'm'].includes(unit)) throw new Error(`Unknown STEP length unit '${unit}' (use mm, in or m)`)
  MM = { mm: 1000, in: 1 / 0.0254, m: 1 }[unit]
  const E = new Entities()
  const G = new GeomCache(E)
  const structure = opts.structure === 'flat' ? 'flat' : 'assembly'
  const rocketName = opts.rocketName || 'Rocket'

  const app = E.add(`APPLICATION_CONTEXT('core data for automotive mechanical design processes')`)
  E.add(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,#${app})`)
  const pctx = E.add(`PRODUCT_CONTEXT('',#${app},'mechanical')`)
  const pdctx = E.add(`PRODUCT_DEFINITION_CONTEXT('part definition',#${app},'design')`)
  let lu
  if (unit === 'in') {
    const dim = E.add('DIMENSIONAL_EXPONENTS(1.,0.,0.,0.,0.,0.,0.)')
    const mm = E.add('(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))')
    const meas = E.add(`LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(25.4),#${mm})`)
    lu = E.add(`(CONVERSION_BASED_UNIT('INCH',#${meas})LENGTH_UNIT()NAMED_UNIT(#${dim}))`)
  } else lu = E.add(unit === 'm' ? '(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT($,.METRE.))' : `(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))`)
  const au = E.add(`(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))`)
  const su = E.add(`(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())`)
  const unc = E.add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-05),#${lu},'distance_accuracy_value','confusion accuracy')`)
  const ctx = E.add(`(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#${unc}))GLOBAL_UNIT_ASSIGNED_CONTEXT((#${lu},#${au},#${su}))REPRESENTATION_CONTEXT('Context #1','3D Context with UNIT and UNCERTAINTY'))`)
  const origin = G.axis2([0, 0, 0], [0, 0, 1], [1, 0, 0])

  const product = (id, name, description, repItems, brepType) => {
    const p = E.add(`PRODUCT(${str(id)},${str(name)},${str(description)},(#${pctx}))`)
    const pdf = E.add(`PRODUCT_DEFINITION_FORMATION('','',#${p})`)
    const pd = E.add(`PRODUCT_DEFINITION('design','',#${pdf},#${pdctx})`)
    const pds = E.add(`PRODUCT_DEFINITION_SHAPE('','',#${pd})`)
    const rep = E.add(`${brepType}(${str(name)},(${repItems.map((i) => '#' + i).join(',')}),#${ctx})`)
    E.add(`SHAPE_DEFINITION_REPRESENTATION(#${pds},#${rep})`)
    E.add(`PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(#${p}))`)
    return { p, pd, pds, rep }
  }

  const styled = []
  const made = []
  parts.forEach((part, idx) => {
    const brep = emitSolid(E, G, part.solid, part.name)
    const own = G.axis2([0, 0, 0], [0, 0, 1], [1, 0, 0])
    const prod = product(`P${String(idx + 1).padStart(4, '0')}`, part.name, part.description ?? '', [own, brep], 'ADVANCED_BREP_SHAPE_REPRESENTATION')
    made.push({ ...prod, own })
    const m = /^#?([0-9a-f]{6})$/i.exec((part.color ?? '').replace('#', ''))
    if (m) {
      const c = parseInt(m[1], 16)
      const col = E.add(`COLOUR_RGB('',${fmt(((c >> 16) & 255) / 255)},${fmt(((c >> 8) & 255) / 255)},${fmt((c & 255) / 255)})`)
      const fac = E.add(`FILL_AREA_STYLE_COLOUR('',#${col})`)
      const fas = E.add(`FILL_AREA_STYLE('',(#${fac}))`)
      const sfa = E.add(`SURFACE_STYLE_FILL_AREA(#${fas})`)
      const sss = E.add(`SURFACE_SIDE_STYLE('',(#${sfa}))`)
      const ssu = E.add(`SURFACE_STYLE_USAGE(.BOTH.,#${sss})`)
      const psa = E.add(`PRESENTATION_STYLE_ASSIGNMENT((#${ssu}))`)
      styled.push(E.add(`STYLED_ITEM('',(#${psa}),#${brep})`))
    }
  })

  if (structure === 'assembly') {
    const topAxis = G.axis2([0, 0, 0], [0, 0, 1], [1, 0, 0])
    const top = product('ROCKET', rocketName, opts.note ?? '', [topAxis], 'SHAPE_REPRESENTATION')
    made.forEach((m, idx) => {
      const nauo = E.add(`NEXT_ASSEMBLY_USAGE_OCCURRENCE(${str('NAUO' + (idx + 1))},${str(parts[idx].name)},'',#${top.pd},#${m.pd},$)`)
      const itd = E.add(`ITEM_DEFINED_TRANSFORMATION('','',#${m.own},#${topAxis})`)
      const rr = E.add(`(REPRESENTATION_RELATIONSHIP('','',#${m.rep},#${top.rep})REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(#${itd})SHAPE_REPRESENTATION_RELATIONSHIP())`)
      const pds = E.add(`PRODUCT_DEFINITION_SHAPE('','',#${nauo})`)
      E.add(`CONTEXT_DEPENDENT_SHAPE_REPRESENTATION(#${rr},#${pds})`)
    })
  }
  if (styled.length) E.add(`MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',(${styled.map((s) => '#' + s).join(',')}),#${ctx})`)

  const stamp = (opts.timestamp ?? new Date()).toISOString().replace(/\.\d+Z$/, '')
  const header = [
    'ISO-10303-21;',
    'HEADER;',
    `FILE_DESCRIPTION((${str('OPRocket CAD export')},${str(opts.note ?? 'Units: millimetres. Rocket axis: see part names / docs/CAD.md')}),'2;1');`,
    `FILE_NAME(${str(opts.fileName ?? 'rocket.step')},${str(stamp)},(${str('OPRocket')}),(${str('')}),${str('OPRocket CAD 1.0')},${str('OPRocket')},${str('')});`,
    `FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));`,
    'ENDSEC;',
    'DATA;'
  ]
  return [...header, ...E.lines, 'ENDSEC;', 'END-ISO-10303-21;', ''].join('\n')
}
