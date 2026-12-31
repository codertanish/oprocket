// Triangle meshes of the model.js solids (for STL) and the STL writers.

import { v3 } from './geom.js'

/** Triangulate a simple polygon (any winding) with ear clipping. Returns index triples into `pts`, wound counter-clockwise. */
export function triangulate(pts) {
  const n = pts.length
  const idx = [...Array(n).keys()]
  let area = 0
  for (let i = 0; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; area += p[0] * q[1] - q[0] * p[1] }
  if (area < 0) idx.reverse()
  const tris = []
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
  const inside = (p, a, b, c) => cross(a, b, p) >= -1e-14 && cross(b, c, p) >= -1e-14 && cross(c, a, p) >= -1e-14
  let guard = 0
  while (idx.length > 3 && guard++ < 10000) {
    let clipped = false
    for (let i = 0; i < idx.length; i++) {
      const a = idx[(i + idx.length - 1) % idx.length], b = idx[i], c = idx[(i + 1) % idx.length]
      if (cross(pts[a], pts[b], pts[c]) <= 1e-15) continue
      let ear = true
      for (const o of idx) { if (o === a || o === b || o === c) continue; if (inside(pts[o], pts[a], pts[b], pts[c])) { ear = false; break } }
      if (ear) { tris.push([a, b, c]); idx.splice(i, 1); clipped = true; break }
    }
    if (!clipped) break
  }
  if (idx.length === 3) tris.push([idx[0], idx[1], idx[2]])
  return tris
}

/** Triangles [[p,p,p], ...] (metres, outward winding) of a solid. */
export function tessellate(solid, opts = {}) {
  return solid.kind === 'revolve' ? revolveTriangles(solid, opts.segments ?? 72) : extrudeTriangles(solid)
}

function revolveTriangles(solid, N) {
  const a = v3.norm(solid.axis), e1 = v3.norm(solid.ref), e2 = v3.cross(a, e1)
  const at = (s, r, phi) => {
    const c = Math.cos(phi) * r, d = Math.sin(phi) * r
    return [solid.origin[0] + s * a[0] + c * e1[0] + d * e2[0], solid.origin[1] + s * a[1] + c * e1[1] + d * e2[1], solid.origin[2] + s * a[2] + c * e1[2] + d * e2[2]]
  }
  const tris = []
  const edges = []
  for (const g of solid.loop) {
    if (g.t === 'line') edges.push([g.a, g.b])
    else for (let i = 0; i < g.pts.length - 1; i++) edges.push([g.pts[i], g.pts[i + 1]])
  }
  for (const [A, B] of edges) {
    if (A[1] <= 1e-12 && B[1] <= 1e-12) continue
    const out = [B[1] - A[1], -(B[0] - A[0])] // outward normal in (s, r)
    for (let k = 0; k < N; k++) {
      const p0 = (2 * Math.PI * k) / N, p1 = (2 * Math.PI * (k + 1)) / N
      const a0 = at(A[0], A[1], p0), a1 = at(A[0], A[1], p1), b0 = at(B[0], B[1], p0), b1 = at(B[0], B[1], p1)
      const mid = (p0 + p1) / 2
      const nrm = [out[0] * a[0] + out[1] * (Math.cos(mid) * e1[0] + Math.sin(mid) * e2[0]), out[0] * a[1] + out[1] * (Math.cos(mid) * e1[1] + Math.sin(mid) * e2[1]), out[0] * a[2] + out[1] * (Math.cos(mid) * e1[2] + Math.sin(mid) * e2[2])]
      const quads = []
      if (A[1] > 1e-12 && B[1] > 1e-12) quads.push([a0, b0, b1], [a0, b1, a1])
      else if (A[1] <= 1e-12) quads.push([a0, b0, b1])
      else quads.push([a0, b1, a1])
      for (const t of quads) {
        const n = v3.cross(v3.sub(t[1], t[0]), v3.sub(t[2], t[0]))
        tris.push(v3.dot(n, nrm) >= 0 ? t : [t[0], t[2], t[1]])
      }
    }
  }
  return tris
}

function extrudeTriangles(solid) {
  const { origin, u, v, n, outline, t0, t1 } = solid
  const P = (p, w) => [origin[0] + p[0] * u[0] + p[1] * v[0] + w * n[0], origin[1] + p[0] * u[1] + p[1] * v[1] + w * n[1], origin[2] + p[0] * u[2] + p[1] * v[2] + w * n[2]]
  const tris = []
  const tt = triangulate(outline)
  for (const [i, j, k] of tt) {
    tris.push([P(outline[i], t1), P(outline[j], t1), P(outline[k], t1)])
    tris.push([P(outline[i], t0), P(outline[k], t0), P(outline[j], t0)])
  }
  const m = outline.length
  // polygon is counter-clockwise in (u, v)
  let area = 0
  for (let i = 0; i < m; i++) { const p = outline[i], q = outline[(i + 1) % m]; area += p[0] * q[1] - q[0] * p[1] }
  const flip = area < 0
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m
    const a0 = P(outline[i], t0), a1 = P(outline[i], t1), b0 = P(outline[j], t0), b1 = P(outline[j], t1)
    if (flip) tris.push([a0, a1, b1], [a0, b1, b0]); else tris.push([a0, b0, b1], [a0, b1, a1])
  }
  return tris
}

const f32 = (x) => Math.fround(x)

/** Signed volume of a closed triangle mesh (positive when the winding is outward). */
export function meshVolume(tris) {
  let v = 0
  for (const [a, b, c] of tris) v += v3.dot(a, v3.cross(b, c)) / 6
  return v
}

/** Binary STL (units: millimetres, as the CAD files). */
export function stlBinary(tris, name = 'OPRocket') {
  const buf = new Uint8Array(84 + tris.length * 50)
  const dv = new DataView(buf.buffer)
  const head = `OPRocket STL mm ${name}`.slice(0, 79)
  for (let i = 0; i < head.length; i++) buf[i] = head.charCodeAt(i) & 127
  dv.setUint32(80, tris.length, true)
  let o = 84
  for (const t of tris) {
    const n = v3.norm(v3.cross(v3.sub(t[1], t[0]), v3.sub(t[2], t[0])))
    for (const x of n) { dv.setFloat32(o, x, true); o += 4 }
    for (const p of t) for (const x of p) { dv.setFloat32(o, f32(x * 1000), true); o += 4 }
    o += 2
  }
  return buf
}

/** ASCII STL with one `solid` block per named part (millimetres). */
export function stlAscii(solids) {
  const out = []
  for (const { name, tris } of solids) {
    const nm = name.replace(/[\r\n]/g, ' ')
    out.push(`solid ${nm}`)
    for (const t of tris) {
      const n = v3.norm(v3.cross(v3.sub(t[1], t[0]), v3.sub(t[2], t[0])))
      out.push(`  facet normal ${n.map((x) => x.toExponential(6)).join(' ')}`, '    outer loop')
      for (const p of t) out.push(`      vertex ${p.map((x) => (x * 1000).toExponential(6)).join(' ')}`)
      out.push('    endloop', '  endfacet')
    }
    out.push(`endsolid ${nm}`)
  }
  return out.join('\n') + '\n'
}
