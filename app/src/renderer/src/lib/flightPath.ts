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
import { HANG_ZETA, ROLL_TAU, CORD_CLASSES, runDescent, type DeployedTether, type DescentInput, type PhaseChange } from './descentPhysics'
import { DEFAULT_CORD_LENGTH, attachSide, type AttachSide, type DesignInfo, type DeviceSpec } from './recoveryDesign'

import {
  axisFromAngles, cross, dot, enuToThree, len3, normalize3, QIDENT, quatAxisAngle, quatFromUnitVectors, quatMul, quatNormalize, quatRotate, quatSlerp, type Quat, type V3
} from './mathx'
export { axisFromAngles, enuToThree, normalize3, quatAxisAngle, quatFromUnitVectors, quatMul, quatNormalize, quatRotate, quatSlerp, QIDENT }
export type { Quat, V3 }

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
 * From that sample on OPRocket integrates the rotation itself (descentPhysics.ts: rigid body, RK4) from OpenRocket's last attitude and
 * angular rate, with the centre-of-gravity path, the air and the chute force taken from OpenRocket's own channels, and with the
 * recovery device attached where the design attaches it (recoveryDesign.ts). Everything from that sample on is marked as derived.
 */
export type AttitudeMode = 'recovery' | 'tumble'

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

/** Body frame of the physics (z along the nose) -> the drawn mesh (nose along -x): mesh = body * MESH_FROM_BODY. */
const BODY_TO_MESH: Quat = quatAxisAngle([0, 1, 0], -Math.PI / 2)
const MESH_FROM_BODY: Quat = [-BODY_TO_MESH[0], -BODY_TO_MESH[1], -BODY_TO_MESH[2], BODY_TO_MESH[3]]

/** What the derivation used, for the note in the UI. */
export interface DerivedDevice {
  name: string
  kind: 'parachute' | 'streamer' | 'unknown'
  /** The design says where it attaches (false = the default was used). */
  known: boolean
  side: AttachSide
  /** Attachment point, metres ahead of (+) or behind (-) the CG. */
  z: number
  tether: number
  cord: { length: number; material: string | null } | null
  mountedIn: string
  anchor: string
  /** Time of its deployment event. */
  time: number
}
export interface DerivedInfo {
  /** Mode at the handoff. */
  kind: AttitudeMode
  devices: DerivedDevice[]
  /** Time the rocket starts to tumble (no chute), if it does. */
  tumbleFrom: number | null
  /** Mass properties and the aerodynamic data taken from OpenRocket's last real samples. */
  mass: number
  ixx: number
  izz: number
  cna: number
  /** Centre of pressure relative to the CG, m (negative = aft = stable). */
  zCp: number
  /** The time the derivation ends (ground contact or the end of the data). */
  tEnd: number
}

/** The derived attitude, densely sampled (the rotation can be faster than OpenRocket's sample spacing). */
export interface DenseAttitude {
  n: number
  t: Float64Array
  /** Mesh -> world rotation [x,y,z,w], 4 per record. */
  quat: Float64Array
  axis: Float64Array
  /** theta, phi, angle of attack, roll / pitch / yaw rate, by OpenRocket's variable keys. */
  series: Record<string, Float64Array>
}
/** Variables the derivation provides (and the Visualizer reads from `att`) after the handoff. */
export const DERIVED_KEYS = ['vertical_orientation_zenith', 'lateral_orientation_azimuth', 'angle_of_attack', 'roll_rate', 'pitch_rate', 'yaw_rate'] as const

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
   * Time from which the attitude of this branch is NOT OpenRocket's but derived by OPRocket (descentPhysics.ts): from the first recovery device
   * deployment / tumbling of the branch until its end. NaN = every sample is OpenRocket's own attitude.
   */
  derivedFrom: number
  /** What the derivation assumed at `derivedFrom`: 'recovery' (hanging under a parachute / streamer) or 'tumble' (tumbling without one). */
  derivedKind: AttitudeMode | null
  /** 1 where the sample's attitude (axis, quat, and the derived series) comes from the derivation, else 0. */
  derived: Uint8Array
  /** What the derivation used (devices and where they attach, mass properties); null when nothing is derived. */
  derivedInfo: DerivedInfo | null
  /** The derived attitude at fine time steps (used by `poseAt` / `seriesAt` from `derivedFrom` on); null when nothing is derived. */
  att: DenseAttitude | null
}

/** Flight variables the Visualizer asks the engine for. */
export const VIZ_VARIABLES = [
  'time', 'altitude', 'position_east_of_launch', 'position_north_of_launch', 'lateral_distance', 'lateral_direction',
  'vertical_orientation_zenith', 'lateral_orientation_azimuth', 'roll_rate', 'pitch_rate', 'yaw_rate', 'angle_of_attack',
  'vertical_velocity', 'total_velocity', 'lateral_velocity', 'vertical_acceleration', 'total_acceleration', 'mach_number', 'thrust', 'drag_force',
  'stability_margin_calibers', 'cg_location', 'cp_location', 'mass', 'wind_velocity', 'wind_direction',
  // what the descent physics needs
  'air_density', 'longitudinal_moment_of_inertia', 'rotational_moment_of_inertia', 'normal_force_coefficient', 'axial_drag_coefficient', 'reference_area', 'reference_length'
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

/** Where a branch gets its design knowledge from: the analysed design, the branch plan (which stages a branch carries) and the branch's index. */
export interface DesignContext { design?: DesignInfo | null; plan?: BranchPlan[]; index: number }

const lastFinite = (a: Float64Array | undefined, from: number, fb: number): number => {
  if (!a) return fb
  for (let i = Math.min(from, a.length - 1); i >= 0; i--) if (Number.isFinite(a[i])) return a[i]
  return fb
}
const median = (v: number[]): number => { const s = v.slice().sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN }

interface DescentArrays {
  t: Float64Array; n: number; pos: Float64Array; vel: Float64Array; axis: Float64Array; quat: Float64Array
  series: Record<string, Float64Array>; events: TrackEvent[]; ctx: DesignContext
}

/**
 * Everything the physics needs to start from sample `k`: OpenRocket's attitude and angular rate there, the air and the chute force along the
 * rest of the flight, the mass properties and aerodynamics from its last real samples, and the devices of the branch with where the design
 * attaches them. `opts.predict` = use the same machinery on a part of the flight OpenRocket did compute (no tethers, free rocket), for checks.
 */
function descentInput(o: DescentArrays, k: number, opts: { predict?: { tEnd: number } } = {}): { input: DescentInput; info: DerivedInfo } {
  const { t, n, series, events, ctx } = o
  const fin = (key: string, from: number, fb: number): number => lastFinite(series[key], from, fb)
  // ---- air and canopy force, sample by sample
  const sw = carry(series['wind_velocity'] ?? null, 0), wd = carry(series['wind_direction'] ?? null, 0)
  const wind = new Float64Array(n * 3)
  for (let i = 0; i < n; i++) { const v = windBlowVector(wd ? wd[i] : 0), s = sw ? sw[i] : 0; wind[3 * i] = v[0] * s; wind[3 * i + 1] = v[1] * s; wind[3 * i + 2] = v[2] * s }
  const rho = new Float64Array(n), drag = new Float64Array(n)
  for (let i = 0; i < n; i++) { rho[i] = fin('air_density', i, 1.2); drag[i] = Number.isFinite(series['drag_force']?.[i]) ? series['drag_force'][i] : 0 }
  // ---- mass properties, geometry and aerodynamics from OpenRocket's last real samples
  const mass = fin('mass', k, 1)
  const dia = Math.max(1e-3, fin('reference_length', k, 0.05))
  const aRef = Math.max(1e-6, fin('reference_area', k, Math.PI * dia * dia / 4))
  const xCg = fin('cg_location', k, NaN)
  const design = ctx.design ?? null
  // extent of the airframe this branch still carries
  let x0 = Infinity, x1 = -Infinity
  if (design && ctx.plan && Number.isFinite(xCg)) {
    const owners = stageOwners(design.stages, ctx.plan, t[k])
    for (const [sid, bi] of owners) if (bi === ctx.index) { const e = design.extents.get(sid); if (e) { x0 = Math.min(x0, e.x0); x1 = Math.max(x1, e.x1) } }
  }
  const cgOk = Number.isFinite(xCg)
  if (!(x1 > x0)) { x0 = 0; x1 = cgOk ? 2 * xCg : 10 * dia } // unknown: assume the CG is in the middle
  const len = x1 - x0
  const cg = cgOk ? xCg : (x0 + x1) / 2
  const cpRaw = fin('cp_location', k - 1, NaN)
  const xCp = Number.isFinite(cpRaw) && cpRaw > 0 ? cpRaw : cg + 1.5 * dia // no CP: assume a stable rocket
  const ixx = fin('longitudinal_moment_of_inertia', k, NaN), izz = fin('rotational_moment_of_inertia', k, NaN)
  const ixxV = Number.isFinite(ixx) && ixx > 0 ? ixx : mass * len * len / 12
  const izzV = Number.isFinite(izz) && izz > 0 ? izz : mass * dia * dia / 8
  // normal force from the last real samples: CN = CNa sin(alpha) up to a separation limit CN_max. The slope comes from the small angles, the
  // limit from the large ones (a rocket that hangs or tumbles sees large angles).
  const cn = series['normal_force_coefficient'], aoa = series['angle_of_attack']
  const small: number[] = [], big: number[] = [], bigSlope: number[] = []
  for (let i = Math.max(0, k - 60); i < k; i++) {
    const c = cn?.[i], a = aoa?.[i]
    if (!Number.isFinite(c) || !Number.isFinite(a) || a <= 0.03 || a >= 1.5) continue
    if (a < 0.35) small.push(c / Math.sin(a)); else { big.push(c); bigSlope.push(c / Math.sin(a)) }
  }
  const pick = (v: number[]): number => { const m = median(v); return Number.isFinite(m) && m > 0 ? m : NaN }
  const cna = [pick(small), pick(bigSlope), 6].find((x) => Number.isFinite(x))!
  const cnMax = big.length >= 2 && Number.isFinite(pick(big)) ? Math.max(pick(big), 0.2 * cna) : Infinity
  const cdAx = Math.min(1.5, Math.max(0.2, fin('axial_drag_coefficient', k - 1, 0.6)))

  // ---- devices deployed by this branch (in the order of their events), matched to the design
  const predict = !!opts.predict
  const depl = predict ? [] : events.filter((e) => e.type === 'RECOVERY_DEVICE_DEPLOYMENT').sort((a, b) => a.time - b.time)
  const used = new Set<string>()
  const tethers: DeployedTether[] = [], devices: DerivedDevice[] = []
  for (const e of depl) {
    const own = design && ctx.plan ? stageOwners(design.stages, ctx.plan, e.time) : new Map<string, number>()
    const cand = (design?.devices ?? []).filter((d) => d.name === e.source && !used.has(d.id) && (own.size === 0 || own.get(d.stageId) === ctx.index))
    const d: DeviceSpec | undefined = cand[0] ?? (design?.devices ?? []).find((x) => x.name === e.source && !used.has(x.id))
    if (d) used.add(d.id)
    const z = d ? cg - d.xAttach : 0.25 * len // unknown device: attached forward
    const length = (d ? d.cordLength : DEFAULT_CORD_LENGTH) + (d ? d.lineLength : 0)
    const cc = CORD_CLASSES[d ? d.cordClass : 'nylon']
    tethers.push({ time: e.time, z, length, cda: d ? d.cda : 0.3, omega: cc.omega, zeta: cc.zeta })
    devices.push({
      name: e.source ?? (d?.name ?? 'Recovery device'), kind: d ? d.kind : 'unknown', known: !!d, side: attachSide(z, len), z, tether: length,
      cord: d && d.hasCord ? { length: d.cordLength, material: d.cordMaterial } : null, mountedIn: d ? d.parentName : 'unknown', anchor: d ? d.anchor : 'default', time: e.time
    })
  }
  // ---- what the rocket is doing when: tumbling (free) or hanging (tethers)
  const phases: PhaseChange[] = predict ? [{ time: t[k], mode: 'tumble' }]
    : events.filter((e) => FREEZE_EVENTS.includes(e.type)).sort((a, b) => a.time - b.time).map((e) => ({ time: e.time, mode: e.type === 'TUMBLE' ? 'tumble' : 'recovery' }))
  let mode0: AttitudeMode = phases.length ? phases[0].mode : 'recovery'
  for (const p of phases) { if (p.time <= t[k] + 1e-6) mode0 = p.mode; else break }
  const tumbleEv = predict ? undefined : events.find((e) => e.type === 'TUMBLE')
  // ---- end of the derivation: ground contact
  const hit = events.find((e) => e.type === 'GROUND_HIT')
  const up = series['altitude']
  let tEnd = t[n - 1]
  if (opts.predict) tEnd = opts.predict.tEnd
  else if (hit) tEnd = Math.min(tEnd, Math.max(t[k], hit.time))
  else if (up) for (let i = k + 1; i < n; i++) if (up[i] <= 0.01) { tEnd = t[i]; break }
  // ---- initial state: OpenRocket's last attitude and angular rate
  const qMesh0: Quat = [o.quat[4 * k], o.quat[4 * k + 1], o.quat[4 * k + 2], o.quat[4 * k + 3]]
  const q0 = quatNormalize(quatMul(qMesh0, BODY_TO_MESH))
  const ax = (i: number): V3 => [o.axis[3 * i], o.axis[3 * i + 1], o.axis[3 * i + 2]]
  let j = k - 1
  while (j > 0 && t[k] - t[j] < 0.15 && k - j < 8) j--
  let wBody: V3 = [0, 0, 0]
  if (k >= 1 && t[k] - t[j] > 1e-6) {
    const a = ax(k), aj = ax(j), ad: V3 = [(a[0] - aj[0]) / (t[k] - t[j]), (a[1] - aj[1]) / (t[k] - t[j]), (a[2] - aj[2]) / (t[k] - t[j])]
    wBody = quatRotate([-q0[0], -q0[1], -q0[2], q0[3]], cross(a, ad)) // the transverse angular velocity that carries the nose along
  }
  wBody = [wBody[0], wBody[1], fin('roll_rate', predict ? k : k - 1, 0)]
  const mag = len3(wBody)
  if (mag > 20) wBody = [wBody[0] * 20 / mag, wBody[1] * 20 / mag, wBody[2] * 20 / mag]
  // damping of the swing: a fraction of critical for the hang (CdA-weighted lever arm)
  const totCda = tethers.reduce((s, d) => s + d.cda, 0)
  const rEff = totCda > 0 ? tethers.reduce((s, d) => s + d.cda * Math.abs(d.z), 0) / totCda : 0
  const rotDamp = tethers.length ? 2 * HANG_ZETA * Math.sqrt(ixxV * mass * 9.81 * Math.max(rEff, 0.02)) : 0
  // sway of the CG under the canopy (pendulum of the shroud + cord length): the same fraction of critical damping
  const hangLen = tethers.length ? tethers.reduce((a, d) => a + d.cda * (d.length + Math.abs(d.z)), 0) / totCda : 1
  const swingDamp = tethers.length ? 2 * HANG_ZETA * mass * Math.sqrt(9.81 / Math.max(hangLen, 0.3)) : 0
  const input: DescentInput = {
    t, vel: o.vel, wind, rho, drag, k, q0, w0: wBody, phases: phases.length ? phases : [{ time: t[k], mode: 'recovery' }], tethers, tEnd,
    body: { mass, ixx: ixxV, izz: izzV, omegaT: CORD_CLASSES.nylon.omega, zetaT: CORD_CLASSES.nylon.zeta, cna, cnMax, aRef, zCp: cg - xCp, aPlan: dia * len, zLo: cg - x1, zHi: cg - x0, cdCross: 1.2, cdAxial: cdAx, rotDamp, swingDamp, rollDamp: 1 / ROLL_TAU, gMin: 2 }
  }
  return { input, info: { kind: mode0, devices, tumbleFrom: tumbleEv ? tumbleEv.time : null, mass, ixx: ixxV, izz: izzV, cna, zCp: cg - xCp, tEnd } }
}

/** Check for the physics: OpenRocket's attitude over a part of the flight it did compute (samples i0 .. i1), predicted by the same model from sample i0 on
 * (free rocket: aerodynamics and inertia only, velocity and wind from the data). Returns the predicted nose vector at every dense record. */
export function predictCoast(tr: BranchTrack, i0: number, i1: number, ctx: DesignContext = { index: 0 }): { t: Float64Array; axis: Float64Array; n: number } {
  const o: DescentArrays = { t: tr.t, n: tr.n, pos: tr.pos, vel: tr.vel, axis: tr.axis, quat: tr.quat, series: tr.series, events: tr.events, ctx }
  const { input } = descentInput(o, i0, { predict: { tEnd: tr.t[i1] } })
  const r = runDescent(input)
  return { t: r.t.slice(0, r.n), axis: r.axis.slice(0, 3 * r.n), n: r.n }
}

/**
 * Integrates the attitude of one branch from the sample k0 (the first one OpenRocket did not compute) to the ground and writes the result into
 * the track: the sample arrays (axis, quat, series) from k0 on, plus the dense `att`. Everything before k0 is OpenRocket's and is not touched.
 */
function deriveBranch(o: DescentArrays & { units: Record<string, string> }, k0: number): { att: DenseAttitude; info: DerivedInfo } {
  const { t, n, series } = o
  const { input, info } = descentInput(o, k0)
  const res = runDescent(input)
  // ---- dense attitude (mesh quaternions, theta / phi, rates)
  const m = res.n
  const att: DenseAttitude = { n: m, t: res.t.slice(0, m), quat: new Float64Array(4 * m), axis: res.axis.slice(0, 3 * m), series: {} }
  for (const k of DERIVED_KEYS) att.series[k] = new Float64Array(m)
  for (let i = 0; i < m; i++) {
    const qb: Quat = [res.q[4 * i], res.q[4 * i + 1], res.q[4 * i + 2], res.q[4 * i + 3]]
    att.quat.set(quatNormalize(quatMul(qb, MESH_FROM_BODY)), 4 * i)
    const g = anglesFromAxis([res.axis[3 * i], res.axis[3 * i + 1], res.axis[3 * i + 2]])
    att.series['vertical_orientation_zenith'][i] = g.theta; att.series['lateral_orientation_azimuth'][i] = g.phi
    att.series['angle_of_attack'][i] = res.aoa[i]; att.series['roll_rate'][i] = res.rollRate[i]
    att.series['pitch_rate'][i] = res.pitchRate[i]; att.series['yaw_rate'][i] = res.yawRate[i]
  }
  // ---- the sample arrays from k0 on follow the dense attitude (held after the ground contact)
  const unitsFor: Record<string, string> = { vertical_orientation_zenith: 'rad', lateral_orientation_azimuth: 'rad', angle_of_attack: 'rad', roll_rate: 'rad/s', pitch_rate: 'rad/s', yaw_rate: 'rad/s' }
  for (const k of DERIVED_KEYS) { series[k] = series[k] ?? new Float64Array(n).fill(NaN); o.units[k] ??= unitsFor[k] }
  for (let i = k0; i < n; i++) {
    const s = locate(att.t, Math.min(t[i], att.t[m - 1])), a = Math.min(s.i, m - 1), c = Math.min(s.i + 1, m - 1)
    const qa: Quat = [att.quat[4 * a], att.quat[4 * a + 1], att.quat[4 * a + 2], att.quat[4 * a + 3]], qc: Quat = [att.quat[4 * c], att.quat[4 * c + 1], att.quat[4 * c + 2], att.quat[4 * c + 3]]
    const q = quatSlerp(qa, qc, s.f)
    o.quat.set(q, 4 * i)
    const nose = quatRotate(q, MESH_NOSE)
    o.axis[3 * i] = nose[0]; o.axis[3 * i + 1] = nose[1]; o.axis[3 * i + 2] = nose[2]
    for (const k of DERIVED_KEYS) series[k][i] = lerpSeries(att.series[k], { i: a, f: c === a ? 0 : s.f })
  }
  return { att, info }
}

export function buildBranchTrack(b: FlightBranch, birth: number, sepTimes: number[], ctx: DesignContext = { index: 0 }): BranchTrack | null {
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
  const events = (b.events ?? []).map((e) => ({ type: e.type, label: e.label, time: e.time, source: e.source }))
  const quat = buildQuaternions(t, axis, series['roll_rate'] ?? null)
  const derived = new Uint8Array(n)
  let derivedFrom = NaN, derivedKind: AttitudeMode | null = null, derivedInfo: DerivedInfo | null = null, att: DenseAttitude | null = null
  // After a recovery deployment / tumble OpenRocket stops computing the attitude: integrate it (descentPhysics) from its last real value.
  const k0 = derivedStart(t, series['angle_of_attack'] ?? null, events)
  if (k0 >= 0) {
    const r = deriveBranch({ t, n, pos, vel, axis, quat, series, units, events, ctx }, k0)
    att = r.att; derivedInfo = r.info; derivedKind = r.info.kind
    for (let i = k0; i < n; i++) derived[i] = 1
    derivedFrom = t[k0]
  }
  const anchor = continuousAnchor(t, carry(series['cg_location'] ?? null, NaN), sepTimes)
  return { name: b.name, n, t, pos, axis, vel, quat, anchor, series, units, birth, events, derivedFrom, derivedKind, derived, derivedInfo, att }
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

export function buildFlightTracks(branches: FlightBranch[], design: DesignInfo | null = null): FlightTracks | null {
  // separation events (by time) of the whole flight; branch i > 0 is born at the separation event whose source is the branch's name
  const sepTimes: number[] = []
  for (const b of branches) for (const e of b.events ?? []) if (e.type === 'STAGE_SEPARATION' && !sepTimes.some((x) => Math.abs(x - e.time) < 1e-6)) sepTimes.push(e.time)
  const tracks: BranchTrack[] = []
  const births = branches.map((b, i) => (i === 0 ? 0 : branchBirth(b, branches[0])))
  const plan = planBranches(branches.map((b, i) => ({ name: b.name, birth: births[i], events: (b.events ?? []).map((e) => ({ type: e.type, label: e.label, time: e.time, source: e.source })) })))
  branches.forEach((b, i) => {
    const birth = births[i]
    const tr = buildBranchTrack(b, birth, sepTimes, { design, plan, index: i })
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
  const d = tr.att?.series[key]
  if (d && tr.att && isDerivedAt(tr, x)) return lerpSeries(d, locate(tr.att.t, x)) // the derived attitude is sampled finer than OpenRocket's data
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
  const derived = isDerivedAt(tr, x)
  let quat: Quat, axis: V3
  if (derived && tr.att) {
    const d = tr.att, u = locate(d.t, x), a = u.i, c = Math.min(a + 1, d.n - 1), g = d.n < 2 ? 0 : u.f
    quat = quatSlerp([d.quat[4 * a], d.quat[4 * a + 1], d.quat[4 * a + 2], d.quat[4 * a + 3]], [d.quat[4 * c], d.quat[4 * c + 1], d.quat[4 * c + 2], d.quat[4 * c + 3]], g)
    axis = normalize3(quatRotate(quat, MESH_NOSE))
  } else {
    quat = quatSlerp([tr.quat[4 * i], tr.quat[4 * i + 1], tr.quat[4 * i + 2], tr.quat[4 * i + 3]], [tr.quat[4 * j], tr.quat[4 * j + 1], tr.quat[4 * j + 2], tr.quat[4 * j + 3]], f)
    axis = normalize3(l3(tr.axis))
  }
  const an = tr.anchor
  const anchor = Number.isFinite(an[i]) && Number.isFinite(an[j]) ? an[i] + (an[j] - an[i]) * f : Number.isFinite(an[i]) ? an[i] : Number.isFinite(an[j]) ? an[j] : NaN
  return { pos: l3(tr.pos), quat, axis, vel: l3(tr.vel), anchor, derived }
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
