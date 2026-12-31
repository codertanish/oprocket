// OpenRocket's own nose cone / transition profile functions (info.openrocket.core.rocketcomponent.Transition.Shape),
// ported so the exporter can sample a profile densely and the importer can recognise a profile again.
// packages/cad/test/shapes.test.js checks this port against the profile the real engine reports for every example design.

export const SHAPE_NAMES = ['CONICAL', 'OGIVE', 'ELLIPSOID', 'POWER', 'PARABOLIC', 'HAACK']
const MINFEATURE = 0.0001
const safeSqrt = (v) => (v > 0 ? Math.sqrt(v) : 0)

/** Which shapes use the shape parameter, with their range and default (as in OpenRocket). */
export const SHAPE_INFO = {
  CONICAL: { param: false, min: 0, max: 1, def: 0, clippable: false },
  OGIVE: { param: true, min: 0, max: 1, def: 1, clippable: false },
  ELLIPSOID: { param: false, min: 0, max: 1, def: 0, clippable: true },
  POWER: { param: true, min: 0, max: 1, def: 0.5, clippable: true },
  PARABOLIC: { param: true, min: 0, max: 1, def: 1, clippable: false },
  HAACK: { param: true, min: 0, max: 1 / 3, def: 0, clippable: true }
}

/** Radius of the (unclipped) shape at x in [0, length] for a final radius `radius`. */
export function shapeRadius(shape, x, radius, length, param) {
  switch (shape) {
    case 'CONICAL':
      return (radius * x) / length
    case 'OGIVE': {
      if (length < radius) { x = (x * radius) / length; length = radius }
      if (param < MINFEATURE) return (radius * x) / length
      const R = safeSqrt(((length * length + radius * radius) * (((2 - param) * length) ** 2 + (param * radius) ** 2)) / (4 * (param * radius) ** 2))
      const L = length / param
      const y0 = safeSqrt(R * R - L * L)
      return safeSqrt(R * R - (L - x) * (L - x)) - y0
    }
    case 'ELLIPSOID': {
      x = (x * radius) / length
      return safeSqrt(2 * radius * x - x * x)
    }
    case 'POWER':
      if (param <= 0.00001) return x <= 0.00001 ? 0 : radius
      return radius * Math.pow(x / length, param)
    case 'PARABOLIC':
      return (radius * ((2 * x) / length - param * (x / length) ** 2)) / (2 - param)
    case 'HAACK': {
      const theta = Math.acos(1 - (2 * x) / length)
      if (Math.abs(param) < 1e-12) return radius * safeSqrt((theta - Math.sin(2 * theta) / 2) / Math.PI)
      return radius * safeSqrt((theta - Math.sin(2 * theta) / 2 + param * Math.sin(theta) ** 3) / Math.PI)
    }
    default:
      throw new Error('unknown shape ' + shape)
  }
}

const CLIP_PRECISION = 0.0001

function clipLengthFor(shape, param, length, r1, r2) {
  if (r1 >= r2) { const t = r1; r1 = r2; r2 = t }
  if (r1 === 0 || length <= 0) return 0
  let min = 0, max = length, n = 0
  while (shapeRadius(shape, max, r2, max + length, param) - r1 < 0) { min = max; max *= 2; if (++n > 10) break }
  for (;;) {
    const c = (min + max) / 2
    if (max - min < CLIP_PRECISION) return c
    const val = shapeRadius(shape, c, r2, c + length, param)
    if (val - r1 > 0) max = c; else min = c
  }
}

/**
 * Outer radius of a nose cone / transition at x (0 = its front). `c` = {shape, param, clipped, length, foreRadius, aftRadius}.
 * Same logic as Transition.getRadius().
 */
export function profileRadius(c, x) {
  const { shape, param, length } = c
  let r1 = c.foreRadius, r2 = c.aftRadius
  if (x <= 0) return r1
  if (x >= length) return r2
  if (r1 === r2) return r1
  if (r1 > r2) { x = length - x; const t = r1; r1 = r2; r2 = t }
  if (c.clipped && SHAPE_INFO[shape].clippable) {
    const cl = clipLengthFor(shape, param, length, r1, r2)
    return shapeRadius(shape, cl + x, r2, cl + length, param)
  }
  return r1 + shapeRadius(shape, x, r2 - r1, length, param)
}

/** Cosine-spaced stations 0..1 (dense at both ends, where curvature is highest). */
export function stations(n) {
  const out = []
  for (let i = 0; i <= n; i++) out.push((1 - Math.cos((Math.PI * i) / n)) / 2)
  return out
}

/**
 * Recognise a profile. `samples` = [[x, r], ...] measured on the outer surface (x from the front of the body),
 * `length`, `foreR`, `aftR` the end radii. Returns the best OpenRocket shape + parameter and the RMS error (m).
 * `allowClip` also tries OpenRocket's clipped form of the shapes that have one (transitions only).
 */
export function fitShape(samples, length, foreR, aftR, { allowClip = false } = {}) {
  const pts = samples.filter(([x]) => x > 1e-9 && x < length - 1e-9)
  const rmax = Math.max(foreR, aftR, 1e-6)
  const score = (c) => {
    let s = 0
    for (const [x, r] of pts) { const d = profileRadius(c, x) - r; s += d * d }
    return Math.sqrt(s / Math.max(1, pts.length))
  }
  const base = { length, foreRadius: foreR, aftRadius: aftR }
  const straight = Math.abs(foreR - aftR) < 1e-12
  if (pts.length < 3 || straight) return { shape: 'CONICAL', param: 0, clipped: false, rms: score({ ...base, shape: 'CONICAL', param: 0, clipped: false }), distinct: false }
  const cands = []
  const tryShape = (shape, param, clipped) => cands.push({ shape, param, clipped, rms: score({ ...base, shape, param, clipped }) })
  for (const shape of SHAPE_NAMES) {
    const info = SHAPE_INFO[shape]
    const clips = allowClip && info.clippable ? [false, true] : [false]
    for (const clipped of clips) {
      if (!info.param) { tryShape(shape, info.def, clipped); continue }
      // coarse grid, then refine around the best value
      const steps = 40
      let best = null
      for (let i = 0; i <= steps; i++) {
        const p = info.min + ((info.max - info.min) * i) / steps
        const rms = score({ ...base, shape, param: p, clipped })
        if (!best || rms < best.rms) best = { p, rms }
      }
      let lo = Math.max(info.min, best.p - (info.max - info.min) / steps), hi = Math.min(info.max, best.p + (info.max - info.min) / steps)
      for (let k = 0; k < 40; k++) {
        const a = lo + (hi - lo) / 3, b = hi - (hi - lo) / 3
        if (score({ ...base, shape, param: a, clipped }) < score({ ...base, shape, param: b, clipped })) hi = b; else lo = a
      }
      const p = Math.round(((lo + hi) / 2) * 1000) / 1000
      tryShape(shape, Math.min(info.max, Math.max(info.min, p)), clipped)
    }
  }
  // prefer the simplest description when two candidates agree to within a hair (OGIVE(0) == CONICAL, POWER(1) == CONICAL, ...)
  const tol = Math.max(1e-7, rmax * 1e-5)
  const bestRms = Math.min(...cands.map((c) => c.rms))
  const order = (c) => SHAPE_NAMES.indexOf(c.shape) * 2 + (c.clipped ? 1 : 0)
  const near = cands.filter((c) => c.rms <= bestRms + tol).sort((a, b) => order(a) - order(b))
  return { ...near[0], distinct: true }
}
