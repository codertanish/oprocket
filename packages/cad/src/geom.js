// Small geometry helpers shared by the CAD exporter and importer. Pure JS, no dependencies, no Node APIs
// (the library also runs in the browser). All lengths are metres unless a function says otherwise.

export const EPS = 1e-9

export const v3 = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a, k) => [a[0] * k, a[1] * k, a[2] * k],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  norm: (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l] }
}

/** 3x3 matrices are row-major arrays of 9 numbers. */
export const m3 = {
  identity: () => [1, 0, 0, 0, 1, 0, 0, 0, 1],
  apply: (m, v) => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]],
  mul: (a, b) => {
    const r = new Array(9).fill(0)
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j]
    return r
  },
  transpose: (m) => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]],
  /** columns are the images of the unit vectors */
  fromColumns: (c0, c1, c2) => [c0[0], c1[0], c2[0], c0[1], c1[1], c2[1], c0[2], c1[2], c2[2]]
}

/** Rigid transform {m: 3x3 rotation, t: translation}; apply(p) = m·p + t. */
export const xf = {
  identity: () => ({ m: m3.identity(), t: [0, 0, 0] }),
  apply: (T, p) => v3.add(m3.apply(T.m, p), T.t),
  applyDir: (T, d) => m3.apply(T.m, d),
  /** a after b: (a∘b)(p) = a(b(p)) */
  compose: (a, b) => ({ m: m3.mul(a.m, b.m), t: v3.add(m3.apply(a.m, b.t), a.t) }),
  invert: (T) => { const mt = m3.transpose(T.m); return { m: mt, t: v3.scale(m3.apply(mt, T.t), -1) } }
}

/**
 * The CAD axis conventions. `axis` names the direction in the CAD file that points from the nose tip towards the tail
 * (the OpenRocket x axis). The rocket's own frame is: x from nose tip to tail, y/z across the rocket (fin 1 at angle 0 lies along +y,
 * angles grow from +y towards +z). Returns the rotation M with  cad = M·rocket  (M is a proper rotation).
 */
export const AXES = ['+X', '-X', '+Y', '-Y', '+Z', '-Z']
export function axisRotation(axis) {
  const a = String(axis).toUpperCase()
  if (!AXES.includes(a)) throw new Error(`Unknown axis '${axis}' (use one of ${AXES.join(', ')})`)
  const sign = a[0] === '-' ? -1 : 1
  const k = 'XYZ'.indexOf(a[1])
  const d = [0, 0, 0]; d[k] = sign
  // perpendicular helper: Y for the X axes, Z for Y, X for Z
  const p = [0, 0, 0]; p[k === 0 ? 1 : k === 1 ? 2 : 0] = 1
  const third = v3.cross(d, p)
  return m3.fromColumns(d, p, third)
}

export function bboxOf(points) {
  const b = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }
  for (const p of points) for (let i = 0; i < 3; i++) { if (p[i] < b.min[i]) b.min[i] = p[i]; if (p[i] > b.max[i]) b.max[i] = p[i] }
  return b
}

/** Signed area of a 2D polygon (positive = counter-clockwise). */
export function polyArea(pts) {
  let a = 0
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1] }
  return a / 2
}

/** Remove consecutive duplicates and collinear points from a closed polygon. */
export function cleanPolygon(pts, tol = 1e-9) {
  let out = pts.filter((p, i) => { const q = pts[(i + pts.length - 1) % pts.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > tol })
  let changed = true
  while (changed && out.length > 3) {
    changed = false
    for (let i = 0; i < out.length; i++) {
      const p = out[(i + out.length - 1) % out.length], q = out[i], r = out[(i + 1) % out.length]
      const cr = (q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0])
      const scale = Math.max(1e-12, Math.hypot(q[0] - p[0], q[1] - p[1]) * Math.hypot(r[0] - q[0], r[1] - q[1]))
      if (Math.abs(cr) / scale < 1e-7) { out = out.filter((_, j) => j !== i); changed = true; break }
    }
  }
  return out
}

/** Douglas-Peucker for an open polyline. */
export function simplifyLine(pts, tol) {
  if (pts.length < 3) return pts.slice()
  const keep = new Array(pts.length).fill(false)
  keep[0] = keep[pts.length - 1] = true
  const stack = [[0, pts.length - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()
    let md = 0, mi = -1
    for (let i = a + 1; i < b; i++) {
      const d = distToSeg(pts[i], pts[a], pts[b])
      if (d > md) { md = d; mi = i }
    }
    if (md > tol && mi > 0) { keep[mi] = true; stack.push([a, mi], [mi, b]) }
  }
  return pts.filter((_, i) => keep[i])
}
function distToSeg(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1]
  const l2 = dx * dx + dy * dy
  if (l2 < 1e-30) return Math.hypot(p[0] - a[0], p[1] - a[1])
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2))
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))
}

// ---------------------------------------------------------------------------------------- B-splines

/** Find the knot span index for parameter u (clamped knot vector, degree p, n+1 control points). */
function findSpan(n, p, u, U) {
  if (u >= U[n + 1]) return n
  if (u <= U[p]) return p
  let lo = p, hi = n + 1, mid = (lo + hi) >> 1
  while (u < U[mid] || u >= U[mid + 1]) { if (u < U[mid]) hi = mid; else lo = mid; mid = (lo + hi) >> 1 }
  return mid
}
function basis(span, u, p, U) {
  const N = new Array(p + 1).fill(0), left = new Array(p + 1).fill(0), right = new Array(p + 1).fill(0)
  N[0] = 1
  for (let j = 1; j <= p; j++) {
    left[j] = u - U[span + 1 - j]; right[j] = U[span + j] - u
    let saved = 0
    for (let r = 0; r < j; r++) {
      const t = N[r] / (right[r + 1] + left[j - r])
      N[r] = saved + right[r + 1] * t
      saved = left[j - r] * t
    }
    N[j] = saved
  }
  return N
}
/** Evaluate a (possibly rational) B-spline curve. ctrl: array of points (any dimension); w optional weights. */
export function bsplineEval(p, U, ctrl, u, w) {
  const n = ctrl.length - 1
  const span = findSpan(n, p, u, U)
  const N = basis(span, u, p, U)
  const dim = ctrl[0].length
  const out = new Array(dim).fill(0)
  let ws = 0
  for (let i = 0; i <= p; i++) {
    const idx = span - p + i
    const k = N[i] * (w ? w[idx] : 1)
    ws += k
    for (let d = 0; d < dim; d++) out[d] += k * ctrl[idx][d]
  }
  return out.map((v) => v / (w ? ws : 1))
}

/** Expand (knots, multiplicities) to a flat knot vector. */
export function expandKnots(knots, mult) {
  const U = []
  knots.forEach((k, i) => { for (let j = 0; j < (mult[i] ?? 1); j++) U.push(k) })
  return U
}

/**
 * Global cubic interpolation through `pts` (2D or 3D) with chord-length parameters and clamped knots
 * ("not-a-knot"-like averaging of knots, Piegl & Tiller eq. 9.8). Returns {degree, knots(flat), ctrl}.
 */
export function interpolateCubic(pts) {
  const n = pts.length - 1
  if (n < 3) throw new Error('need at least 4 points for a cubic interpolation')
  const p = 3
  const dim = pts[0].length
  const t = [0]
  for (let i = 1; i <= n; i++) t.push(t[i - 1] + Math.hypot(...pts[i].map((v, d) => v - pts[i - 1][d])))
  const total = t[n]
  const ub = t.map((v) => v / total)
  const U = new Array(p + 1).fill(0)
  for (let j = 1; j <= n - p; j++) { let s = 0; for (let i = j; i < j + p; i++) s += ub[i]; U.push(s / p) }
  for (let i = 0; i <= p; i++) U.push(1)
  // (n+1)x(n+1) system
  const A = []
  for (let i = 0; i <= n; i++) {
    const row = new Array(n + 1).fill(0)
    const span = findSpan(n, p, ub[i], U)
    const N = basis(span, ub[i], p, U)
    for (let j = 0; j <= p; j++) row[span - p + j] = N[j]
    A.push(row)
  }
  const ctrl = solveDense(A, pts, dim)
  return { degree: p, knots: U, ctrl }
}
function solveDense(A, B, dim) {
  const n = A.length
  const M = A.map((r, i) => [...r, ...B[i]])
  for (let c = 0; c < n; c++) {
    let piv = c
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r
    if (Math.abs(M[piv][c]) < 1e-14) throw new Error('singular interpolation system')
    ;[M[c], M[piv]] = [M[piv], M[c]]
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c]
      if (f !== 0) for (let k = c; k < n + dim; k++) M[r][k] -= f * M[c][k]
    }
  }
  const X = new Array(n)
  for (let r = n - 1; r >= 0; r--) {
    const row = new Array(dim)
    for (let d = 0; d < dim; d++) {
      let s = M[r][n + d]
      for (let k = r + 1; k < n; k++) s -= M[r][k] * X[k][d]
      row[d] = s / M[r][r]
    }
    X[r] = row
  }
  return X
}

/** Compress a flat clamped knot vector into [distinct knots, multiplicities]. */
export function compressKnots(U) {
  const knots = [], mult = []
  for (const u of U) {
    if (knots.length && Math.abs(knots[knots.length - 1] - u) < 1e-14) mult[mult.length - 1]++
    else { knots.push(u); mult.push(1) }
  }
  return { knots, mult }
}

export const rad = (d) => (d * Math.PI) / 180
export const deg = (r) => (r * 180) / Math.PI
/** Normalise an angle to (-pi, pi]. */
export function wrapPi(a) { let x = a % (2 * Math.PI); if (x > Math.PI) x -= 2 * Math.PI; if (x <= -Math.PI) x += 2 * Math.PI; return x }
