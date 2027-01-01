// Small vector / quaternion helpers shared by the flight path maths and the descent physics (pure, no DOM, no three.js).
// Coordinates are three.js style: x = East, y = Up, z = -North. Quaternions are [x, y, z, w].

export type V3 = [number, number, number]
/** Quaternion as [x, y, z, w]. */
export type Quat = [number, number, number, number]

// ------------------------------------------------------------------ small vector / quaternion helpers
/** OpenRocket (East, North, Up) -> three.js (x, y, z). */
export const enuToThree = (e: number, n: number, u: number): V3 => [e, u, -n]
/** Unit vector of the rocket's nose from OpenRocket's elevation (theta) and compass bearing (phi), in three.js coordinates. */
export function axisFromAngles(theta: number, phi: number): V3 {
  const c = Math.cos(theta)
  return enuToThree(c * Math.sin(phi), c * Math.cos(phi), Math.sin(theta))
}
export const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
export const len3 = (a: V3): number => Math.hypot(a[0], a[1], a[2])
export function normalize3(a: V3, fb: V3 = [0, 1, 0]): V3 { const l = len3(a); return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : fb }

export const QIDENT: Quat = [0, 0, 0, 1]
export function quatNormalize(q: Quat): Quat {
  const l = Math.hypot(q[0], q[1], q[2], q[3])
  return l > 1e-12 ? [q[0] / l, q[1] / l, q[2] / l, q[3] / l] : [0, 0, 0, 1]
}
/** Hamilton product a*b (apply b first, then a). */
export function quatMul(a: Quat, b: Quat): Quat {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
  ]
}
export function quatAxisAngle(axis: V3, angle: number): Quat {
  const a = normalize3(axis), s = Math.sin(angle / 2)
  return [a[0] * s, a[1] * s, a[2] * s, Math.cos(angle / 2)]
}
/** Shortest rotation that takes unit vector a onto unit vector b. */
export function quatFromUnitVectors(a: V3, b: V3): Quat {
  const d = dot(a, b)
  if (d > 1 - 1e-12) return [0, 0, 0, 1]
  if (d < -1 + 1e-12) {
    // opposite: any axis perpendicular to a
    let p = cross(a, [1, 0, 0])
    if (len3(p) < 1e-6) p = cross(a, [0, 1, 0])
    return quatAxisAngle(p, Math.PI)
  }
  const c = cross(a, b)
  return quatNormalize([c[0], c[1], c[2], 1 + d])
}
export function quatRotate(q: Quat, v: V3): V3 {
  const u: V3 = [q[0], q[1], q[2]]
  const uv = cross(u, v), uuv = cross(u, uv)
  return [v[0] + 2 * (q[3] * uv[0] + uuv[0]), v[1] + 2 * (q[3] * uv[1] + uuv[1]), v[2] + 2 * (q[3] * uv[2] + uuv[2])]
}
export function quatSlerp(a: Quat, b: Quat, t: number): Quat {
  let bx = b[0], by = b[1], bz = b[2], bw = b[3]
  let c = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw
  if (c < 0) { c = -c; bx = -bx; by = -by; bz = -bz; bw = -bw }
  let s0: number, s1: number
  if (c > 0.9995) { s0 = 1 - t; s1 = t } else {
    const th = Math.acos(c), sn = Math.sin(th)
    s0 = Math.sin((1 - t) * th) / sn; s1 = Math.sin(t * th) / sn
  }
  return quatNormalize([a[0] * s0 + bx * s1, a[1] * s0 + by * s1, a[2] * s0 + bz * s1, a[3] * s0 + bw * s1])
}

