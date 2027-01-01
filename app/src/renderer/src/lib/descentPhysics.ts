// Rigid-body attitude physics for the part of a flight that OpenRocket does not compute: after a recovery device deploys (the rocket hangs from
// it) and while a rocket tumbles. Pure maths (no DOM, no three.js); precomputed once per branch when a simulation is loaded.
//
// What is kept from OpenRocket: the centre-of-gravity path (position / velocity), the air (wind, density) and the force the canopy exerts
// (OpenRocket's drag force on the point mass). What this adds: the rotation of the rocket about its centre of gravity, integrated with RK4 at a
// fixed small step from OpenRocket's last attitude and angular rate.
//
// Frame: three.js axes (x = East, y = Up, z = -North); body frame: z along the nose, x / y transverse (the rocket is axisymmetric in its mass:
// Ixx = Iyy). q rotates body -> world. Nothing in here depends on how the body is drawn.
//
// Model (all of it is an approximation OpenRocket itself does not make; see docs/VISUALIZER.md):
//  * Frame of the canopy. OpenRocket moves the centre of gravity (CG) with acceleration a_OR = (F_chute + m g) / m. In the frame that follows the
//    CG, gravity therefore looks like g_eff = g - a_OR = -F_chute / m: "down" is the direction the chute pulls against, whatever the rocket is
//    doing. A hanging rocket is a pendulum in g_eff. (Gravity has no torque about the CG; the pendulum torque is the tether force acting at the
//    attachment point, which at steady descent equals m g_eff.)
//  * Tether(s). Each deployed recovery device is a spring-damper string of length (shock cord + shroud lines) from the canopy point to the
//    attachment point on the rocket. The canopy sits along -g_eff, so the string is taut and carries the chute force. Spring stiffness is very
//    stiff (its natural frequency depends on the cord class) so the stretch is millimetres; the CG may swing relative to the canopy (y, v).
//  * Aerodynamics of the body: normal force N = q A_ref CNa sin(alpha) at the centre of pressure (from the last OpenRocket values), cross-flow drag
//    at the centre of the body planform, axial drag. They are evaluated at the velocity of their own point (CG velocity + omega x r), which also
//    gives aerodynamic rotational damping. The same model, without the tether, drives a tumbling rocket.
//  * Extra damping of the swing (cord / canopy losses, an assumed fraction of critical for both the rotation and the sway of the CG under the canopy)
//    and a small roll damping; roll about the axis is otherwise free, so angular momentum about
//    the axis is conserved (Euler's equations).
import { cross, dot, len3, normalize3, quatMul, quatNormalize, quatRotate, type Quat, type V3 } from './mathx'

// ------------------------------------------------------------------ specification
export interface TetherSpec {
  /** Attachment point along the body axis, metres from the CG, positive towards the nose. */
  z: number
  /** Free length from the attachment point to the canopy (shock cord + shroud lines), metres. */
  length: number
  /** Share of the chute force this tether carries (stiffness share), the shares of all active tethers sum to 1. */
  share: number
  /** Natural frequency (rad/s) and damping ratio of this tether along its length (default: the body's). */
  omega?: number
  zeta?: number
}

export interface BodySpec {
  mass: number
  /** Moment of inertia about a transverse axis through the CG (kg m^2). */
  ixx: number
  /** Moment of inertia about the rocket axis (kg m^2). */
  izz: number
  /** Active tethers; empty = the rocket is not attached to anything (tumbling). */
  tethers: TetherSpec[]
  /** Natural frequency (rad/s) and damping ratio of the tether along its length. */
  omegaT: number
  zetaT: number
  /** Normal force slope per radian at small angles, normalised with `aRef`, and the largest normal force coefficient (the force stops growing
   * when the flow separates): CN(alpha) = min(cna * sin(alpha), cnMax). */
  cna: number
  cnMax: number
  aRef: number
  /** Centre of pressure, metres from the CG, positive towards the nose (negative = aft of the CG = stable). */
  zCp: number
  /** Body planform area (m^2) spread evenly between the tail (zLo) and the nose tip (zHi), metres from the CG (+ towards the nose), and the
   * cross-flow drag coefficient of it. The cross-flow drag is integrated over CROSS_STRIPS strips, which also gives the rotational damping. */
  aPlan: number
  zLo: number
  zHi: number
  cdCross: number
  /** Axial drag coefficient (normalised with aRef). */
  cdAxial: number
  /** Extra damping of the swing, N m s (torque = -c * transverse angular rate). */
  rotDamp: number
  /** Damping of the swing of the centre of gravity relative to the canopy, N s/m (the canopy's own drag, not modelled otherwise). */
  swingDamp: number
  /** Roll damping, 1/s. */
  rollDamp: number
  /** Effective weight (m/s^2) below which the canopy is not pulling yet; the string is slack while the chute force is below m * gMin. */
  gMin: number
}

export interface Inputs {
  /** Velocity of the CG relative to the air (world, m/s). */
  vRel: V3
  /** Air density, kg/m^3. */
  rho: number
  /** Effective gravity in the CG frame (m/s^2), g - a_OR = -F_chute / m. */
  gEff: V3
}

/** Cord classes by the material names OpenRocket uses: axial stiffness frequency (rad/s) and damping ratio of the tether. */
export const CORD_CLASSES = {
  elastic: { omega: 12, zeta: 0.3 },
  nylon: { omega: 25, zeta: 0.2 },
  stiff: { omega: 40, zeta: 0.1 }
} as const
export type CordClass = keyof typeof CORD_CLASSES
export function cordClassOf(material: string | null | undefined): CordClass {
  const m = (material ?? '').toLowerCase()
  if (/elastic|rubber|bungee/.test(m)) return 'elastic'
  if (/kevlar|spectra|dyneema|steel|wire|thread|cable/.test(m)) return 'stiff'
  return 'nylon'
}

/** Damping ratio (of critical) of the swing assumed for cord / canopy losses, on top of the aerodynamic damping that comes out of the model. */
export const HANG_ZETA = 0.1
/** Roll damping time constant (s): 1 / rollDamp. */
export const ROLL_TAU = 20

// ------------------------------------------------------------------ dynamics
/** Strips the cross-flow drag of the body is integrated over. */
export const CROSS_STRIPS = 8

/** State vector layout: q (4), omega in the body frame (3), CG offset from its equilibrium under the canopy y (3), its velocity v (3). */
export const STATE_N = 13
export type State = number[]

export function initialState(q: Quat, w: V3): State {
  return [q[0], q[1], q[2], q[3], w[0], w[1], w[2], 0, 0, 0, 0, 0, 0]
}

const addv = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const scalev = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k]
const subv = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const conj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]]

/** Canopy point of a tether, in the CG frame: against the effective gravity, a full tether away, scaled down while the canopy is barely pulling. */
function canopyPoint(t: TetherSpec, inp: Inputs, gMin: number): V3 {
  const gm = len3(inp.gEff)
  if (gm < 1e-12) return [0, 0, 0]
  const f = Math.min(1, gm / Math.max(gMin, 1e-9))
  const d = scalev(inp.gEff, -1 / gm)
  return scalev(d, (t.length + Math.abs(t.z)) * f)
}

/** Time derivative of the state (into `out`). */
export function derivative(s: ArrayLike<number>, b: BodySpec, inp: Inputs, out: number[]): void {
  const q: Quat = [s[0], s[1], s[2], s[3]]
  const w: V3 = [s[4], s[5], s[6]]
  const taut = b.tethers.length > 0
  const y: V3 = [s[7], s[8], s[9]], v: V3 = [s[10], s[11], s[12]]
  const a = quatRotate(q, [0, 0, 1])
  const wW = quatRotate(q, w)
  const wxa = cross(wW, a)
  const vAir: V3 = taut ? addv(inp.vRel, v) : inp.vRel
  let F: V3 = [0, 0, 0]
  let T: V3 = [0, 0, 0] // torque about the CG, world frame
  const rho = inp.rho
  if (rho > 0) {
    if (b.cna > 0 && b.aRef > 0) {
      // normal force at the centre of pressure: -1/2 rho |u| A (CN/sin alpha) u_n   (= q A CN(alpha), against the lateral velocity)
      const u = addv(vAir, scalev(wxa, b.zCp))
      const un = subv(u, scalev(a, dot(u, a)))
      const V = len3(u), sinA = V > 1e-9 ? len3(un) / V : 0
      const slope = Math.min(b.cna, b.cnMax / Math.max(sinA, 1e-6)) // = CN(alpha) / sin(alpha)
      const f = scalev(un, -0.5 * rho * V * b.aRef * slope)
      F = addv(F, f); T = addv(T, cross(scalev(a, b.zCp), f))
    }
    if (b.aPlan > 0 && b.cdCross > 0 && b.zHi > b.zLo) {
      const dz = (b.zHi - b.zLo) / CROSS_STRIPS, ca = 0.5 * rho * b.cdCross * (b.aPlan / CROSS_STRIPS)
      for (let j = 0; j < CROSS_STRIPS; j++) {
        const z = b.zLo + (j + 0.5) * dz
        const u = addv(vAir, scalev(wxa, z))
        const un = subv(u, scalev(a, dot(u, a)))
        const f = scalev(un, -ca * len3(un))
        F = addv(F, f); T = addv(T, cross(scalev(a, z), f))
      }
    }
    if (b.cdAxial > 0 && b.aRef > 0) {
      const ax = dot(vAir, a)
      F = addv(F, scalev(a, -0.5 * rho * b.cdAxial * b.aRef * ax * Math.abs(ax))) // along the axis through the CG: no torque
    }
  }
  if (taut) {
    for (const th of b.tethers) {
      const om = th.omega ?? b.omegaT, k = b.mass * om * om, c = 2 * (th.zeta ?? b.zetaT) * b.mass * om
      const P = canopyPoint(th, inp, b.gMin)
      const r = scalev(a, th.z)
      const A = addv(y, r)
      const d = subv(P, A)
      const dist = len3(d)
      const st = dist - th.length
      if (st > 0 && dist > 1e-9) {
        const dir = scalev(d, 1 / dist)
        const vA = addv(v, scalev(wxa, th.z))
        const tm = th.share * (k * st + c * -dot(dir, vA))
        if (tm > 0) { const f = scalev(dir, tm); F = addv(F, f); T = addv(T, cross(r, f)) }
      }
    }
  }
  if (taut && b.swingDamp > 0) {
    // the canopy damps the swing of the rocket below it: a viscous force on the motion of the CG across the direction the canopy pulls
    const gm = len3(inp.gEff)
    if (gm > 1e-9) { const gh = scalev(inp.gEff, 1 / gm); F = subv(F, scalev(subv(v, scalev(gh, dot(v, gh))), b.swingDamp)) }
  }
  const tb = quatRotate(conj(q), T)
  if (taut) { tb[0] -= b.rotDamp * w[0]; tb[1] -= b.rotDamp * w[1] } // cord / canopy losses of a hanging rocket
  tb[2] -= b.izz * b.rollDamp * w[2]
  const I = b.ixx, Iz = b.izz
  // Euler's equations for Ixx = Iyy: the roll rate is conserved without a torque about the axis
  out[4] = (tb[0] + (I - Iz) * w[1] * w[2]) / I
  out[5] = (tb[1] + (Iz - I) * w[0] * w[2]) / I
  out[6] = tb[2] / Iz
  const dq = quatMul(q, [0.5 * w[0], 0.5 * w[1], 0.5 * w[2], 0])
  out[0] = dq[0]; out[1] = dq[1]; out[2] = dq[2]; out[3] = dq[3]
  if (taut) {
    out[7] = v[0]; out[8] = v[1]; out[9] = v[2]
    out[10] = F[0] / b.mass + inp.gEff[0]; out[11] = F[1] / b.mass + inp.gEff[1]; out[12] = F[2] / b.mass + inp.gEff[2]
  } else { for (let i = 7; i < 13; i++) out[i] = 0 }
}

/** One RK4 step of length h; `at(t)` gives the body and the inputs at a time. Returns a new state (quaternion normalised). */
export function stepRK4(s: State, t: number, h: number, at: (t: number) => { body: BodySpec; inp: Inputs }): State {
  const k1 = new Array<number>(STATE_N), k2 = new Array<number>(STATE_N), k3 = new Array<number>(STATE_N), k4 = new Array<number>(STATE_N)
  const tmp = new Array<number>(STATE_N)
  const ev = (st: State, tt: number, out: number[]): void => { const { body, inp } = at(tt); derivative(st, body, inp, out) }
  ev(s, t, k1)
  for (let i = 0; i < STATE_N; i++) tmp[i] = s[i] + 0.5 * h * k1[i]
  ev(tmp, t + 0.5 * h, k2)
  for (let i = 0; i < STATE_N; i++) tmp[i] = s[i] + 0.5 * h * k2[i]
  ev(tmp, t + 0.5 * h, k3)
  for (let i = 0; i < STATE_N; i++) tmp[i] = s[i] + h * k3[i]
  ev(tmp, t + h, k4)
  const n = new Array<number>(STATE_N)
  for (let i = 0; i < STATE_N; i++) n[i] = s[i] + (h / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i])
  const q = quatNormalize([n[0], n[1], n[2], n[3]])
  n[0] = q[0]; n[1] = q[1]; n[2] = q[2]; n[3] = q[3]
  return n
}

/** Total mechanical energy for constant inputs (J): translational + rotational kinetic, potential in g_eff, and the tether springs. For tests. */
export function energy(s: ArrayLike<number>, b: BodySpec, inp: Inputs): number {
  const w: V3 = [s[4], s[5], s[6]]
  const taut = b.tethers.length > 0
  let e = 0.5 * (b.ixx * (w[0] * w[0] + w[1] * w[1]) + b.izz * w[2] * w[2])
  if (taut) {
    const y: V3 = [s[7], s[8], s[9]], v: V3 = [s[10], s[11], s[12]]
    e += 0.5 * b.mass * dot(v, v) - b.mass * dot(inp.gEff, y)
    const a = quatRotate([s[0], s[1], s[2], s[3]], [0, 0, 1])
    for (const th of b.tethers) {
      const om = th.omega ?? b.omegaT, k = b.mass * om * om
      const st = len3(subv(canopyPoint(th, inp, b.gMin), addv(y, scalev(a, th.z)))) - th.length
      if (st > 0) e += 0.5 * th.share * k * st * st
    }
  }
  return e
}

/** Component of the angular momentum about the rocket axis (kg m^2/s). */
export const axialMomentum = (s: ArrayLike<number>, b: BodySpec): number => b.izz * s[6]

// ------------------------------------------------------------------ one descent
export interface PhaseChange { time: number; mode: 'recovery' | 'tumble' }
export interface DeployedTether { time: number; z: number; length: number; /** drag area Cd * A of the device, m^2 (decides the share) */ cda: number; omega?: number; zeta?: number }

export interface DescentInput {
  /** OpenRocket's sample times and the channels that drive the air and the canopy force. Velocities are three.js vectors, 3 per sample. */
  t: ArrayLike<number>
  vel: ArrayLike<number>
  wind: ArrayLike<number>
  rho: ArrayLike<number>
  drag: ArrayLike<number>
  /** The sample the simulation starts from (OpenRocket's last attitude), its attitude (body -> world) and angular rate (body frame). */
  k: number
  q0: Quat
  w0: V3
  /** Mode changes, sorted by time (the last one at or before the current time applies; before the first one: the first one's mode). */
  phases: PhaseChange[]
  /** Tethers that appear when their device deploys (used while the mode is 'recovery'). */
  tethers: DeployedTether[]
  /** Parameters that do not change with time (`tethers` of the body is filled in from `tethers`). */
  body: Omit<BodySpec, 'tethers'>
  /** Stop here (ground contact, or the last sample). */
  tEnd: number
  h?: number
  outDt?: number
}

export interface DescentOutput {
  n: number
  t: Float64Array
  /** Body -> world quaternion, 4 per record. */
  q: Float64Array
  /** Nose unit vector (world), 3 per record. */
  axis: Float64Array
  /** Angular velocity in the body frame, 3 per record. */
  w: Float64Array
  /** OpenRocket-style angle of attack (angle between the nose and the velocity of the air relative to the CG), rad. */
  aoa: Float64Array
  pitchRate: Float64Array
  yawRate: Float64Array
  rollRate: Float64Array
  /** Number of integration steps that had to be repaired because the state went non-finite (always 0 in practice). */
  repaired: number
}

const DEFAULT_H = 0.01
const DEFAULT_OUT_DT = 0.02

/** Pitch / yaw / roll rates and the angle of attack of a state, given the air velocity relative to the CG. */
export function attitudeOutputs(q: Quat, w: V3, vAir: V3): { aoa: number; pitch: number; yaw: number; roll: number } {
  const a = quatRotate(q, [0, 0, 1]), wW = quatRotate(q, w)
  const sp = len3(vAir)
  if (sp < 1e-6) return { aoa: 0, pitch: 0, yaw: 0, roll: w[2] }
  const u = scalev(vAir, 1 / sp)
  const c = Math.max(-1, Math.min(1, dot(a, u)))
  const aoa = Math.acos(c)
  // pitch: about the normal of the plane of attack (positive = the angle of attack grows); yaw: about the in-plane axis perpendicular to the nose
  let pAx = cross(u, a)
  if (len3(pAx) < 1e-6) pAx = quatRotate(q, [1, 0, 0])
  pAx = normalize3(pAx)
  const inPlane = normalize3(subv(u, scalev(a, c)), quatRotate(q, [0, 1, 0]))
  return { aoa, pitch: dot(wW, pAx), yaw: dot(wW, inPlane), roll: w[2] }
}

/** Integrates the attitude from sample k to tEnd. Deterministic; cost is (tEnd - t_k) / h RK4 steps. */
export function runDescent(inp: DescentInput): DescentOutput {
  const h = inp.h ?? DEFAULT_H
  const per = Math.max(1, Math.round((inp.outDt ?? DEFAULT_OUT_DT) / h))
  const n = inp.t.length
  const k0 = Math.max(0, Math.min(inp.k, n - 1))
  const t0 = inp.t[k0]
  let cur = k0 // cursor into the samples (monotonic)
  const at = (tt: number): { body: BodySpec; inp: Inputs } => {
    while (cur < n - 2 && inp.t[cur + 1] <= tt) cur++
    while (cur > 0 && inp.t[cur] > tt) cur--
    const i0 = cur, i1 = Math.min(n - 1, cur + 1)
    const dt = inp.t[i1] - inp.t[i0]
    const f = dt > 1e-9 ? Math.max(0, Math.min(1, (tt - inp.t[i0]) / dt)) : 0
    const lerp = (arr: ArrayLike<number>, off: number, stride: number): number => {
      const x = arr[stride * i0 + off], y = arr[stride * i1 + off]
      const fx = Number.isFinite(x) ? x : 0, fy = Number.isFinite(y) ? y : fx
      return fx + (fy - fx) * f
    }
    const vRel: V3 = [0, 1, 2].map((c) => lerp(inp.vel, c, 3) - lerp(inp.wind, c, 3)) as V3
    const D = Math.max(0, lerp(inp.drag, 0, 1)), m = inp.body.mass
    const sp = len3(vRel)
    // the chute pulls against the motion through the air: effective gravity is D/m along the motion relative to the air
    const gEff: V3 = sp > 1e-9 ? scalev(vRel, D / m / sp) : [0, 0, 0]
    // mode and active tethers at this time
    let mode: PhaseChange['mode'] = inp.phases.length ? inp.phases[0].mode : 'recovery'
    for (const p of inp.phases) { if (p.time <= tt + 1e-9) mode = p.mode; else break }
    let tethers: TetherSpec[] = []
    if (mode === 'recovery') {
      const active = inp.tethers.filter((d) => d.time <= tt + 1e-9)
      const tot = active.reduce((s, d) => s + Math.max(d.cda, 1e-9), 0)
      tethers = active.map((d) => ({ z: d.z, length: d.length, share: Math.max(d.cda, 1e-9) / tot, omega: d.omega, zeta: d.zeta }))
    }
    return { body: { ...inp.body, tethers }, inp: { vRel, rho: Math.max(0, lerp(inp.rho, 0, 1)), gEff } }
  }
  const steps = Math.max(0, Math.ceil((inp.tEnd - t0) / h - 1e-9))
  const cap = Math.floor(steps / per) + 2
  const out: DescentOutput = {
    n: 0, t: new Float64Array(cap), q: new Float64Array(4 * cap), axis: new Float64Array(3 * cap), w: new Float64Array(3 * cap),
    aoa: new Float64Array(cap), pitchRate: new Float64Array(cap), yawRate: new Float64Array(cap), rollRate: new Float64Array(cap), repaired: 0
  }
  let s = initialState(inp.q0, inp.w0)
  const record = (tt: number): void => {
    const i = out.n++
    const { body, inp: e } = at(tt)
    const q: Quat = [s[0], s[1], s[2], s[3]], w: V3 = [s[4], s[5], s[6]]
    const vAir = body.tethers.length ? addv(e.vRel, [s[10], s[11], s[12]]) : e.vRel
    const o = attitudeOutputs(q, w, vAir)
    const ax = quatRotate(q, [0, 0, 1])
    out.t[i] = tt; out.q.set(q, 4 * i); out.axis.set(ax, 3 * i); out.w.set(w, 3 * i)
    out.aoa[i] = o.aoa; out.pitchRate[i] = o.pitch; out.yawRate[i] = o.yaw; out.rollRate[i] = o.roll
  }
  record(t0)
  let t = t0
  for (let st = 1; st <= steps; st++) {
    const hh = Math.min(h, inp.tEnd - t)
    if (hh <= 1e-12) break
    const next = stepRK4(s, t, hh, at)
    if (next.every(Number.isFinite)) s = next
    else { s = [s[0], s[1], s[2], s[3], 0, 0, 0, 0, 0, 0, 0, 0, 0]; out.repaired++ }
    t += hh
    if (st % per === 0 || st === steps) record(t)
  }
  return out
}
