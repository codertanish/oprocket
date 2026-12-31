// Pure maths for the flight Visualizer (no three.js, no DOM): turns OpenRocket's simulated flight data into a track that can be
// sampled at any time (position + orientation), plus the event markers, the stage plan and the playback helpers.
//
// Conventions (verified against vendor/openrocket, see docs/VISUALIZER.md):
//  * OpenRocket's world frame is x = East, y = North, z = Up (right-handed). `position_east_of_launch` = x, `position_north_of_launch` = y,
//    `altitude` = z, all in metres from the launch pad.
//  * `vertical_orientation_zenith` (TYPE_ORIENTATION_THETA) is atan2(axis.z, hypot(axis.x, axis.y)) of the unit vector the rocket's nose
//    points along: the ELEVATION above the horizon, NOT the angle from vertical. 90° (π/2) = straight up, 0° = horizontal.
//  * `lateral_orientation_azimuth` (TYPE_ORIENTATION_PHI) is atan2(axis.x, axis.y) mod 2π: a compass bearing, 0 = North, π/2 = East.
//    So the nose direction is (cosθ·sinφ, cosθ·cosφ, sinθ) in (East, North, Up).
//  * `roll_rate` is the angular velocity about the rocket's own axis (body z, pointing at the nose), right-handed. OpenRocket does not
//    store the roll angle, so it is integrated here on top of a parallel-transported frame (see `buildQuaternions`).
//  * `wind_direction` is the compass bearing the wind comes FROM (0 = North, π/2 = East): a wind of π/2 blows towards the west.
// three.js is y-up, so everything drawn uses (x, y, z) = (East, Up, −North) - a proper rotation of OpenRocket's frame, so handedness and
// rotation senses are unchanged.
import type { FlightBranch, FlightEvent, TreeNode } from '@shared/types'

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
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const len3 = (a: V3): number => Math.hypot(a[0], a[1], a[2])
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

// ------------------------------------------------------------------ attitude
/** The rocket drawing (scene3d) has its nose at local x = 0 and the tail towards +x: the nose points along local -x. */
export const MESH_NOSE: V3 = [-1, 0, 0]

/**
 * Orientation of the drawn rocket at every sample: `q[i]` rotates mesh space onto world space so that the nose (mesh -x) lies along `axis[i]`
 * and the body has rolled by the time-integral of `rollRate`.
 * Between two samples the frame is parallel-transported (the shortest rotation that takes the old axis onto the new one, which has no
 * component about the rocket's own axis), then rolled by the trapezoid-integrated roll rate. Because OpenRocket's roll rate is exactly the
 * body-z angular velocity, this reproduces the true attitude from (theta, phi, roll rate) up to the sample spacing.
 */
export function buildQuaternions(t: ArrayLike<number>, axis: Float64Array, rollRate: ArrayLike<number> | null): Float64Array {
  const n = t.length
  const out = new Float64Array(n * 4)
  if (!n) return out
  const a = (i: number): V3 => [axis[3 * i], axis[3 * i + 1], axis[3 * i + 2]]
  let q: Quat = quatFromUnitVectors(MESH_NOSE, a(0))
  out.set(q, 0)
  for (let i = 1; i < n; i++) {
    const a0 = a(i - 1), a1 = a(i)
    q = quatMul(quatFromUnitVectors(a0, a1), q)
    const r0 = rollRate ? finiteOr(rollRate[i - 1], 0) : 0, r1 = rollRate ? finiteOr(rollRate[i], 0) : 0
    const dt = Math.max(0, t[i] - t[i - 1])
    const dpsi = 0.5 * (r0 + r1) * dt
    if (dpsi !== 0) q = quatMul(quatAxisAngle(a1, dpsi), q)
    q = quatNormalize(q)
    out.set(q, 4 * i)
  }
  return out
}

export const finiteOr = (v: unknown, fb: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fb)


// ------------------------------------------------------------------ derived attitude (after recovery deployment / tumbling)
/**
 * What OpenRocket does after a recovery device deploys (BasicEventSimulationEngine -> BasicLandingStepper, an AbstractEulerStepper) or when
 * the rocket tumbles (BasicTumbleStepper): the rocket becomes a point mass. The stepper integrates position and velocity against the
 * air (airSpeed = rocketVelocity + windVelocity, drag opposing it, plus gravity), never touches the orientation quaternion, and sets
 * angle of attack, roll rate, pitch rate and yaw rate to NaN. Hence theta / phi stay frozen at their last value and the other channels are empty.
 *
 * To still show something sensible, OPRocket derives an attitude from the same physics, and marks it as derived everywhere it is shown:
 *  * 'recovery' - the rocket hangs from the canopy, which drags it along the velocity relative to the air: the nose lies along
 *     v_rel = (ground velocity) - (wind velocity)   (plus a tiny bit of gravity so that it hangs straight down in still air, see RECOVERY_SAG).
 *  * 'tumble'   - OpenRocket's tumble drag uses the broadside planform area, i.e. on average the body lies across the airflow: the nose is
 *     taken perpendicular to v_rel, as close as possible to the last real heading.
 * The attitude follows that target through a critically damped response on the sphere (time constant DESCENT_TAU) that starts from the last real attitude
 * *and its last real angular rate*, so nothing snaps. Roll is held (no spin is invented). Once the rocket is on the ground it stays as it is.
 */
export type AttitudeMode = 'recovery' | 'tumble'

/** Time constant (s) of the blend from the last real attitude into the derived one. OpenRocket has no canopy-inflation transient (the drag
 * area simply switches on at the deployment event and the integration step is capped at RECOVERY_TIME_STEP = 0.5 s), so this is twice that
 * step: the shortest response the recovery data can resolve. */
export const DESCENT_TAU = 1.0
/** Gravity pulls a hanging body down: relative speed (m/s) added downwards to the relative wind before taking its direction. */
export const RECOVERY_SAG = 0.5
/** Below this relative speed (m/s) the direction of the relative wind is meaningless; the target is held. */
const MIN_REL_SPEED = 0.05
/** Largest angular rate (rad/s) taken over from OpenRocket's last real attitude. */
const MAX_HANDOFF_RATE = 1.5
const MAX_SUBSTEP = 0.05

export interface DeriveInput {
  t: ArrayLike<number>
  /** Ground velocity (m/s), three.js coordinates, 3 per sample. */
  vel: ArrayLike<number>
  /** Velocity (m/s) the wind blows with, three.js coordinates, 3 per sample (`windBlowVector` times the wind speed). */
  wind: ArrayLike<number>
  /** Nose unit vectors, 3 per sample (three.js coordinates). Samples up to `start` are OpenRocket's and are not modified. */
  axis: Float64Array
  /** First derived sample: sample `start` keeps its (real) attitude and seeds the response; derived values replace `start + 1 ...`. */
  start: number
  /** Samples are overwritten up to (excluding) `end`; default: the whole branch. */
  end?: number
  /** What to assume at each sample (default 'recovery'). */
  modeAt?: (i: number) => AttitudeMode
  /** From this sample on the rocket lies on the ground and its attitude is held. */
  ground?: number
  tau?: number
}

const v3at = (a: ArrayLike<number>, i: number): V3 => [finiteOr(a[3 * i], 0), finiteOr(a[3 * i + 1], 0), finiteOr(a[3 * i + 2], 0)]

/** Where the nose is pulled to, given the velocity relative to the air; `prev` is the previous target and the fallback when the direction is undefined. */
export function attitudeTarget(mode: AttitudeMode, vRel: V3, ref: V3, prev: V3): V3 {
  if (mode === 'recovery') {
    const h: V3 = [vRel[0], vRel[1] - RECOVERY_SAG, vRel[2]]
    return len3(h) > MIN_REL_SPEED ? normalize3(h) : prev
  }
  if (len3(vRel) <= MIN_REL_SPEED) return prev
  const vh = normalize3(vRel)
  // keep as much as possible of the last real horizontal heading (else up, east, north: the first that is not along the airflow)
  for (const r of [ref, [0, 1, 0] as V3, [1, 0, 0] as V3, [0, 0, 1] as V3]) {
    const p: V3 = [r[0] - dot(r, vh) * vh[0], r[1] - dot(r, vh) * vh[1], r[2] - dot(r, vh) * vh[2]]
    if (len3(p) > 0.2) return normalize3(p)
  }
  return prev
}

/** Fills `axis` from sample `start + 1` on with the derived attitude (in place; returns it). Never produces NaN. */
export function deriveAttitude(inp: DeriveInput): Float64Array {
  const { t, vel, wind, axis, start } = inp
  const n = t.length, end = Math.min(inp.end ?? n, n)
  const tau = inp.tau ?? DESCENT_TAU, w0 = 1 / tau
  const modeAt = inp.modeAt ?? ((): AttitudeMode => 'recovery')
  if (start < 0 || start >= n) return axis
  const ax = (i: number): V3 => normalize3([axis[3 * i], axis[3 * i + 1], axis[3 * i + 2]])
  let d = ax(start)
  // angular rate of the last real attitude (tangent vector, rad/s), limited
  let w: V3 = [0, 0, 0]
  if (start >= 1) {
    const dt = t[start] - t[start - 1]
    if (dt > 1e-6) {
      const a = ax(start - 1)
      w = [(d[0] - a[0]) / dt, (d[1] - a[1]) / dt, (d[2] - a[2]) / dt]
      w = [w[0] - dot(w, d) * d[0], w[1] - dot(w, d) * d[1], w[2] - dot(w, d) * d[2]]
      const l = len3(w)
      if (l > MAX_HANDOFF_RATE) w = [(w[0] * MAX_HANDOFF_RATE) / l, (w[1] * MAX_HANDOFF_RATE) / l, (w[2] * MAX_HANDOFF_RATE) / l]
    }
  }
  const hz = Math.hypot(d[0], d[2])
  const ref: V3 = hz > 0.02 ? [d[0] / hz, 0, d[2] / hz] : [1, 0, 0]
  const target = (i: number, prev: V3): V3 => {
    const g = v3at(vel, i), wd = v3at(wind, i)
    return attitudeTarget(modeAt(i), [g[0] - wd[0], g[1] - wd[1], g[2] - wd[2]], ref, prev)
  }
  let tPrev = target(start, d)
  for (let i = start + 1; i < end; i++) {
    const dt = t[i] - t[i - 1]
    if (inp.ground !== undefined && i >= inp.ground) { axis[3 * i] = d[0]; axis[3 * i + 1] = d[1]; axis[3 * i + 2] = d[2]; continue }
    const tNext = target(i, tPrev)
    if (dt > 1e-9) {
      const m = Math.max(1, Math.ceil(dt / MAX_SUBSTEP)), h = dt / m
      for (let s = 1; s <= m; s++) {
        const f = s / m
        const T = normalize3([tPrev[0] + (tNext[0] - tPrev[0]) * f, tPrev[1] + (tNext[1] - tPrev[1]) * f, tPrev[2] + (tNext[2] - tPrev[2]) * f], tNext)
        // critically damped response on the sphere: a spring of angular stiffness w0^2 towards the target along the great circle, damping 2 w0.
        // (A response of the unit vector itself would cut through the sphere and flip abruptly when the target is nearly opposite.)
        const c = dot(d, T)
        const phi = Math.acos(Math.max(-1, Math.min(1, c)))
        let toward: V3 = [T[0] - c * d[0], T[1] - c * d[1], T[2] - c * d[2]]
        if (len3(toward) < 1e-9) toward = cross(d, Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]) // exactly opposite: any way round
        toward = normalize3(toward, [0, 0, 0])
        const k = w0 * w0 * phi
        w = [w[0] + (k * toward[0] - 2 * w0 * w[0]) * h, w[1] + (k * toward[1] - 2 * w0 * w[1]) * h, w[2] + (k * toward[2] - 2 * w0 * w[2]) * h]
        w = [w[0] - dot(w, d) * d[0], w[1] - dot(w, d) * d[1], w[2] - dot(w, d) * d[2]]
        const speed = len3(w)
        if (speed > 1e-12) {
          const ang = speed * h, cs = Math.cos(ang), sn = Math.sin(ang), nrm = cross(d, [w[0] / speed, w[1] / speed, w[2] / speed])
          const rot = (v: V3): V3 => { const cv = cross(nrm, v), nv = dot(nrm, v); return [v[0] * cs + cv[0] * sn + nrm[0] * nv * (1 - cs), v[1] * cs + cv[1] * sn + nrm[1] * nv * (1 - cs), v[2] * cs + cv[2] * sn + nrm[2] * nv * (1 - cs)] }
          d = normalize3(rot(d), d)
          w = rot(w)
          w = [w[0] - dot(w, d) * d[0], w[1] - dot(w, d) * d[1], w[2] - dot(w, d) * d[2]]
        }
      }
    }
    tPrev = tNext
    axis[3 * i] = d[0]; axis[3 * i + 1] = d[1]; axis[3 * i + 2] = d[2]
  }
  return axis
}

/** Events that make OpenRocket stop computing the attitude. */
const FREEZE_EVENTS = ['RECOVERY_DEVICE_DEPLOYMENT', 'TUMBLE']

/**
 * The first sample whose attitude OpenRocket did not compute: the first sample at or after the first recovery deployment / tumble event
 * where the angle of attack is empty (the stepper sets it to NaN). -1 if the branch never deploys or tumbles. `aoa` null = the channel is
 * missing; then the first sample after the event is taken.
 */
export function derivedStart(t: ArrayLike<number>, aoa: ArrayLike<number> | null, events: { type: string; time: number }[]): number {
  let te = Infinity
  for (const e of events) if (FREEZE_EVENTS.includes(e.type) && e.time < te) te = e.time
  if (!Number.isFinite(te)) return -1
  for (let i = 0; i < t.length; i++) {
    if (t[i] < te - 1e-6) continue
    if (aoa ? !Number.isFinite(aoa[i]) : t[i] > te + 1e-6) return i
  }
  return -1
}

/** theta (elevation) and phi (compass bearing) of a three.js nose vector: the inverse of `axisFromAngles`. */
export function anglesFromAxis(a: V3): { theta: number; phi: number } {
  const e = a[0], u = a[1], n = -a[2]
  return { theta: Math.atan2(u, Math.hypot(e, n)), phi: (Math.atan2(e, n) + 2 * Math.PI) % (2 * Math.PI) }
}

// ------------------------------------------------------------------ tracks
export interface TrackEvent { type: string; label: string; time: number; source?: string }

/** One flight branch (the sustainer, or a separated stage) resampled into typed arrays. */
export interface BranchTrack {
  name: string
  n: number
  t: Float64Array
  /** three.js coordinates (East, Up, -North), 3 per sample. */
  pos: Float64Array
  /** Unit vector along the nose, three.js coordinates, 3 per sample. */
  axis: Float64Array
  /** Velocity (m/s), three.js coordinates, 3 per sample (finite differences of the position). */
  vel: Float64Array
  /** Mesh -> world rotation [x,y,z,w], 4 per sample. */
  quat: Float64Array
  /** Distance from the nose tip to the point of the rocket that sits on `pos` (the CG), continuous across stage separations; NaN = unknown. */
  anchor: Float64Array
  /** Every flight variable by engine key; gaps (the engine's null) are NaN. */
  series: Record<string, Float64Array>
  /** SI unit string of every series. */
  units: Record<string, string>
  /** Time of the stage separation that created this branch (0 for the sustainer). */
  birth: number
  events: TrackEvent[]
  /**
   * Time from which the attitude of this branch is NOT OpenRocket's but derived by OPRocket (`deriveAttitude`): from the first recovery device
   * deployment / tumbling of the branch until its end. NaN = every sample is OpenRocket's own attitude.
   */
  derivedFrom: number
  /** What the derivation assumed at `derivedFrom`: 'recovery' (hanging under a parachute / streamer) or 'tumble' (tumbling without one). */
  derivedKind: AttitudeMode | null
  /** 1 where the sample's attitude (axis, quat, and the theta/phi series) was derived, else 0. */
  derived: Uint8Array
}

/** Flight variables the Visualizer asks the engine for. */
export const VIZ_VARIABLES = [
  'time', 'altitude', 'position_east_of_launch', 'position_north_of_launch', 'lateral_distance', 'lateral_direction',
  'vertical_orientation_zenith', 'lateral_orientation_azimuth', 'roll_rate', 'pitch_rate', 'yaw_rate', 'angle_of_attack',
  'vertical_velocity', 'total_velocity', 'lateral_velocity', 'vertical_acceleration', 'total_acceleration', 'mach_number', 'thrust', 'drag_force',
  'stability_margin_calibers', 'cg_location', 'cp_location', 'mass', 'wind_velocity', 'wind_direction'
]

function toFloat(a: ArrayLike<number | null> | undefined, n: number): Float64Array | null {
  if (!a || !a.length) return null
  const out = new Float64Array(n)
  for (let i = 0; i < n; i++) { const v = a[i]; out[i] = typeof v === 'number' && Number.isFinite(v) ? v : NaN }
  return out
}
/** Fill gaps by carrying the previous (or, at the start, the next) value; `null` when there is nothing at all. */
function carry(a: Float64Array | null, fb: number): Float64Array | null {
  if (!a) return null
  const out = a.slice()
  let last = NaN
  for (let i = 0; i < out.length; i++) { if (Number.isFinite(out[i])) last = out[i]; else if (Number.isFinite(last)) out[i] = last }
  let first = fb
  for (let i = 0; i < out.length; i++) if (Number.isFinite(out[i])) { first = out[i]; break }
  for (let i = 0; i < out.length && !Number.isFinite(out[i]); i++) out[i] = first
  return out
}

/** Finite-difference velocity (m/s) of a position track, central inside, one-sided at the ends; samples with equal times are skipped over. */
export function velocityFromPositions(t: Float64Array, pos: Float64Array): Float64Array {
  const n = t.length
  const v = new Float64Array(n * 3)
  for (let i = 0; i < n; i++) {
    let a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1)
    while (a > 0 && t[b] - t[a] < 1e-6 && a > i - 4) a--
    while (b < n - 1 && t[b] - t[a] < 1e-6 && b < i + 4) b++
    const dt = t[b] - t[a]
    if (dt < 1e-9) continue
    for (let k = 0; k < 3; k++) v[3 * i + k] = (pos[3 * b + k] - pos[3 * a + k]) / dt
  }
  return v
}

/**
 * Where on the rocket the track position sits. OpenRocket's position follows the centre of gravity (`cg_location`, from the nose tip, in the
 * whole rocket's coordinates). At a stage separation the CG jumps to that of the remaining stage; to keep every stage exactly where it was
 * (instead of snapping onto the old CG) those jumps are removed, leaving only the real change of the CG afterwards.
 */
export function continuousAnchor(t: ArrayLike<number>, cg: Float64Array | null, sepTimes: number[], minJump = 0.02): Float64Array {
  const n = t.length
  if (!cg) return new Float64Array(n).fill(NaN)
  const jumps: { i: number; d: number }[] = []
  for (const ts of sepTimes) {
    let k = 0
    while (k < n && t[k] < ts - 1e-9) k++
    // the jump sits between k-1 and k, or between k and k+1 (when the sample at the separation time already shows the new stage)
    let best = { i: -1, d: 0 }
    for (const i of [k, k + 1]) {
      if (i < 1 || i >= n) continue
      const d = cg[i] - cg[i - 1]
      if (Number.isFinite(d) && Math.abs(d) > Math.abs(best.d)) best = { i, d }
    }
    if (best.i >= 0 && Math.abs(best.d) >= minJump && !jumps.some((j) => j.i === best.i)) jumps.push(best)
  }
  jumps.sort((a, b) => a.i - b.i)
  const out = new Float64Array(n)
  let off = 0, ji = 0
  for (let i = 0; i < n; i++) {
    while (ji < jumps.length && jumps[ji].i <= i) { off += jumps[ji].d; ji++ }
    out[i] = cg[i] - off
  }
  return out
}

export function buildBranchTrack(b: FlightBranch, birth: number, sepTimes: number[]): BranchTrack | null {
  const timeRaw = b.data?.['time']
  const n = timeRaw?.length ?? 0
  if (n < 1) return null
  const t = toFloat(timeRaw, n)!
  for (let i = 0; i < n; i++) if (!Number.isFinite(t[i])) t[i] = i ? t[i - 1] : 0
  const series: Record<string, Float64Array> = {}
  const units: Record<string, string> = {}
  for (const v of b.variables ?? []) {
    const f = toFloat(b.data[v.key] as ArrayLike<number | null>, n)
    if (f) { series[v.key] = f; units[v.key] = v.unit }
  }
  const east = carry(series['position_east_of_launch'] ?? null, 0), north = carry(series['position_north_of_launch'] ?? null, 0), up = carry(series['altitude'] ?? null, 0)
  const pos = new Float64Array(n * 3)
  for (let i = 0; i < n; i++) {
    const p = enuToThree(east ? east[i] : 0, north ? north[i] : 0, up ? Math.max(0, up[i]) : 0)
    pos[3 * i] = p[0]; pos[3 * i + 1] = p[1]; pos[3 * i + 2] = p[2]
  }
  const vel = velocityFromPositions(t, pos)
  const theta = carry(series['vertical_orientation_zenith'] ?? null, Math.PI / 2), phi = carry(series['lateral_orientation_azimuth'] ?? null, 0)
  const axis = new Float64Array(n * 3)
  for (let i = 0; i < n; i++) {
    let a: V3
    if (theta && phi) a = axisFromAngles(theta[i], phi[i])
    else {
      // no orientation channels: fly nose-first along the velocity (straight up while it is not moving)
      const v: V3 = [vel[3 * i], vel[3 * i + 1], vel[3 * i + 2]]
      a = len3(v) > 0.5 ? normalize3(v) : i ? [axis[3 * i - 3], axis[3 * i - 2], axis[3 * i - 1]] : [0, 1, 0]
    }
    axis[3 * i] = a[0]; axis[3 * i + 1] = a[1]; axis[3 * i + 2] = a[2]
  }
  // After a recovery deployment / tumble OpenRocket stops computing the attitude: replace its frozen value by the derived one.
  const events = (b.events ?? []).map((e) => ({ type: e.type, label: e.label, time: e.time, source: e.source }))
  const derived = new Uint8Array(n)
  let derivedFrom = NaN, derivedKind: AttitudeMode | null = null
  const k0 = derivedStart(t, series['angle_of_attack'] ?? null, events)
  if (k0 >= 0) {
    const sw = carry(series['wind_velocity'] ?? null, 0), wd = carry(series['wind_direction'] ?? null, 0)
    const wind = new Float64Array(n * 3)
    for (let i = 0; i < n; i++) { const v = windBlowVector(wd ? wd[i] : 0), s = sw ? sw[i] : 0; wind[3 * i] = v[0] * s; wind[3 * i + 1] = v[1] * s; wind[3 * i + 2] = v[2] * s }
    const changes = events.filter((e) => FREEZE_EVENTS.includes(e.type)).sort((x, y) => x.time - y.time)
    const modeAt = (i: number): AttitudeMode => { let m: AttitudeMode = 'recovery'; for (const e of changes) { if (e.time > t[i] + 1e-6) break; m = e.type === 'TUMBLE' ? 'tumble' : 'recovery' } return m }
    const hit = events.find((e) => e.type === 'GROUND_HIT')
    let ground: number | undefined
    for (let i = k0 + 1; i < n; i++) if (hit ? t[i] >= hit.time - 1e-6 : up && up[i] <= 0.01) { ground = i; break }
    deriveAttitude({ t, vel, wind, axis, start: k0, modeAt, ground })
    for (let i = k0; i < n; i++) derived[i] = 1
    derivedFrom = t[k0]; derivedKind = modeAt(k0)
    // the readout shows the derived attitude through the same channels
    const th = new Float64Array(n), ph = new Float64Array(n)
    for (let i = 0; i < n; i++) {
      if (i > k0) { const g = anglesFromAxis([axis[3 * i], axis[3 * i + 1], axis[3 * i + 2]]); th[i] = g.theta; ph[i] = g.phi } else { th[i] = theta ? theta[i] : Math.PI / 2; ph[i] = phi ? phi[i] : 0 }
    }
    series['vertical_orientation_zenith'] = th; series['lateral_orientation_azimuth'] = ph
    units['vertical_orientation_zenith'] ??= 'rad'; units['lateral_orientation_azimuth'] ??= 'rad'
  }
  const quat = buildQuaternions(t, axis, series['roll_rate'] ?? null)
  const anchor = continuousAnchor(t, carry(series['cg_location'] ?? null, NaN), sepTimes)
  return { name: b.name, n, t, pos, axis, vel, quat, anchor, series, units, birth, events, derivedFrom, derivedKind, derived }
}

export interface FlightTracks {
  tracks: BranchTrack[]
  /** Start of the playable range, end of the last branch (s). */
  duration: number
  markers: FlightMarker[]
  /** Bounding box of every branch, three.js coordinates, always including the launch pad. */
  bounds: { min: V3; max: V3 }
  /** Largest horizontal distance from the pad / highest altitude (m). */
  maxHorizontal: number
  maxAltitude: number
}

export function buildFlightTracks(branches: FlightBranch[]): FlightTracks | null {
  // separation events (by time) of the whole flight; branch i > 0 is born at the separation event whose source is the branch's name
  const sepTimes: number[] = []
  for (const b of branches) for (const e of b.events ?? []) if (e.type === 'STAGE_SEPARATION' && !sepTimes.some((x) => Math.abs(x - e.time) < 1e-6)) sepTimes.push(e.time)
  const tracks: BranchTrack[] = []
  branches.forEach((b, i) => {
    const birth = i === 0 ? 0 : branchBirth(b, branches[0])
    const tr = buildBranchTrack(b, birth, sepTimes)
    if (tr) tracks.push({ ...tr, birth })
  })
  if (!tracks.length) return null
  let duration = 0
  const min: V3 = [0, 0, 0], max: V3 = [0, 0, 0]
  let maxH = 0, maxAlt = 0
  for (const tr of tracks) {
    duration = Math.max(duration, tr.t[tr.n - 1])
    for (let i = 0; i < tr.n; i++) for (let k = 0; k < 3; k++) { const v = tr.pos[3 * i + k]; if (v < min[k]) min[k] = v; if (v > max[k]) max[k] = v }
    for (let i = 0; i < tr.n; i++) { maxH = Math.max(maxH, Math.hypot(tr.pos[3 * i], tr.pos[3 * i + 2])); maxAlt = Math.max(maxAlt, tr.pos[3 * i + 1]) }
  }
  return { tracks, duration, markers: buildMarkers(branches), bounds: { min, max }, maxHorizontal: maxH, maxAltitude: maxAlt }
}

/** A booster branch starts at the STAGE_SEPARATION event it owns (source = its own name); falls back to the first separation of the main branch. */
export function branchBirth(b: FlightBranch, main: FlightBranch): number {
  const own = (b.events ?? []).find((e) => e.type === 'STAGE_SEPARATION' && e.source === b.name)
  if (own) return own.time
  const any = (b.events ?? []).find((e) => e.type === 'STAGE_SEPARATION') ?? (main.events ?? []).find((e) => e.type === 'STAGE_SEPARATION' && e.source === b.name)
  return any ? any.time : NaN
}

// ------------------------------------------------------------------ sampling
export interface Sample { i: number; f: number }
/** Index i and fraction f such that time ≈ t[i] + f·(t[i+1] − t[i]); clamped to the track. Binary search. */
export function locate(t: ArrayLike<number>, x: number): Sample {
  const n = t.length
  if (n < 2 || !(x > t[0])) return { i: 0, f: 0 }
  if (x >= t[n - 1]) return { i: n - 2, f: 1 }
  let lo = 0, hi = n - 1
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (t[m] <= x) lo = m; else hi = m }
  const d = t[hi] - t[lo]
  return { i: lo, f: d > 1e-12 ? (x - t[lo]) / d : 0 }
}

export function lerpSeries(a: ArrayLike<number>, s: Sample): number {
  const n = a.length
  if (!n) return NaN
  const i = Math.min(s.i, n - 1), j = Math.min(s.i + 1, n - 1)
  const x = a[i], y = a[j]
  if (Number.isFinite(x) && Number.isFinite(y)) return x + (y - x) * s.f
  // a gap on one side (the engine reports null, e.g. the angle of attack after landing): use the side that has a value, nearest first
  if (s.f < 0.5) return Number.isFinite(x) ? x : Number.isFinite(y) ? y : NaN
  return Number.isFinite(y) ? y : Number.isFinite(x) ? x : NaN
}
/** Value of a flight variable at time x (NaN when the track does not have it or the value is a gap). */
export function seriesAt(tr: BranchTrack, key: string, x: number): number {
  const a = tr.series[key]
  return a ? lerpSeries(a, locate(tr.t, x)) : NaN
}

/** True when, at time x, the attitude of the branch comes from OPRocket's derivation instead of OpenRocket. */
export const isDerivedAt = (tr: Pick<BranchTrack, 'derivedFrom'>, x: number): boolean => Number.isFinite(tr.derivedFrom) && x >= tr.derivedFrom - 1e-9

export interface Pose { pos: V3; quat: Quat; axis: V3; vel: V3; anchor: number; /** the attitude at this time is OPRocket's derivation, not OpenRocket's */ derived: boolean }
/** Position, orientation (slerp), nose axis, velocity and CG anchor at time x. Times outside the track clamp to its first / last sample. */
export function poseAt(tr: BranchTrack, x: number): Pose {
  const s = locate(tr.t, x), i = s.i, j = Math.min(i + 1, tr.n - 1), f = tr.n < 2 ? 0 : s.f
  const l3 = (arr: Float64Array): V3 => [0, 1, 2].map((k) => arr[3 * i + k] + (arr[3 * j + k] - arr[3 * i + k]) * f) as V3
  const qa: Quat = [tr.quat[4 * i], tr.quat[4 * i + 1], tr.quat[4 * i + 2], tr.quat[4 * i + 3]]
  const qb: Quat = [tr.quat[4 * j], tr.quat[4 * j + 1], tr.quat[4 * j + 2], tr.quat[4 * j + 3]]
  const a = tr.anchor
  const an = Number.isFinite(a[i]) && Number.isFinite(a[j]) ? a[i] + (a[j] - a[i]) * f : Number.isFinite(a[i]) ? a[i] : Number.isFinite(a[j]) ? a[j] : NaN
  return { pos: l3(tr.pos), quat: quatSlerp(qa, qb, f), axis: normalize3(l3(tr.axis)), vel: l3(tr.vel), anchor: an, derived: isDerivedAt(tr, x) }
}

// ------------------------------------------------------------------ events
export interface FlightMarker { id: string; type: string; label: string; time: number; /** index of the branch that reported it */ branch: number; branchName: string; source?: string; major: boolean }

const MARKER_SKIP = new Set(['LAUNCH', 'SIMULATION_END', 'SIM_WARN', 'ALTITUDE'])
/** Which of several simultaneous events names the moment (most important first). */
const PRIORITY = ['STAGE_SEPARATION', 'APOGEE', 'GROUND_HIT', 'LIFTOFF', 'RECOVERY_DEVICE_DEPLOYMENT', 'BURNOUT', 'TUMBLE', 'LAUNCHROD', 'EJECTION_CHARGE', 'IGNITION']
const MARKER_MAJOR = new Set(['LIFTOFF', 'BURNOUT', 'APOGEE', 'RECOVERY_DEVICE_DEPLOYMENT', 'GROUND_HIT', 'STAGE_SEPARATION'])

/** Flight events for the timeline, merged over all branches (a stage separation is reported by two branches but is one marker), sorted by time. */
export function buildMarkers(branches: Pick<FlightBranch, 'name' | 'events'>[]): FlightMarker[] {
  const out: FlightMarker[] = []
  branches.forEach((b, bi) => {
    for (const e of b.events ?? []) {
      if (MARKER_SKIP.has(e.type) || !Number.isFinite(e.time)) continue
      // the same event copied into several branches (stage separation, events of the stage that was dropped) is one marker
      if (out.some((m) => m.type === e.type && m.source === e.source && Math.abs(m.time - e.time) < 1e-6)) continue
      out.push({ id: `${e.type}:${e.time.toFixed(6)}:${e.source ?? ''}:${bi}`, type: e.type, label: e.label, time: e.time, branch: bi, branchName: b.name, source: e.source, major: MARKER_MAJOR.has(e.type) })
    }
  })
  return out.sort((a, b) => a.time - b.time || a.branch - b.branch)
}

/** Markers that would sit on top of each other on the slider, drawn as one dot (its hover text lists them all). */
export interface MarkerGroup { /** where the dot sits and where a click jumps to: the time of the primary event */ time: number; items: FlightMarker[]; /** the most important event of the group: decides the dot's look and name */ primary: FlightMarker }
export function groupMarkers(markers: FlightMarker[], duration: number, minGapFraction = 0.012): MarkerGroup[] {
  const gap = Math.max(0, duration) * minGapFraction
  const out: MarkerGroup[] = []
  for (const m of markers) {
    const g = out[out.length - 1]
    if (g && m.time - g.time <= gap) g.items.push(m)
    else out.push({ time: m.time, items: [m], primary: m })
  }
  for (const g of out) {
    const rank = (x: FlightMarker): number => { const i = PRIORITY.indexOf(x.type); return i < 0 ? PRIORITY.length : i }
    g.primary = g.items.reduce((best, x) => (rank(x) < rank(best) ? x : best), g.items[0])
    g.time = g.primary.time
  }
  return out
}

/** Next marker strictly after / before time `t` (with a small tolerance so that jumping to a marker and pressing "next" moves on). */
export function neighbourMarker(markers: FlightMarker[], t: number, dir: 1 | -1, tol = 1e-3): FlightMarker | null {
  if (dir > 0) { for (const m of markers) if (m.time > t + tol) return m; return null }
  for (let i = markers.length - 1; i >= 0; i--) if (markers[i].time < t - tol) return markers[i]
  return null
}
/** The most recent marker at or before time `t` (the "phase" of the flight), or null before the first one. Of several at the same moment the most important wins. */
export function markerAtOrBefore(markers: FlightMarker[], t: number, tol = 1e-6): FlightMarker | null {
  let last = -Infinity
  for (const m of markers) { if (m.time <= t + tol) last = m.time; else break }
  if (last === -Infinity) return null
  const rank = (x: FlightMarker): number => { const i = PRIORITY.indexOf(x.type); return i < 0 ? PRIORITY.length : i }
  let best: FlightMarker | null = null
  for (const m of markers) if (Math.abs(m.time - last) < 1e-6 && (!best || rank(m) < rank(best))) best = m
  return best
}
/** First marker of a type (optionally restricted to a branch). */
export function findMarker(markers: FlightMarker[], type: string, branch?: number): FlightMarker | null {
  return markers.find((m) => m.type === type && (branch === undefined || m.branch === branch)) ?? null
}

// ------------------------------------------------------------------ stages (which parts of the drawing belong to which branch)
export interface StageDef {
  id: string
  name: string
  kind: 'axial' | 'parallel'
  /** Ids of the components that belong to this stage and to no nested parallel stage. */
  own: string[]
  /** Stages that leave together with this one when it separates (itself, the stages below it, and everything nested). */
  withLower: string[]
}

/** Stages of a design tree: axial stages are the children of the rocket (top to bottom), parallel stages hang off components. */
export function collectStages(root: TreeNode): StageDef[] {
  const defs: StageDef[] = []
  const nested = new Map<string, string[]>() // stage id -> ids of the stages (transitively) nested inside it
  const walk = (n: TreeNode, owner: StageDef | null, chain: StageDef[]): void => {
    let cur = owner, ch = chain
    if (n.type === 'AxialStage' || n.type === 'ParallelStage') {
      const d: StageDef = { id: n.id, name: n.name, kind: n.type === 'AxialStage' ? 'axial' : 'parallel', own: [], withLower: [] }
      defs.push(d)
      for (const s of chain) nested.get(s.id)!.push(d.id)
      nested.set(d.id, [])
      cur = d; ch = [...chain, d]
    } else if (n.type !== 'Rocket' && cur) cur.own.push(n.id)
    for (const c of n.children ?? []) walk(c, cur, ch)
  }
  walk(root, null, [])
  const axial = defs.filter((d) => d.kind === 'axial')
  for (const d of defs) {
    const ids = new Set<string>([d.id, ...(nested.get(d.id) ?? [])])
    if (d.kind === 'axial') for (const a of axial.slice(axial.indexOf(d))) { ids.add(a.id); for (const x of nested.get(a.id) ?? []) ids.add(x) }
    d.withLower = [...ids]
  }
  return defs
}

export interface BranchPlan { name: string; birth: number; /** separations that happen to this branch (not its own birth) */ seps: { time: number; source?: string }[] }

export function planBranches(tracks: Pick<BranchTrack, 'name' | 'birth' | 'events'>[]): BranchPlan[] {
  return tracks.map((tr, i) => ({
    name: tr.name,
    birth: tr.birth,
    seps: tr.events.filter((e) => e.type === 'STAGE_SEPARATION' && !(i > 0 && e.source === tr.name)).map((e) => ({ time: e.time, source: e.source }))
  }))
}

/**
 * Which stages each branch shows at time t. Branch 0 starts with every stage; a booster branch is born at its separation with the stages that
 * left with it; each later separation inside a branch removes the stages that left. A stage never belongs to two branches at once.
 * Returns stage id -> branch index.
 */
export function stageOwners(stages: StageDef[], plan: BranchPlan[], t: number): Map<string, number> {
  const owner = new Map<string, number>()
  if (!stages.length) return owner
  const byName = (name: string | undefined, pool: Iterable<string>): StageDef | undefined => {
    const set = new Set(pool)
    return stages.find((s) => s.name === name && set.has(s.id))
  }
  plan.forEach((bp, bi) => {
    if (bi > 0 && !(t >= bp.birth)) return // not separated yet (also false for NaN)
    let set: Set<string>
    if (bi === 0) set = new Set(stages.map((s) => s.id))
    else {
      const me = stages.find((s) => s.name === bp.name && s.id !== stages[0].id) ?? stages.find((s) => s.name === bp.name)
      set = new Set(me ? me.withLower : [])
    }
    for (const sp of bp.seps) {
      if (sp.time > t) continue
      const gone = byName(sp.source, set)
      if (gone) for (const id of gone.withLower) set.delete(id)
    }
    for (const id of set) owner.set(id, bi)
  })
  return owner
}

/** Which stage a component (by id) belongs to; components that sit outside any stage go with the first one. */
export function stageIndexOfComponents(stages: StageDef[]): Map<string, string> {
  const m = new Map<string, string>()
  for (const s of stages) for (const id of s.own) m.set(id, s.id)
  return m
}

// ------------------------------------------------------------------ scale helpers
/** 1, 2 or 5 times a power of ten that is at least `x` (x > 0). */
export function niceCeil(x: number): number {
  if (!(x > 0) || !Number.isFinite(x)) return 1
  const p = Math.pow(10, Math.floor(Math.log10(x)))
  const m = x / p
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p
}
/** A "nice" step (1/2/5 × 10^k) near `x`, rounding to the closest of the three. */
export function niceStep(x: number): number {
  if (!(x > 0) || !Number.isFinite(x)) return 1
  const p = Math.pow(10, Math.floor(Math.log10(x)))
  const m = x / p
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p
}

export interface GridPlan { /** metres */ cell: number; /** cells from the pad to the edge, each side */ half: number; /** label, in the user's unit system */ label: string }
/** Ground grid that covers the flight: cell size in nice display units (metres or feet). */
export function gridPlan(maxHorizontal: number, maxAltitude: number, imperial: boolean): GridPlan {
  const k = imperial ? 0.3048 : 1
  const half = Math.max(maxHorizontal * 1.25, maxAltitude * 0.35, 25)
  const cell = niceStep(half / k / 5) * k
  const cells = Math.max(2, Math.ceil(half / cell))
  const v = cell / k
  return { cell, half: cells, label: `${v >= 1000 && !imperial ? `${v / 1000} km` : `${v} ${imperial ? 'ft' : 'm'}`}` }
}

// ------------------------------------------------------------------ playback
export const SPEEDS: { value: number; label: string }[] = [
  { value: 0.25, label: '0.25×' }, { value: 0.5, label: '0.5×' }, { value: 1, label: 'Real time (1×)' },
  { value: 2, label: '2×' }, { value: 4, label: '4×' }, { value: 8, label: '8×' }, { value: 16, label: '16×' }, { value: 32, label: '32×' }
]
/** Advance the playhead by `dtWall` seconds of wall time at `speed`; stops at the end. */
export function advance(t: number, dtWall: number, speed: number, duration: number): { t: number; ended: boolean } {
  const nt = t + Math.max(0, Math.min(dtWall, 0.25)) * speed // a stalled frame (tab in the background) must not jump the flight
  return nt >= duration ? { t: duration, ended: true } : { t: nt, ended: false }
}
export const clampTime = (t: number, duration: number): number => (Number.isFinite(t) ? Math.min(Math.max(t, 0), duration) : 0)
/** Step size of the arrow keys (s of flight time): fine, or coarse with Shift. */
export const stepSize = (coarse: boolean): number => (coarse ? 1 : 0.1)

/** 0..1 rocket-plume strength from thrust (a tenth of the peak is already a visible flame). */
export function plumeLevel(thrust: number, maxThrust: number): number {
  if (!(thrust > 0) || !(maxThrust > 0)) return 0
  return Math.min(1, 0.12 + 0.88 * (thrust / maxThrust))
}

/** Compass bearing (rad, 0 = north, clockwise) the wind blows TOWARDS as a three.js horizontal unit vector, given OpenRocket's "from" direction. */
export function windBlowVector(fromBearing: number): V3 {
  const b = fromBearing + Math.PI
  return enuToThree(Math.sin(b), Math.cos(b), 0)
}
