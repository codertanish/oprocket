import { test, expect } from '@playwright/test'
import {
  STATE_N, axialMomentum, energy, initialState, stepRK4, runDescent,
  type BodySpec, type Inputs, type State, type TetherSpec
} from '../src/renderer/src/lib/descentPhysics'
import { quatAxisAngle, quatFromUnitVectors, quatMul, quatRotate, type Quat, type V3 } from '../src/renderer/src/lib/mathx'

// The rigid-body attitude physics of the Visualizer (descentPhysics.ts) against cases with a known answer: pendulum period and damping,
// conservation laws, equilibrium attitude for each attachment, step-size robustness. Pure maths: no Electron, no engine.
const G = 9.81
const deg = (d: number): number => (d * Math.PI) / 180
const DEG = 180 / Math.PI
const angleBetween = (a: V3, b: V3): number => Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(...a) * Math.hypot(...b)))))
const noseOf = (s: ArrayLike<number>): V3 => quatRotate([s[0], s[1], s[2], s[3]], [0, 0, 1])

/** A body with no aerodynamics, no damping and no roll damping (the analytic cases switch things on one at a time). */
const bare = (o: Partial<BodySpec> = {}): BodySpec => ({
  mass: 1, ixx: 0.05, izz: 0.002, tethers: [], omegaT: 100, zetaT: 0, cna: 0, cnMax: Infinity, aRef: 0.005, zCp: -0.1, aPlan: 0, zLo: -0.4, zHi: 0.4,
  cdCross: 1.2, cdAxial: 0, rotDamp: 0, swingDamp: 0, rollDamp: 0, gMin: 2, ...o
})
const tether = (z: number, length: number, extra: Partial<TetherSpec> = {}): TetherSpec => ({ z, length, share: 1, ...extra })
/** Still air, hanging at rest: the canopy holds the rocket up against gravity (effective gravity straight down). */
const STILL: Inputs = { vRel: [0, 0, 0], rho: 0, gEff: [0, -G, 0] }

/** Nose straight up (world +y), tilted by `d` radians about world z (into +x). */
const tilted = (d: number): Quat => quatMul(quatAxisAngle([0, 0, 1], -d), quatFromUnitVectors([0, 0, 1], [0, 1, 0]))

function integrate(s0: State, b: BodySpec, inp: Inputs, T: number, h: number, every = 1): { t: number[]; s: State[] } {
  const t: number[] = [0], s: State[] = [s0]
  let cur = s0
  const n = Math.round(T / h)
  for (let i = 1; i <= n; i++) {
    cur = stepRK4(cur, (i - 1) * h, h, () => ({ body: b, inp }))
    if (i % every === 0) { t.push(i * h); s.push(cur) }
  }
  return { t, s }
}

/** Mean angular frequency (rad/s) from the upward zero crossings of a signal. */
function crossingFrequency(t: number[], x: number[]): number {
  const c: number[] = []
  for (let i = 1; i < x.length; i++) if (x[i - 1] < 0 && x[i] >= 0) c.push(t[i - 1] + (t[i] - t[i - 1]) * (-x[i - 1]) / (x[i] - x[i - 1]))
  expect(c.length).toBeGreaterThan(3)
  return (2 * Math.PI * (c.length - 1)) / (c[c.length - 1] - c[0])
}
/** Successive positive maxima of a signal. */
function peaks(t: number[], x: number[]): { t: number; v: number }[] {
  const p: { t: number; v: number }[] = []
  for (let i = 1; i < x.length - 1; i++) if (x[i] > x[i - 1] && x[i] >= x[i + 1] && x[i] > 0) p.push({ t: t[i], v: x[i] })
  return p
}

/** A rocket (mass m, transverse inertia I) hung by attachment point z ahead of the CG from a string of length l: the two small-swing modes of the double pendulum
 * (string angle th1, body angle th2): M = [[m l^2, -m l z], [-m l z, m z^2 + I]], K = diag(m g l, m g z). Returns lambda = omega^2, the mode shape and a start state. */
function modes(m: number, I: number, z: number, l: number): { lam: number; th1: number; th2: number; zetaOf: (c: number) => number }[] {
  const a = m * l * l, bb = m * z * z + I, cc = m * l * z, Kl = m * G * l, Kz = m * G * z
  const A = a * bb - cc * cc, B = -(Kl * bb + Kz * a), C = Kl * Kz
  const disc = Math.sqrt(B * B - 4 * A * C)
  return [(-B - disc) / (2 * A), (-B + disc) / (2 * A)].map((lam) => {
    const th2 = 1, th1 = (-lam * cc * th2) / (Kl - lam * a)
    // modal damping ratio for a torque -c * (body angular rate): zeta = c u2^2 / (2 omega u'Mu)
    const uMu = a * th1 * th1 - 2 * cc * th1 * th2 + bb * th2 * th2
    return { lam, th1, th2, zetaOf: (c: number) => (c * th2 * th2) / (2 * Math.sqrt(lam) * uMu) }
  })
}
function startInMode(mode: { th1: number; th2: number }, eps: number, z: number, l: number): State {
  const th1 = mode.th1 * eps, th2 = mode.th2 * eps
  const s0 = initialState(tilted(th2), [0, 0, 0]) // the nose tilts by th2 towards +x
  // CG offset from its equilibrium under the canopy: CG = A - z * nose, A = l (sin th1, -cos th1) from the canopy
  s0[7] = l * Math.sin(th1) - z * Math.sin(th2)
  s0[8] = (l + z) - l * Math.cos(th1) - z * Math.cos(th2)
  return s0
}

test.describe('pendulum: rocket hanging from an attachment point in still air', () => {
  const z = 0.3, m = 1, I = 0.05
  const w0 = Math.sqrt((m * G * z) / (I + m * z * z)) // rigid pendulum about the attachment point: (I + m z^2) delta'' + m g z delta = 0

  test('pin limit (a 1 mm tether): undamped period matches sqrt(m g z / (I + m z^2)) within 1 %', () => {
    const l = 0.001
    const b = bare({ mass: m, ixx: I, tethers: [tether(z, l)] })
    const mode = modes(m, I, z, l)[0]
    const { t, s } = integrate(startInMode(mode, deg(3), z, l), b, STILL, 30, 0.002, 5)
    const f = crossingFrequency(t, s.map((x) => noseOf(x)[0]))
    console.log(`  pin-limit pendulum: omega ${f.toFixed(4)} rad/s vs ${w0.toFixed(4)} analytic (${(((f / w0) - 1) * 100).toFixed(3)} %), period ${(2 * Math.PI / f).toFixed(4)} s vs ${(2 * Math.PI / w0).toFixed(4)} s`)
    expect(Math.abs(f / w0 - 1)).toBeLessThan(0.01)
  })

  test('damped (string 0.3 m): the log decrement and damped period follow the modal damping ratio of the torque -c * omega', () => {
    const l = 0.3, m2 = 1
    const mode = modes(m2, I, z, l)[0]
    const zeta = 0.08
    const c = zeta / mode.zetaOf(1) // the torque coefficient that gives the wanted modal damping
    const b = bare({ mass: m2, ixx: I, rotDamp: c, tethers: [tether(z, l)], omegaT: 120 })
    const { t, s } = integrate(startInMode(mode, deg(3), z, l), b, STILL, 25, 0.002, 2)
    const p = peaks(t, s.map((q) => noseOf(q)[0]))
    expect(p.length).toBeGreaterThan(4)
    const decExpected = (2 * Math.PI * zeta) / Math.sqrt(1 - zeta * zeta) // per period
    const dec = Math.log(p[1].v / p[4].v) / 3
    const wd = Math.sqrt(mode.lam) * Math.sqrt(1 - zeta * zeta)
    const per = (p[4].t - p[1].t) / 3
    console.log(`  damped pendulum (zeta ${zeta}, c ${c.toFixed(4)} N m s): log decrement ${dec.toFixed(4)} vs ${decExpected.toFixed(4)} (${(((dec / decExpected) - 1) * 100).toFixed(2)} %), damped period ${per.toFixed(4)} vs ${(2 * Math.PI / wd).toFixed(4)} s`)
    expect(Math.abs(dec / decExpected - 1)).toBeLessThan(0.03)
    expect(Math.abs(per / (2 * Math.PI / wd) - 1)).toBeLessThan(0.01)
  })

  test('with a real tether length the two coupled swing modes have the double-pendulum frequencies', () => {
    const l = 0.5
    const b = bare({ mass: m, ixx: I, tethers: [tether(z, l)], omegaT: 120 })
    modes(m, I, z, l).forEach((mode, k) => {
      const { t, s } = integrate(startInMode(mode, 0.03, z, l), b, STILL, k === 0 ? 40 : 15, 0.002, 5)
      const f = crossingFrequency(t, s.map((x) => noseOf(x)[0]))
      const fa = Math.sqrt(mode.lam)
      console.log(`  double pendulum mode ${k + 1}: omega ${f.toFixed(4)} rad/s vs ${fa.toFixed(4)} analytic (${(((f / fa) - 1) * 100).toFixed(3)} %)`)
      expect(Math.abs(f / fa - 1)).toBeLessThan(0.02)
    })
  })

  test('energy is conserved with damping and aerodynamics off (0.5 rad swing, drift relative to the energy exchanged)', () => {
    const l = 0.3, zz = 0.2, th = 0.5
    const b = bare({ mass: m, ixx: I, tethers: [tether(zz, l)], omegaT: 30 })
    const s0 = initialState(tilted(th), [0, 0, 0]); s0[7] = -zz * Math.sin(th); s0[8] = (l + zz) - l - zz * Math.cos(th) // string vertical, rocket tilted
    const e0 = energy(s0, b, STILL)
    let cur = s0, worst = 0
    const h = 0.0025
    for (let i = 0; i < 8000; i++) { // 20 s
      cur = stepRK4(cur, i * h, h, () => ({ body: b, inp: STILL }))
      worst = Math.max(worst, Math.abs(energy(cur, b, STILL) - e0))
    }
    const scale = m * G * zz * (1 - Math.cos(th)) // the potential energy exchanged over a swing
    console.log(`  energy drift over 20 s: ${worst.toExponential(2)} J (swing energy ${scale.toFixed(4)} J, ${((worst / scale) * 100).toExponential(2)} %)`)
    expect(worst / scale).toBeLessThan(1e-3)
  })

  test('axial angular momentum is conserved while the rocket swings (no torque about its axis)', () => {
    const b = bare({ mass: m, ixx: I, tethers: [tether(0.25, 0.4)], omegaT: 40 })
    const s0 = initialState(tilted(0.4), [0.2, -0.1, 3])
    const L0 = axialMomentum(s0, b)
    let cur = s0, worst = 0
    for (let i = 0; i < 4000; i++) { cur = stepRK4(cur, i * 0.005, 0.005, () => ({ body: b, inp: STILL })); worst = Math.max(worst, Math.abs(axialMomentum(cur, b) - L0)) }
    console.log(`  axial momentum drift over 20 s: ${worst.toExponential(2)} of ${L0.toExponential(2)} kg m^2/s`)
    expect(worst).toBeLessThan(1e-12)
  })
})

test.describe('free rigid body (no tether, no air)', () => {
  test('torque-free: world angular momentum, kinetic energy and axial rate are constant, the quaternion stays unit length', () => {
    const b = bare({ ixx: 0.05, izz: 0.002 })
    const w0: V3 = [1.0, 0.3, 5]
    const s0 = initialState(tilted(0.7), w0)
    const Lw = (s: ArrayLike<number>): V3 => quatRotate([s[0], s[1], s[2], s[3]], [b.ixx * s[4], b.ixx * s[5], b.izz * s[6]])
    const L0 = Lw(s0), e0 = energy(s0, b, STILL)
    let cur = s0, worstL = 0, worstE = 0, worstN = 0, worstW = 0
    for (let i = 0; i < 20000; i++) { // 200 s
      cur = stepRK4(cur, i * 0.01, 0.01, () => ({ body: b, inp: STILL }))
      const L = Lw(cur)
      worstL = Math.max(worstL, Math.hypot(L[0] - L0[0], L[1] - L0[1], L[2] - L0[2]) / Math.hypot(...L0))
      worstE = Math.max(worstE, Math.abs(energy(cur, b, STILL) - e0) / e0)
      worstN = Math.max(worstN, Math.abs(Math.hypot(cur[0], cur[1], cur[2], cur[3]) - 1))
      worstW = Math.max(worstW, Math.abs(cur[6] - w0[2]))
    }
    console.log(`  torque-free body over 200 s: |dL|/|L| ${worstL.toExponential(2)}, |dE|/E ${worstE.toExponential(2)}, |q|-1 ${worstN.toExponential(2)}, axial rate drift ${worstW.toExponential(2)} rad/s`)
    expect(worstL).toBeLessThan(1e-5); expect(worstE).toBeLessThan(1e-5); expect(worstN).toBeLessThan(1e-12); expect(worstW).toBeLessThan(1e-12)
  })

  test('with a tether and the air on, the quaternion still stays unit length and the state finite for a long run', () => {
    const b = bare({ cna: 20, cnMax: 3, aPlan: 0.08, cdAxial: 0.6, rotDamp: 0.05, rollDamp: 0.05, tethers: [tether(0.3, 0.5)], omegaT: 25, zetaT: 0.2 })
    const inp: Inputs = { vRel: [2, -6, 1], rho: 1.1, gEff: [0.3 * 1.5, -9.4, 0.15] }
    const { s } = integrate(initialState(tilted(1.2), [2, -1, 4]), b, inp, 120, 0.01, 50)
    for (const st of s) { expect(st.length).toBe(STATE_N); expect(st.every(Number.isFinite)).toBe(true); expect(Math.abs(Math.hypot(st[0], st[1], st[2], st[3]) - 1)).toBeLessThan(1e-12) }
  })
})

test.describe('where the rocket settles, by where it is attached', () => {
  // A steady descent in a relative wind: the chute pulls against the motion through the air. Effective gravity is 9.81 along the motion relative to the air.
  const rocket = (tethers: TetherSpec[], zCp = -0.25, o: Partial<BodySpec> = {}): BodySpec =>
    bare({ mass: 0.8, ixx: 0.04, izz: 0.002, cna: 18, cnMax: 3, aRef: 0.005, zCp, aPlan: 0.08, zLo: -0.45, zHi: 0.45, cdAxial: 0.6, rotDamp: 0.6 * 2 * 0.1 * Math.sqrt(0.04 * 0.8 * 9.81 * 0.3), swingDamp: 2 * 0.1 * 0.8 * Math.sqrt(9.81 / 1.3), rollDamp: 0.05, omegaT: 25, zetaT: 0.2, tethers, ...o })
  const windy = (vx: number, vy: number): { inp: Inputs; up: V3 } => {
    const sp = Math.hypot(vx, vy)
    return { inp: { vRel: [vx, vy, 0], rho: 1.2, gEff: [(vx / sp) * G, (vy / sp) * G, 0] }, up: [-vx / sp, -vy / sp, 0] }
  }
  const settle = (b: BodySpec, inp: Inputs, start: Quat): V3 => noseOf(integrate(initialState(start, [0, 0, 0]), b, inp, 90, 0.01, 1000).s.pop()!)

  for (const [vx, vy] of [[0, -5], [3, -5]] as [number, number][]) {
    const label = vx === 0 ? 'still air' : `relative wind with a ${vx} m/s crosswind`
    const { inp, up } = windy(vx, vy)
    test(`${label}: attached forward of the CG (nose cone / forward tube) the nose points up to the canopy, tail hangs down`, () => {
      const nose = settle(rocket([tether(0.35, 1.0)]), inp, tilted(deg(50)))
      const err = angleBetween(nose, up) * DEG
      console.log(`  forward attachment, ${label}: nose ${err.toFixed(2)} deg from the direction of the canopy (AoA ${(angleBetween(nose, [-up[0], -up[1], -up[2]]) * DEG).toFixed(1)} deg)`)
      expect(err).toBeLessThan(4)
    })
    test(`${label}: attached aft of the CG the nose points down, away from the canopy`, () => {
      const nose = settle(rocket([tether(-0.35, 1.0)]), inp, tilted(deg(140)))
      const err = angleBetween(nose, [-up[0], -up[1], -up[2]]) * DEG
      console.log(`  aft attachment, ${label}: nose ${err.toFixed(2)} deg from straight away from the canopy`)
      expect(err).toBeLessThan(4)
    })
    test(`${label}: attached at the CG the hang gives no torque and the body weathercocks into the wind, nose along the motion`, () => {
      const nose = settle(rocket([tether(0.0, 1.0)]), inp, tilted(deg(70)))
      const err = angleBetween(nose, [-up[0], -up[1], -up[2]]) * DEG
      console.log(`  mid attachment (CP aft of the CG), ${label}: nose ${err.toFixed(2)} deg from the relative wind`)
      expect(err).toBeLessThan(4)
    })
  }

  test('an unstable body (CP ahead of the CG) with no tether (tumbling) settles tail first: nose away from its motion', () => {
    const b = rocket([], +0.08, { cdAxial: 1.0 })
    const inp: Inputs = { vRel: [0, -15, 0], rho: 1.2, gEff: [0, 0, 0] }
    const nose = noseOf(integrate(initialState(tilted(deg(160)), [0, 0, 0]), b, inp, 120, 0.01, 12000).s.pop()!)
    const aoa = angleBetween(nose, [0, -1, 0]) * DEG
    console.log(`  tumble, CP 0.08 m ahead of the CG: settles with AoA ${aoa.toFixed(1)} deg`)
    expect(aoa).toBeGreaterThan(170)
  })

  test('a rocket started with a different attitude than the one it settles to decays to it and does not keep spinning', () => {
    const { inp } = windy(0, -5)
    const b = rocket([tether(0.35, 1.0)])
    const run = integrate(initialState(tilted(deg(80)), [0.5, 0.5, 0]), b, inp, 60, 0.01, 100)
    const last = run.s[run.s.length - 1]
    expect(Math.hypot(last[4], last[5])).toBeLessThan(0.02)
  })
})

test.describe('step size', () => {
  test('the result hardly depends on the step (0.001 .. 0.02 s), with the air, the tether and the damping on', () => {
    const b: BodySpec = bare({
      mass: 0.8, ixx: 0.04, izz: 0.002, cna: 18, cnMax: 3, zCp: -0.2, aPlan: 0.08, zLo: -0.45, zHi: 0.45, cdAxial: 0.6, rotDamp: 0.09, swingDamp: 0.44, rollDamp: 0.05,
      omegaT: 25, zetaT: 0.2, tethers: [tether(0.3, 0.8, { omega: 25, zeta: 0.2 })]
    })
    const inp: Inputs = { vRel: [2, -5, 0], rho: 1.2, gEff: [(2 / Math.hypot(2, 5)) * G, (-5 / Math.hypot(2, 5)) * G, 0] }
    const ref = noseOf(integrate(initialState(tilted(deg(40)), [0.3, 0, 1]), b, inp, 10, 0.001).s.pop()!)
    for (const h of [0.002, 0.005, 0.01, 0.02]) {
      const n = noseOf(integrate(initialState(tilted(deg(40)), [0.3, 0, 1]), b, inp, 10, h).s.pop()!)
      const e = angleBetween(n, ref) * DEG
      console.log(`  step ${h} s: nose after 10 s differs from the 0.001 s run by ${e.toFixed(4)} deg`)
      expect(e).toBeLessThan(0.5)
    }
  })

  test('runDescent is deterministic and produces evenly spaced output that ends at the requested time', () => {
    const n = 100
    const t = Array.from({ length: n }, (_, i) => i * 0.5)
    const mk = (): ReturnType<typeof runDescent> => runDescent({
      t, vel: new Float64Array(3 * n).map((_, i) => (i % 3 === 1 ? -5 : 0)), wind: new Float64Array(3 * n), rho: new Float64Array(n).fill(1.2), drag: new Float64Array(n).fill(0.8 * G),
      k: 0, q0: tilted(0.5), w0: [0.1, 0, 0], phases: [{ time: 0, mode: 'recovery' }], tethers: [{ time: 0, z: 0.3, length: 0.8, cda: 0.5 }],
      body: { mass: 0.8, ixx: 0.04, izz: 0.002, omegaT: 25, zetaT: 0.2, cna: 18, cnMax: 3, aRef: 0.005, zCp: -0.2, aPlan: 0.08, zLo: -0.45, zHi: 0.45, cdCross: 1.2, cdAxial: 0.6, rotDamp: 0.09, swingDamp: 0.44, rollDamp: 0.05, gMin: 2 },
      tEnd: 30
    })
    const a = mk(), b = mk()
    expect(a.n).toBe(b.n); expect(Array.from(a.axis.slice(0, 3 * a.n))).toEqual(Array.from(b.axis.slice(0, 3 * b.n)))
    expect(a.t[a.n - 1]).toBeCloseTo(30, 9); expect(a.t[1] - a.t[0]).toBeCloseTo(0.02, 12); expect(a.repaired).toBe(0)
    for (let i = 0; i < a.n; i++) { expect(Number.isFinite(a.aoa[i] + a.pitchRate[i] + a.yawRate[i] + a.rollRate[i])).toBe(true) }
  })
})
