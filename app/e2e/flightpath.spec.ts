import { test, expect } from '@playwright/test'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { EngineClient } from '@oprocket/engine-client'
import {
  DESCENT_TAU, RECOVERY_SAG, anglesFromAxis, attitudeTarget, deriveAttitude, derivedStart, isDerivedAt,
  MESH_NOSE, advance, axisFromAngles, buildFlightTracks, buildMarkers, buildQuaternions, collectStages, continuousAnchor, enuToThree, findMarker, gridPlan, groupMarkers,
  lerpSeries, locate, markerAtOrBefore, neighbourMarker, niceCeil, niceStep, planBranches, plumeLevel, poseAt, quatFromUnitVectors, quatRotate, quatSlerp, seriesAt,
  stageOwners, windBlowVector, type BranchTrack, type V3
} from '../src/renderer/src/lib/flightPath'
import type { FlightBranch, TreeNode } from '../src/shared/types'

// Pure maths of the flight Visualizer (no Electron, no WebGL) + a real OpenRocket flight to check the orientation convention.
const near = (a: V3, b: V3, tol = 1e-9): void => { for (let k = 0; k < 3; k++) expect(a[k]).toBeCloseTo(b[k], -Math.log10(tol)) }
const deg = (d: number): number => (d * Math.PI) / 180

test.describe('orientation conventions', () => {
  test('theta is the elevation above the horizon (90° = up) and phi a compass bearing (0 = north, 90° = east)', () => {
    near(axisFromAngles(Math.PI / 2, 0), [0, 1, 0]) // straight up
    near(axisFromAngles(0, 0), [0, 0, -1]) // horizontal, north  (three.js z = -north)
    near(axisFromAngles(0, Math.PI / 2), [1, 0, 0]) // horizontal, east
    near(axisFromAngles(0, Math.PI), [0, 0, 1]) // horizontal, south
    near(axisFromAngles(deg(45), Math.PI / 2), [Math.SQRT1_2, Math.SQRT1_2, 0]) // 45° up towards the east
    // OpenRocket: theta = atan2(z, hypot(x, y)), phi = atan2(x, y); invert that for a few random vectors
    for (const [e, n, u] of [[0.3, -0.5, 0.8], [-0.7, -0.1, 0.2], [0.1, 0.9, -0.3]]) {
      const l = Math.hypot(e, n, u), x = e / l, y = n / l, z = u / l
      const theta = Math.atan2(z, Math.hypot(x, y)), phi = (Math.atan2(x, y) + 2 * Math.PI) % (2 * Math.PI)
      near(axisFromAngles(theta, phi), enuToThree(x, y, z))
    }
  })
  test('the wind arrow points where the wind blows to (OpenRocket gives the bearing it comes from)', () => {
    near(windBlowVector(Math.PI / 2), [-1, 0, 0], 1e-9) // wind from the east blows west
    near(windBlowVector(0), [0, 0, 1], 1e-9) // wind from the north blows south (+z in three.js)
  })
})

function track(n: number, f: (i: number) => { theta: number; phi: number; roll?: number }, dt = 0.01): { t: Float64Array; axis: Float64Array; roll: Float64Array } {
  const t = new Float64Array(n), axis = new Float64Array(n * 3), roll = new Float64Array(n)
  for (let i = 0; i < n; i++) { const s = f(i); t[i] = i * dt; axis.set(axisFromAngles(s.theta, s.phi), 3 * i); roll[i] = s.roll ?? 0 }
  return { t, axis, roll }
}
const qAt = (q: Float64Array, i: number): [number, number, number, number] => [q[4 * i], q[4 * i + 1], q[4 * i + 2], q[4 * i + 3]]

test.describe('attitude integration', () => {
  test('the drawn nose always lies along the OpenRocket axis, and a vertical rocket with no roll just stays up', () => {
    const up = track(50, () => ({ theta: Math.PI / 2, phi: 0 }))
    const qu = buildQuaternions(up.t, up.axis, up.roll)
    for (let i = 0; i < 50; i++) near(quatRotate(qAt(qu, i), MESH_NOSE), [0, 1, 0])
    // and the body does not twist while it does so
    near(quatRotate(qAt(qu, 49), [0, 0, 1]), quatRotate(qAt(qu, 0), [0, 0, 1]))
    // an arbitrary smooth path
    const wob = track(400, (i) => ({ theta: deg(80 - 0.1 * i + 5 * Math.sin(i / 17)), phi: (i / 40 + 6.2) % (2 * Math.PI) }))
    const qw = buildQuaternions(wob.t, wob.axis, wob.roll)
    for (let i = 0; i < 400; i++) near(quatRotate(qAt(qw, i), MESH_NOSE), [wob.axis[3 * i], wob.axis[3 * i + 1], wob.axis[3 * i + 2]], 1e-7)
  })

  test('roll rate is integrated about the rocket axis (right-handed)', () => {
    const w = 2 * Math.PI // rad/s, one full turn per second
    const s = track(101, () => ({ theta: Math.PI / 2, phi: 0, roll: w }), 0.005) // 0.5 s = half a turn
    const q = buildQuaternions(s.t, s.axis, s.roll)
    // the mesh z axis (a fin direction) is perpendicular to the rocket axis; after a quarter turn about +y (up) it has gone from +z to +x
    const a0 = quatRotate(qAt(q, 0), [0, 0, 1]), a50 = quatRotate(qAt(q, 50), [0, 0, 1]), a100 = quatRotate(qAt(q, 100), [0, 0, 1])
    expect(a0[0] * a50[0] + a0[1] * a50[1] + a0[2] * a50[2]).toBeCloseTo(0, 6) // 90° apart
    expect(a0[0] * a100[0] + a0[1] * a100[1] + a0[2] * a100[2]).toBeCloseTo(-1, 6) // 180° apart
    const cr = [a0[1] * a50[2] - a0[2] * a50[1], a0[2] * a50[0] - a0[0] * a50[2], a0[0] * a50[1] - a0[1] * a50[0]]
    expect(cr[1]).toBeGreaterThan(0.99) // counter-clockwise seen from the nose = rotation about +axis
    near(quatRotate(qAt(q, 100), MESH_NOSE), [0, 1, 0]) // the nose is untouched by roll
  })

  test('with zero roll rate the frame is parallel-transported: a closed cone of the axis leaves a twist of 2π(1 − cos α)', () => {
    const alpha = deg(30), n = 4001
    const s = track(n, (i) => ({ theta: Math.PI / 2 - alpha, phi: (i / (n - 1)) * 2 * Math.PI }), 0.001)
    const q = buildQuaternions(s.t, s.axis, s.roll)
    const a = quatRotate(qAt(q, 0), [0, 0, 1]), b = quatRotate(qAt(q, n - 1), [0, 0, 1])
    near(quatRotate(qAt(q, n - 1), MESH_NOSE), quatRotate(qAt(q, 0), MESH_NOSE), 1e-6)
    const ang = Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))
    expect(ang).toBeCloseTo(2 * Math.PI * (1 - Math.cos(alpha)), 3)
  })

  test('shortest rotation helper and slerp', () => {
    const q = quatFromUnitVectors([-1, 0, 0], [0, 1, 0])
    near(quatRotate(q, [-1, 0, 0]), [0, 1, 0])
    near(quatRotate(quatFromUnitVectors([0, 1, 0], [0, -1, 0]), [0, 1, 0]), [0, -1, 0]) // antiparallel
    const half = quatSlerp([0, 0, 0, 1], quatFromUnitVectors([0, 1, 0], [1, 0, 0]), 0.5) // 90° about -z, halfway = 45°
    near(quatRotate(half, [0, 1, 0]), [Math.SQRT1_2, Math.SQRT1_2, 0])
  })
})

// ---------------------------------------------------------------- tracks, sampling, events
const mkBranch = (name: string, times: number[], extra: Record<string, (number | null)[]>, events: FlightBranch['events'] = []): FlightBranch => ({
  name, points: times.length, events,
  variables: [{ key: 'time', name: 'Time', symbol: 't', unit: 's' }, ...Object.keys(extra).map((k) => ({ key: k, name: k, symbol: '', unit: k.includes('orientation') || k === 'roll_rate' ? 'rad' : 'm' }))],
  data: { time: times, ...extra }
})

test.describe('flight tracks', () => {
  const times = [0, 0.1, 0.2, 0.5, 1, 2, 4]
  const up = times.map(() => Math.PI / 2)
  const east = times.map((t) => t * 10)
  const b = mkBranch('Sustainer', times, {
    altitude: times.map((t) => 100 * t), position_east_of_launch: east, position_north_of_launch: times.map(() => 0),
    vertical_orientation_zenith: up, lateral_orientation_azimuth: times.map(() => 0), roll_rate: times.map(() => 0),
    angle_of_attack: [0, 0.1, 0.2, 0.2, null, null, null]
  }, [
    { type: 'LAUNCH', label: 'Launch', time: 0 }, { type: 'BURNOUT', label: 'Motor burnout', time: 0.5, source: 'Motor' }, { type: 'APOGEE', label: 'Apogee', time: 2 },
    { type: 'GROUND_HIT', label: 'Ground hit', time: 4 }, { type: 'SIMULATION_END', label: 'Simulation end', time: 4 }
  ])
  const flight = buildFlightTracks([b])!

  test('binary search + interpolation, clamped at both ends; gaps (null) never poison a value', () => {
    expect(locate(times, -1)).toEqual({ i: 0, f: 0 })
    expect(locate(times, 0.75).i).toBe(3)
    expect(locate(times, 0.75).f).toBeCloseTo(0.5, 12)
    expect(locate(times, 4)).toEqual({ i: 5, f: 1 })
    expect(locate(times, 99)).toEqual({ i: 5, f: 1 })
    expect(locate([0, 1, 1, 2], 1).i).toBeGreaterThanOrEqual(0) // duplicate times do not divide by zero
    const tr = flight.tracks[0]
    expect(seriesAt(tr, 'altitude', 0.75)).toBeCloseTo(75, 9)
    expect(seriesAt(tr, 'angle_of_attack', 0.15)).toBeCloseTo(0.15, 9)
    expect(seriesAt(tr, 'angle_of_attack', 0.75)).toBeCloseTo(0.2, 9) // between a value and a gap: the value
    expect(Number.isNaN(seriesAt(tr, 'angle_of_attack', 3))).toBe(true) // both gaps
    expect(Number.isNaN(seriesAt(tr, 'no_such_variable', 1))).toBe(true)
    expect(lerpSeries([1, NaN], { i: 0, f: 0.9 })).toBe(1)
  })

  test('pose: position in three.js axes (East, Up, -North), nose up, clamps after the last sample', () => {
    const tr = flight.tracks[0]
    const p = poseAt(tr, 0.75)
    near(p.pos, [7.5, 75, 0], 1e-9)
    near(p.axis, [0, 1, 0])
    near(quatRotate(p.quat, MESH_NOSE), [0, 1, 0])
    near(p.vel, [10, 100, 0], 1e-6)
    const end = poseAt(tr, 1e6)
    near(end.pos, [40, 400, 0])
    expect(flight.duration).toBe(4)
    expect(flight.maxAltitude).toBeCloseTo(400, 9)
    expect(flight.maxHorizontal).toBeCloseTo(40, 9)
  })

  test('events: merged, sorted, de-duplicated; launch / simulation end are not markers; neighbours and phase lookups', () => {
    const m = flight.markers
    expect(m.map((x) => x.type)).toEqual(['BURNOUT', 'APOGEE', 'GROUND_HIT'])
    expect(findMarker(m, 'APOGEE')!.time).toBe(2)
    expect(neighbourMarker(m, 0, 1)!.type).toBe('BURNOUT')
    expect(neighbourMarker(m, 0.5, 1)!.type).toBe('APOGEE') // a marker we are standing on is skipped
    expect(neighbourMarker(m, 2, -1)!.type).toBe('BURNOUT')
    expect(neighbourMarker(m, 4, 1)).toBeNull()
    expect(neighbourMarker(m, 0.2, -1)).toBeNull()
    expect(markerAtOrBefore(m, 0.1)).toBeNull()
    expect(markerAtOrBefore(m, 0.5)!.type).toBe('BURNOUT')
    expect(markerAtOrBefore(m, 3)!.type).toBe('APOGEE')
    const tie = buildMarkers([{ name: 'S', events: [{ type: 'APOGEE', label: '', time: 5 }, { type: 'EJECTION_CHARGE', label: '', time: 5, source: 'x' }] }])
    expect(markerAtOrBefore(tie, 5)!.type).toBe('APOGEE') // several at the same moment: the most important names it
    const two = buildMarkers([
      { name: 'Sustainer', events: [{ type: 'STAGE_SEPARATION', label: 'Stage separation', time: 1.5, source: 'Booster' }, { type: 'APOGEE', label: 'Apogee', time: 9 }] },
      { name: 'Booster', events: [{ type: 'STAGE_SEPARATION', label: 'Stage separation', time: 1.5, source: 'Booster' }, { type: 'APOGEE', label: 'Apogee', time: 5 }] }
    ])
    expect(two.map((x) => `${x.type}@${x.time}/${x.branchName}`)).toEqual(['STAGE_SEPARATION@1.5/Sustainer', 'APOGEE@5/Booster', 'APOGEE@9/Sustainer'])
  })

  test('markers that would overlap on the slider are drawn as one dot, led by the most important event', () => {
    const ev = (type: string, time: number) => ({ type, label: type, time })
    const g = groupMarkers(buildMarkers([{ name: 'S', events: [ev('IGNITION', 0), ev('LIFTOFF', 0.1), ev('BURNOUT', 1.5), ev('EJECTION_CHARGE', 1.52), ev('STAGE_SEPARATION', 1.52), ev('APOGEE', 8), ev('GROUND_HIT', 20)] }]), 20)
    expect(g.map((x) => x.items.map((m) => m.type).join('+'))).toEqual(['IGNITION+LIFTOFF', 'BURNOUT+EJECTION_CHARGE+STAGE_SEPARATION', 'APOGEE', 'GROUND_HIT'])
    expect(g[0].primary.type).toBe('LIFTOFF')
    expect(g[1].primary.type).toBe('STAGE_SEPARATION')
    expect(g[1].time).toBe(1.52) // the dot sits on its most important event
    expect(groupMarkers([], 10)).toEqual([])
    expect(groupMarkers(buildMarkers([{ name: 'S', events: [ev('APOGEE', 1), ev('GROUND_HIT', 1)] }]), 0).length).toBe(1) // zero duration: everything coincides
  })

  test('a track without orientation channels flies nose-first along the velocity; empty data gives no track', () => {
    const t2 = [0, 1, 2, 3]
    const f = buildFlightTracks([mkBranch('S', t2, { altitude: [0, 0, 0, 0], position_east_of_launch: [0, 5, 10, 15], position_north_of_launch: [0, 0, 0, 0] })])!
    near(poseAt(f.tracks[0], 1.5).axis, [1, 0, 0], 1e-6)
    expect(buildFlightTracks([mkBranch('S', [], {})])).toBeNull()
    expect(buildFlightTracks([])).toBeNull()
  })
})

// ---------------------------------------------------------------- stages
const node = (id: string, type: string, name: string, children: TreeNode[] = []): TreeNode =>
  ({ id, type, typeLabel: type, name, absX: 0, length: 0, mass: 0, totalMass: 0, massOverridden: false, geometry: { kind: 'none' }, properties: [], children }) as unknown as TreeNode

test.describe('stages', () => {
  // Sustainer, then a Booster stage below it (an axial stage); the booster has side rockets ("Strap-ons", a parallel stage) mounted on its tube.
  const tree = node('r', 'Rocket', 'Rocket', [
    node('s0', 'AxialStage', 'Sustainer', [node('nose', 'NoseCone', 'Nose'), node('b0', 'BodyTube', 'Upper tube')]),
    node('s1', 'AxialStage', 'Booster', [node('b1', 'BodyTube', 'Lower tube', [node('fins', 'TrapezoidFinSet', 'Fins'), node('p0', 'ParallelStage', 'Strap-ons', [node('pb', 'BodyTube', 'Strap tube')])])])
  ])
  const stages = collectStages(tree)

  test('stages are found with their own components and the stages that leave with them', () => {
    expect(stages.map((s) => `${s.name}:${s.kind}`)).toEqual(['Sustainer:axial', 'Booster:axial', 'Strap-ons:parallel'])
    expect(stages[0].own.sort()).toEqual(['b0', 'nose'])
    expect(stages[1].own.sort()).toEqual(['b1', 'fins'])
    expect(stages[2].own).toEqual(['pb'])
    expect(new Set(stages[1].withLower)).toEqual(new Set(['s1', 'p0']))
    expect(new Set(stages[2].withLower)).toEqual(new Set(['p0']))
    expect(new Set(stages[0].withLower)).toEqual(new Set(['s0', 's1', 'p0']))
  })

  test('who draws what: the sustainer shows everything until the booster separates, then the booster branch takes its stages; strap-ons can leave first', () => {
    const tracks = [
      { name: 'Sustainer', birth: 0, events: [{ type: 'STAGE_SEPARATION', label: '', time: 3, source: 'Booster' }, { type: 'STAGE_SEPARATION', label: '', time: 1, source: 'Strap-ons' }] },
      { name: 'Booster', birth: 3, events: [{ type: 'STAGE_SEPARATION', label: '', time: 3, source: 'Booster' }] },
      { name: 'Strap-ons', birth: 1, events: [{ type: 'STAGE_SEPARATION', label: '', time: 1, source: 'Strap-ons' }] }
    ]
    const plan = planBranches(tracks)
    const own = (t: number): Record<string, number> => Object.fromEntries(stageOwners(stages, plan, t))
    expect(own(0.5)).toEqual({ s0: 0, s1: 0, p0: 0 })
    expect(own(2)).toEqual({ s0: 0, s1: 0, p0: 2 }) // strap-ons gone with their own branch
    expect(own(5)).toEqual({ s0: 0, s1: 1, p0: 2 }) // booster has left too
    expect(stageOwners([], plan, 1).size).toBe(0) // a design without stages never throws
    const unnamed = stageOwners(stages, planBranches([{ name: 'Sustainer', birth: 0, events: [] }, { name: 'Mystery', birth: 2, events: [] }]), 5)
    expect(Object.fromEntries(unnamed)).toEqual({ s0: 0, s1: 0, p0: 0 }) // an unknown branch shows nothing instead of crashing
  })

  test('the CG anchor stays continuous across a separation (only the jump is removed)', () => {
    const t = Array.from({ length: 11 }, (_, i) => i * 0.1)
    const cg = new Float64Array([1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.5, 1.5, 1.5, 1.5, 1.5]) // jumps from 1.0 to 1.5 between t = 0.5 and 0.6
    const a = continuousAnchor(t, cg, [0.5])
    for (let i = 0; i < 11; i++) expect(a[i]).toBeCloseTo(1.0, 12)
    const slow = continuousAnchor(t, new Float64Array(t.map((x) => 1 - 0.001 * x)), [0.5]) // an ordinary slow drift is not a jump
    expect(slow[10]).toBeCloseTo(1 - 0.001, 12)
    expect(Number.isNaN(continuousAnchor(t, null, [0.5])[3])).toBe(true)
  })
})

test.describe('scale and playback helpers', () => {
  test('nice numbers, grid cells in metres or feet', () => {
    expect(niceCeil(0.7)).toBe(1); expect(niceCeil(120)).toBe(200); expect(niceCeil(2000)).toBe(2000)
    expect(niceStep(130)).toBe(100); expect(niceStep(31)).toBe(20); expect(niceStep(600)).toBe(500)
    const m = gridPlan(40, 600, false)
    expect(m.cell).toBe(50); expect(m.label).toBe('50 m'); expect(m.cell * m.half).toBeGreaterThanOrEqual(210)
    const f = gridPlan(40, 600, true)
    expect(f.label).toMatch(/ ft$/); expect(f.cell / 0.3048).toBeCloseTo(Math.round(f.cell / 0.3048), 6)
    expect(gridPlan(0, 0, false).cell).toBeGreaterThan(0) // nothing flew: still a sane grid
  })
  test('advance never overshoots, ignores a stalled frame, and speeds scale it', () => {
    expect(advance(1, 0.016, 1, 10).t).toBeCloseTo(1.016, 12); expect(advance(1, 0.016, 1, 10).ended).toBe(false)
    expect(advance(1, 0.016, 8, 10).t).toBeCloseTo(1.128, 9)
    expect(advance(9.99, 0.05, 1, 10)).toEqual({ t: 10, ended: true })
    expect(advance(1, 30, 1, 100).t).toBeCloseTo(1.25, 9) // tab was in the background for 30 s
    expect(plumeLevel(0, 100)).toBe(0); expect(plumeLevel(100, 100)).toBe(1); expect(plumeLevel(10, 100)).toBeGreaterThan(0.1)
  })
})

// ---------------------------------------------------------------- the real thing: OpenRocket's own flight data
const EXAMPLE = resolve(__dirname, '../../examples/A simple model rocket.ork')
const HAVE_ENGINE = existsSync(resolve(__dirname, '../../engine/build/libs/oprocket-engine.jar')) && existsSync(EXAMPLE)

test.describe('against a real OpenRocket simulation', () => {
  test.skip(!HAVE_ENGINE, 'engine jar not built (scripts/build-engine)')
  let client: EngineClient
  test.beforeAll(async () => { client = new EngineClient(); await client.start() })
  test.afterAll(async () => { await client?.stop() })

  async function fly(options: Record<string, unknown>): Promise<{ flight: NonNullable<ReturnType<typeof buildFlightTracks>>; tr: BranchTrack; apogeeTime: number }> {
    const d = await client.call('doc.open', { path: EXAMPLE })
    const sim = (await client.call('sim.list', { docId: d.docId })).simulations[0]
    await client.call('sim.setOptions', { docId: d.docId, simId: sim.id, options })
    const r = await client.call('sim.run', { docId: d.docId, simId: sim.id, maxPoints: 4000 })
    await client.call('doc.close', { docId: d.docId })
    const flight = buildFlightTracks(r.branches)!
    return { flight, tr: flight.tracks[0], apogeeTime: r.summary.timeToApogee }
  }

  test('no wind, vertical rod: the rocket points straight up for the whole ascent and the path is a vertical line', async () => {
    const { flight, tr, apogeeTime } = await fly({ windSpeedAverage: 0, windTurbulenceIntensity: 0, launchRodAngle: 0, randomSeed: 1 })
    for (let t = 0; t <= apogeeTime; t += 0.05) {
      const p = poseAt(tr, t)
      expect(p.axis[1]).toBeGreaterThan(0.99999) // nose up (three.js y)
      near(quatRotate(p.quat, MESH_NOSE), p.axis, 1e-4) // slerp of the attitude vs lerp of the axis agree to the sample spacing
      expect(Math.hypot(p.pos[0], p.pos[2])).toBeLessThan(0.05) // no sideways drift
    }
    expect(seriesAt(tr, 'vertical_orientation_zenith', 0)).toBeCloseTo(Math.PI / 2, 6) // OpenRocket's "zenith" is 90° when vertical
    expect(flight.maxAltitude).toBeGreaterThan(30)
    const end = poseAt(tr, flight.duration)
    expect(end.pos[1]).toBeCloseTo(0, 6) // lands at altitude 0
    expect(flight.markers.map((m) => m.type)).toEqual(expect.arrayContaining(['LIFTOFF', 'LAUNCHROD', 'BURNOUT', 'APOGEE', 'RECOVERY_DEVICE_DEPLOYMENT', 'GROUND_HIT']))
  })

  for (const name of ['Two stage high power rocket', 'Three stage low power rocket', 'Parallel booster staging']) {
    test(`stages of "${name}": every stage is always drawn by exactly one branch, separated stages move to their own branch`, async () => {
      const d = await client.call('doc.open', { path: resolve(__dirname, '../../examples', name + '.ork') })
      const tree = (await client.call('rocket.get', { docId: d.docId })).tree as TreeNode
      const sim = (await client.call('sim.list', { docId: d.docId })).simulations[0]
      const r = await client.call('sim.run', { docId: d.docId, simId: sim.id, maxPoints: 2000 })
      await client.call('doc.close', { docId: d.docId })
      const flight = buildFlightTracks(r.branches)!
      const stages = collectStages(tree)
      const plan = planBranches(flight.tracks)
      expect(flight.tracks.length).toBeGreaterThanOrEqual(2)
      for (const tr of flight.tracks.slice(1)) expect(Number.isFinite(tr.birth)).toBe(true) // every booster branch is tied to a separation event
      const seps = flight.markers.filter((m) => m.type === 'STAGE_SEPARATION').map((m) => m.time)
      expect(seps.length).toBeGreaterThanOrEqual(1)
      const times = [0, flight.duration, ...seps.flatMap((s) => [s - 1e-3, s + 1e-3, s + 1])]
      for (const t of times) {
        const own = stageOwners(stages, plan, Math.max(0, t))
        for (const st of stages) expect(own.has(st.id), `${st.name} owned at t=${t}`).toBe(true)
      }
      expect(new Set(stageOwners(stages, plan, 0).values())).toEqual(new Set([0])) // everything on the pad belongs to the sustainer
      const after = stageOwners(stages, plan, flight.duration)
      expect(new Set(after.values()).size).toBeGreaterThanOrEqual(2) // by the end more than one branch carries a part of the rocket
      // continuity of the drawn position at a separation: the CG anchor does not jump (the raw cg_location does)
      const main = flight.tracks[0], s0 = seps[0], i = locate(main.t, s0).i
      const rawJump = Math.abs(main.series['cg_location'][i + 2] - main.series['cg_location'][i - 1])
      const anchorJump = Math.abs(main.anchor[i + 2] - main.anchor[i - 1])
      expect(anchorJump).toBeLessThan(Math.max(0.02, rawJump * 0.5))
    })
  }

  test('wind from the north: the rocket weathercocks into the wind (nose tilts towards the north) and is blown south', async () => {
    const { flight, tr } = await fly({ windSpeedAverage: 6, windTurbulenceIntensity: 0, windDirection: 0, launchRodAngle: 0, launchIntoWind: false, randomSeed: 1 })
    const p = poseAt(tr, 1.2) // under power, after leaving the rod
    expect(p.axis[1]).toBeLessThan(0.97) // clearly tilted from vertical
    expect(p.axis[2]).toBeLessThan(-0.1) // three.js -z = north: the nose leans north, into the wind
    expect(Math.abs(p.axis[0])).toBeLessThan(0.05) // and not east / west
    const end = poseAt(tr, flight.duration)
    expect(end.pos[2]).toBeGreaterThan(20) // landed well to the south (+z)
    expect(seriesAt(tr, 'wind_direction', 5)).toBeCloseTo(0, 3) // OpenRocket's bearing the wind comes FROM
    near(windBlowVector(seriesAt(tr, 'wind_direction', 5)), [0, 0, 1], 1e-6)
  })
})

// ---------------------------------------------------------------- attitude derived after recovery deployment / tumbling
const angleBetween = (a: V3, b: V3): number => Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(...a) * Math.hypot(...b)))))
const axisAt = (tr: BranchTrack, i: number): V3 => [tr.axis[3 * i], tr.axis[3 * i + 1], tr.axis[3 * i + 2]]
const relVel = (tr: BranchTrack, i: number): V3 => {
  const sw = tr.series['wind_velocity'][i], b = windBlowVector(tr.series['wind_direction'][i])
  return [tr.vel[3 * i] - b[0] * sw, tr.vel[3 * i + 1] - b[1] * sw, tr.vel[3 * i + 2] - b[2] * sw]
}

/**
 * A synthetic OpenRocket-like flight: climbs for 10 s (nose 80° above the horizon, heading east), deploys at the apogee (t = 10) where, exactly like
 * OpenRocket's landing stepper, the attitude freezes and angle of attack / roll rate become empty, then falls `fall` m/s with the given ground drift.
 */
function descent(o: { wind?: number; windFrom?: number; drift?: [number, number]; fall?: number; events?: FlightBranch['events']; ground?: boolean; dt?: number } = {}): FlightBranch {
  const wind = o.wind ?? 0, windFrom = o.windFrom ?? 0, drift = o.drift ?? [0, 0], fall = o.fall ?? 20, dt = o.dt ?? 0.5
  const times: number[] = []
  for (let t = 0; t <= 10 + 1e-9; t += dt) times.push(+t.toFixed(6))
  const tLand = 10 + 500 / fall
  for (let t = 10 + dt; t < tLand; t += dt) times.push(+t.toFixed(6))
  times.push(tLand)
  const alt = times.map((t) => (t <= 10 ? 50 * t : Math.max(0, 500 - fall * (t - 10))))
  const east = times.map((t) => (t <= 10 ? 0 : drift[0] * (t - 10))), north = times.map((t) => (t <= 10 ? 0 : drift[1] * (t - 10)))
  const th = deg(80), ph = Math.PI / 2
  return mkBranch('Sustainer', times, {
    altitude: alt, position_east_of_launch: east, position_north_of_launch: north,
    vertical_orientation_zenith: times.map(() => th), lateral_orientation_azimuth: times.map(() => ph),
    roll_rate: times.map((t) => (t < 10 ? 0.3 : null)), angle_of_attack: times.map((t) => (t < 10 ? 0.05 : null)),
    wind_velocity: times.map(() => wind), wind_direction: times.map(() => windFrom)
  }, o.events ?? [
    { type: 'LAUNCH', label: 'Launch', time: 0 }, { type: 'APOGEE', label: 'Apogee', time: 10 }, { type: 'RECOVERY_DEVICE_DEPLOYMENT', label: 'Recovery device deployment', time: 10 },
    ...(o.ground === false ? [] : [{ type: 'GROUND_HIT', label: 'Ground hit', time: tLand }]), { type: 'SIMULATION_END', label: 'Simulation end', time: tLand }
  ])
}
const firstDerived = (tr: BranchTrack): number => tr.derived.indexOf(1)
const maxStep = (tr: BranchTrack, from: number, to: number): number => { let m = 0; for (let i = from + 1; i < to; i++) m = Math.max(m, angleBetween(axisAt(tr, i - 1), axisAt(tr, i))); return m }

test.describe('derived attitude after recovery deployment (not OpenRocket data)', () => {
  test('finds the first sample OpenRocket stopped computing: at or after the first deployment / tumble, where the angle of attack is empty', () => {
    const t = [0, 1, 2, 3, 4]
    expect(derivedStart(t, [0, 0, 0, NaN, NaN], [{ type: 'RECOVERY_DEVICE_DEPLOYMENT', time: 2.5 }])).toBe(3)
    expect(derivedStart(t, [0, 0, 0, NaN, NaN], [{ type: 'TUMBLE', time: 1.2 }, { type: 'RECOVERY_DEVICE_DEPLOYMENT', time: 2.5 }])).toBe(3) // empty channel decides, not the event
    expect(derivedStart(t, [0, 0, 0, 0, 0], [{ type: 'RECOVERY_DEVICE_DEPLOYMENT', time: 2.5 }])).toBe(-1) // OpenRocket supplied everything
    expect(derivedStart(t, [0, NaN, 0, 0, 0], [{ type: 'APOGEE', time: 1 }])).toBe(-1) // a gap without a deployment / tumble is not derived
    expect(derivedStart(t, null, [{ type: 'RECOVERY_DEVICE_DEPLOYMENT', time: 2 }])).toBe(3) // no angle-of-attack channel: the sample after the event
    expect(derivedStart([], null, [])).toBe(-1)
  })

  test('a stage that never deploys or tumbles keeps exactly OpenRocket attitude: nothing derived, no flag', () => {
    const b = descent({ events: [{ type: 'LAUNCH', label: 'Launch', time: 0 }, { type: 'APOGEE', label: 'Apogee', time: 10 }, { type: 'GROUND_HIT', label: 'Ground hit', time: 35 }] })
    // its angle of attack even goes empty (landed / unknown) - still not derived without a deployment
    const tr = buildFlightTracks([b])!.tracks[0]
    expect(Number.isNaN(tr.derivedFrom)).toBe(true); expect(tr.derivedKind).toBeNull()
    expect(tr.derived.every((x) => x === 0)).toBe(true)
    for (let i = 0; i < tr.n; i++) near(axisAt(tr, i), axisFromAngles(deg(80), Math.PI / 2), 1e-9)
    expect(isDerivedAt(tr, 30)).toBe(false); expect(poseAt(tr, 30).derived).toBe(false)
    expect(tr.series['vertical_orientation_zenith'][tr.n - 1]).toBeCloseTo(deg(80), 12)
  })

  test('handoff: the first derived sample IS the last real attitude, and the response starts without a jump', () => {
    const tr = buildFlightTracks([descent({ wind: 5, windFrom: 0 })])!.tracks[0]
    const k = firstDerived(tr)
    expect(tr.t[k]).toBeGreaterThan(10 - 1e-9); expect(tr.derivedFrom).toBe(tr.t[k]); expect(tr.derivedKind).toBe('recovery')
    near(axisAt(tr, k), axisFromAngles(deg(80), Math.PI / 2), 1e-9)
    near(poseAt(tr, tr.derivedFrom - 1e-6).axis, poseAt(tr, tr.derivedFrom + 1e-6).axis, 1e-4)
    // the whole blend is smooth: no step larger than the target distance allows over a 0.5 s sample
    expect(maxStep(tr, k - 2, tr.n)).toBeLessThan(deg(45))
    expect(angleBetween(axisAt(tr, k), axisAt(tr, k + 1))).toBeLessThan(deg(20)) // first step: no snap, a response of time constant DESCENT_TAU
    // quaternion continuity as well (the drawn rocket): the nose of the pose at both sides of the handoff agree
    const a = poseAt(tr, tr.derivedFrom - 0.01), b = poseAt(tr, tr.derivedFrom + 0.01)
    expect(angleBetween(quatRotate(a.quat, MESH_NOSE), quatRotate(b.quat, MESH_NOSE))).toBeLessThan(deg(2))
  })

  test('still air, straight down: the rocket ends up hanging vertically from the canopy, nose along the relative wind (down)', () => {
    const tr = buildFlightTracks([descent({ wind: 0, fall: 5, events: undefined, ground: false })])!.tracks[0]
    const i = tr.n - 6
    expect(angleBetween(axisAt(tr, i), [0, -1, 0])).toBeLessThan(deg(2))
    near(quatRotate([tr.quat[4 * i], tr.quat[4 * i + 1], tr.quat[4 * i + 2], tr.quat[4 * i + 3]], MESH_NOSE), axisAt(tr, i), 1e-4)
    expect(tr.series['vertical_orientation_zenith'][i]).toBeLessThan(deg(-85)) // elevation: nose pointing at the ground
  })

  test('with wind the axis follows the velocity relative to the air (ground velocity minus the wind), from the same position / wind channels', () => {
    // wind from the north at 6 m/s, rocket falls 5 m/s and has drifted up to 2 m/s with the wind (blows south: -north)
    const tr = buildFlightTracks([descent({ wind: 6, windFrom: 0, fall: 5, drift: [0, -2], ground: false })])!.tracks[0]
    const errs: number[] = []
    for (let i = firstDerived(tr) + 1; i < tr.n - 6; i++) { // (not the landing, where the rocket stops)
      if (tr.t[i] < tr.derivedFrom + 12 * DESCENT_TAU) continue // settled
      const vr = relVel(tr, i)
      errs.push(angleBetween(axisAt(tr, i), [vr[0], vr[1] - RECOVERY_SAG, vr[2]]))
    }
    expect(errs.length).toBeGreaterThan(10)
    expect(Math.max(...errs)).toBeLessThan(deg(1.5))
    // v_rel = (0,-5,0) - (0,0,+6)(blows to +z) + ... = nose leans north (-z): relative wind comes FROM the north, rocket moves north relative to air
    const a = axisAt(tr, tr.n - 5)
    expect(a[2]).toBeLessThan(-0.2) // north
    expect(a[1]).toBeLessThan(-0.5) // and down
    // and zero wind with the same drift gives a different, wind-free answer (so the wind term is really used)
    const nw = buildFlightTracks([descent({ wind: 0, fall: 5, drift: [0, -2], ground: false })])!.tracks[0]
    expect(angleBetween(axisAt(nw, nw.n - 5), a)).toBeGreaterThan(deg(20))
  })

  test('relative wind at the apogee deployment (still on the pad column, wind 5 m/s from the east) turns the nose into the wind, sagging down', () => {
    const tr = buildFlightTracks([descent({ wind: 5, windFrom: Math.PI / 2, fall: 25, ground: false })])!.tracks[0]
    // late in the first seconds the relative wind is the 5 m/s wind blowing at the rocket: nose towards the east (x +) and well down
    const i = firstDerived(tr) + 6
    const a = axisAt(tr, i)
    expect(a[0]).toBeGreaterThan(0.1)
    expect(tr.series['lateral_orientation_azimuth'][i]).toBeCloseTo(Math.PI / 2, 1)
  })

  test('drogue then main: a second deployment event does not restart or snap the attitude', () => {
    const ev: FlightBranch['events'] = [
      { type: 'APOGEE', label: 'Apogee', time: 10 }, { type: 'RECOVERY_DEVICE_DEPLOYMENT', label: 'Drogue', time: 10 },
      { type: 'RECOVERY_DEVICE_DEPLOYMENT', label: 'Main', time: 20 }, { type: 'GROUND_HIT', label: 'Ground hit', time: 35 }
    ]
    const tr = buildFlightTracks([descent({ wind: 4, windFrom: 1, drift: [1, 1], events: ev })])!.tracks[0]
    expect(tr.derivedFrom).toBeLessThan(10.6)
    expect(maxStep(tr, firstDerived(tr) - 1, tr.n)).toBeLessThan(deg(45))
    const i = tr.t.findIndex((x) => x >= 20)
    expect(angleBetween(axisAt(tr, i - 1), axisAt(tr, i + 1))).toBeLessThan(deg(15))
  })

  test('tumbling stage: the body lies across the relative wind (as OpenRocket\'s tumble drag assumes), keeping its last heading, no spin', () => {
    const ev: FlightBranch['events'] = [{ type: 'APOGEE', label: 'Apogee', time: 10 }, { type: 'TUMBLE', label: 'Tumble', time: 10 }, { type: 'GROUND_HIT', label: 'Ground hit', time: 35 }]
    const tr = buildFlightTracks([descent({ wind: 0, fall: 20, events: ev })])!.tracks[0]
    expect(tr.derivedKind).toBe('tumble')
    const i = tr.n - 12, a = axisAt(tr, i)
    const vr = relVel(tr, i)
    expect(Math.abs(a[0] * vr[0] + a[1] * vr[1] + a[2] * vr[2]) / Math.hypot(...vr)).toBeLessThan(0.05) // perpendicular to the relative wind
    expect(a[0]).toBeGreaterThan(0.9) // still pointing east, its real heading
    expect(maxStep(tr, firstDerived(tr) - 1, tr.n)).toBeLessThan(deg(45))
    expect(attitudeTarget('tumble', [0, 0, 0], [1, 0, 0], [0, 1, 0])).toEqual([0, 1, 0]) // no relative wind: hold the previous target
  })

  test('tumble, then the chute opens: switches to hanging without a snap', () => {
    const ev: FlightBranch['events'] = [{ type: 'TUMBLE', label: 'Tumble', time: 10 }, { type: 'RECOVERY_DEVICE_DEPLOYMENT', label: 'Chute', time: 20 }, { type: 'GROUND_HIT', label: 'Ground hit', time: 35 }]
    const tr = buildFlightTracks([descent({ wind: 0, fall: 20, events: ev })])!.tracks[0]
    expect(maxStep(tr, firstDerived(tr) - 1, tr.n)).toBeLessThan(deg(45))
    expect(angleBetween(axisAt(tr, tr.n - 6), [0, -1, 0])).toBeLessThan(deg(3)) // hanging
  })

  test('once on the ground the attitude is held (nothing is invented after landing)', () => {
    const tr = buildFlightTracks([descent({ wind: 3, windFrom: 1, drift: [1, 0], fall: 20 })])!.tracks[0]
    const gi = tr.t.findIndex((x) => x >= 35 - 1e-6)
    const a = axisAt(tr, gi), b = axisAt(tr, tr.n - 1)
    near(a, b, 1e-9)
  })

  test('the readout channels carry the derived attitude (theta / phi consistent with the drawn axis), roll is held, nothing is NaN', () => {
    const tr = buildFlightTracks([descent({ wind: 5, windFrom: 2, drift: [1, 0.5] })])!.tracks[0]
    for (let i = 0; i < tr.n; i++) {
      for (const k of [0, 1, 2]) expect(Number.isFinite(tr.axis[3 * i + k])).toBe(true)
      for (const k of [0, 1, 2, 3]) expect(Number.isFinite(tr.quat[4 * i + k])).toBe(true)
      const g = anglesFromAxis(axisAt(tr, i))
      expect(tr.series['vertical_orientation_zenith'][i]).toBeCloseTo(g.theta, 9)
      expect(tr.series['lateral_orientation_azimuth'][i]).toBeCloseTo(g.phi, 9)
      expect(Math.hypot(...axisAt(tr, i))).toBeCloseTo(1, 9)
    }
    near(axisFromAngles(...Object.values(anglesFromAxis([0.3, 0.8, -0.5].map((x) => x / Math.hypot(0.3, 0.8, 0.5)) as V3)) as [number, number]), [0.3 / Math.hypot(0.3, 0.8, 0.5), 0.8 / Math.hypot(0.3, 0.8, 0.5), -0.5 / Math.hypot(0.3, 0.8, 0.5)], 1e-9)
    // roll: held - the rocket does not spin about its own axis; successive quaternions differ by the parallel-transport rotation only
    const k = firstDerived(tr)
    for (let i = k + 2; i < tr.n; i++) {
      const q0: Quat4 = [tr.quat[4 * (i - 1)], tr.quat[4 * (i - 1) + 1], tr.quat[4 * (i - 1) + 2], tr.quat[4 * (i - 1) + 3]]
      const q1: Quat4 = [tr.quat[4 * i], tr.quat[4 * i + 1], tr.quat[4 * i + 2], tr.quat[4 * i + 3]]
      const expected = quatMulT(quatFromUnitVectors(axisAt(tr, i - 1), axisAt(tr, i)), q0)
      expect(Math.abs(q1[0] * expected[0] + q1[1] * expected[1] + q1[2] * expected[2] + q1[3] * expected[3])).toBeGreaterThan(1 - 1e-9)
    }
  })

  test('robust: empty wind channels, zero speeds, duplicate times, a single sample, and a deployment on the very last sample never give NaN', () => {
    const base = descent({ wind: 5, windFrom: 1, drift: [2, 1] })
    const noWind = { ...base, data: { ...base.data, wind_velocity: base.data.wind_velocity.map(() => null), wind_direction: base.data.wind_direction.map(() => null) } as FlightBranch['data'] }
    const dup = { ...base, data: Object.fromEntries(Object.entries(base.data).map(([k, v]) => [k, [...v.slice(0, 25), v[24], ...v.slice(25)]])) as FlightBranch['data'] }
    const hover = descent({ wind: 5, windFrom: 0, drift: [0, -5], fall: 0.4, ground: false }) // drifts with the wind: relative speed ~0.4 m/s
    for (const b of [noWind, dup, hover]) {
      const tr = buildFlightTracks([b])!.tracks[0]
      expect(Number.isNaN(tr.derivedFrom)).toBe(false)
      for (let i = 0; i < tr.n; i++) { expect(Number.isFinite(tr.axis[3 * i] + tr.axis[3 * i + 1] + tr.axis[3 * i + 2])).toBe(true); expect(Math.hypot(...axisAt(tr, i))).toBeCloseTo(1, 9) }
      for (const x of [0, 9.99, 10, 10.2, 30, 1e9]) { const p = poseAt(tr, x); expect(p.axis.every(Number.isFinite) && p.quat.every(Number.isFinite)).toBe(true) }
    }
    const one = mkBranch('S', [0], { altitude: [0], vertical_orientation_zenith: [Math.PI / 2], lateral_orientation_azimuth: [0], angle_of_attack: [null] }, [{ type: 'RECOVERY_DEVICE_DEPLOYMENT', label: 'x', time: 0 }])
    expect(buildFlightTracks([one])).not.toBeNull()
    expect(attitudeTarget('recovery', [0, 0.5, 0], [1, 0, 0], [0, 0, 1])).toEqual([0, 0, 1]) // sag cancels the relative wind exactly: hold the previous target
    expect(attitudeTarget('recovery', [0, 0, 0], [1, 0, 0], [0, 0, 1])).toEqual([0, -1, 0]) // dead calm: hangs straight down
    const axis = new Float64Array([0, 1, 0, 0, 1, 0])
    deriveAttitude({ t: [0, 1], vel: [0, 0, 0, 0, 0, 0], wind: [0, 0, 0, 0, 0, 0], axis, start: 1 }) // start on the last sample: nothing to fill
    deriveAttitude({ t: [0, 1], vel: [0, 0, 0, 0, 0, 0], wind: [0, 0, 0, 0, 0, 0], axis, start: 7 }) // out of range: untouched
    expect(Array.from(axis)).toEqual([0, 1, 0, 0, 1, 0])
  })
})

type Quat4 = [number, number, number, number]
const quatMulT = (a: Quat4, b: Quat4): Quat4 => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
]

// ---------------------------------------------------------------- the derived attitude against real OpenRocket flights
const EX_DIR = resolve(__dirname, '../../examples')
test.describe('derived attitude on real OpenRocket flights', () => {
  test.skip(!HAVE_ENGINE, 'engine jar not built (scripts/build-engine)')
  let client: EngineClient
  test.beforeAll(async () => { client = new EngineClient(); await client.start() })
  test.afterAll(async () => { await client?.stop() })
  const WIND = { windSpeedAverage: 5, windTurbulenceIntensity: 0.1, windDirection: 1.0, randomSeed: 1, launchIntoWind: false }

  async function fly(file: string, options: Record<string, unknown> = WIND): Promise<{ flight: NonNullable<ReturnType<typeof buildFlightTracks>>; branches: FlightBranch[] }> {
    const d = await client.call('doc.open', { path: resolve(EX_DIR, file) })
    const sim = (await client.call('sim.list', { docId: d.docId })).simulations[0]
    await client.call('sim.setOptions', { docId: d.docId, simId: sim.id, options })
    const r = await client.call('sim.run', { docId: d.docId, simId: sim.id, maxPoints: 20000 })
    await client.call('doc.close', { docId: d.docId })
    return { flight: buildFlightTracks(r.branches)!, branches: r.branches }
  }

  const cases = ['Dual parachute deployment.ork', 'Two stage high power rocket.ork', 'Parallel booster staging.ork', 'A simple model rocket.ork']

  for (const file of cases) {
    test(`${file}: every deploying / tumbling branch is derived from the engine's gap on, continuous, finite, and follows the relative wind`, async () => {
      const { flight, branches } = await fly(file)
      let derivedBranches = 0
      flight.tracks.forEach((tr, bi) => {
        const b = branches[bi]
        const k = firstDerived(tr)
        if (k < 0) return
        derivedBranches++
        // OpenRocket really did leave the gap there: angle of attack and roll rate empty from k on, none before (after the first finite sample)
        expect(b.data.angle_of_attack[k]).toBeNull(); expect(b.data.angle_of_attack[k - 1]).not.toBeNull()
        // handoff: the first derived sample is OpenRocket's own last attitude
        const th = b.data.vertical_orientation_zenith[k] as number, ph = b.data.lateral_orientation_azimuth[k] as number
        near(axisAt(tr, k), axisFromAngles(th, ph), 1e-9)
        for (let i = 0; i < tr.n; i++) expect(Number.isFinite(tr.axis[3 * i] + tr.axis[3 * i + 1] + tr.axis[3 * i + 2])).toBe(true)
        expect(maxStep(tr, k, tr.n)).toBeLessThan(deg(25)) // (OpenRocket's own data may jump before k, e.g. when a booster starts tumbling; the derived part never does)
        // under a canopy (not tumbling) the nose stays within a few degrees of the relative wind once settled, until the landing
        if (tr.derivedKind === 'recovery') {
          const groundHit = tr.events.find((e) => e.type === 'GROUND_HIT')?.time ?? Infinity
          let worst = 0, n = 0, sum = 0
          for (let i = k + 1; i < tr.n; i++) {
            if (tr.t[i] < tr.derivedFrom + 8 || tr.t[i] > groundHit - 3) continue
            const vr = relVel(tr, i)
            if (Math.hypot(...vr) < 1) continue
            const e = angleBetween(axisAt(tr, i), [vr[0], vr[1] - RECOVERY_SAG, vr[2]])
            worst = Math.max(worst, e); sum += e; n++
          }
          if (n) { console.log(`  [${file} / ${tr.name}] settled descent: mean ${(sum / n / deg(1)).toFixed(2)} deg, max ${(worst / deg(1)).toFixed(2)} deg from the relative wind (${n} samples)`); expect(worst).toBeLessThan(deg(20)) }
        }
        // the readout channels carry the same attitude
        const gi = Math.min(tr.n - 1, k + 20), g = anglesFromAxis(axisAt(tr, gi))
        expect(tr.series['vertical_orientation_zenith'][gi]).toBeCloseTo(g.theta, 9)
      })
      expect(derivedBranches).toBeGreaterThan(0)
    })
  }

  test('predictor check: the same model applied to the coast right before deployment, where OpenRocket DOES supply the attitude, tracks it', async () => {
    const rows: string[] = []
    let all = 0
    for (const file of cases) {
      const { flight } = await fly(file)
      flight.tracks.forEach((tr) => {
        const k = firstDerived(tr)
        if (k < 0 || tr.derivedKind !== 'recovery') return
        // the coast: from 1 s after the last motor burnout (or the branch's start) until the deployment
        const burn = [...tr.events].filter((e) => e.type === 'BURNOUT' && e.time < tr.derivedFrom).sort((a, b) => b.time - a.time)[0]
        const t0 = Math.max(burn ? burn.time + 1 : 0, tr.birth + 0.5)
        const i0 = tr.t.findIndex((x) => x >= t0)
        if (i0 < 2 || i0 >= k - 6) return
        // the model needs the real wind and ground velocity of the coast: exactly the channels the derived part uses
        const wind = new Float64Array(tr.n * 3)
        for (let i = 0; i < tr.n; i++) { const b = windBlowVector(tr.series['wind_direction'][i]), s = tr.series['wind_velocity'][i]; for (let c = 0; c < 3; c++) wind[3 * i + c] = b[c] * s }
        const real = tr.axis.slice()
        const pred = real.slice()
        deriveAttitude({ t: tr.t, vel: tr.vel, wind, axis: pred, start: i0, end: k })
        const errs: number[] = [], raw: number[] = []
        for (let i = i0 + 1; i < k; i++) {
          errs.push(angleBetween([pred[3 * i], pred[3 * i + 1], pred[3 * i + 2]], axisAt(tr, i)) / deg(1))
          const vr = relVel(tr, i); raw.push(angleBetween(axisAt(tr, i), [vr[0], vr[1], vr[2]]) / deg(1))
        }
        const late = errs.slice(0, Math.max(1, errs.length - 12)) // leave out the last ~1.5 s, where the speed through the air is ~0 and the real nose is mid-flip
        const mean = (a: number[]): number => a.reduce((x, y) => x + y, 0) / a.length
        rows.push(`  [${file} / ${tr.name}] coast ${tr.t[i0].toFixed(1)}-${tr.t[k - 1].toFixed(1)} s (${errs.length} samples): model vs OpenRocket attitude mean ${mean(errs).toFixed(2)} deg, max ${Math.max(...errs).toFixed(2)} deg; excluding the last 1.5 s: mean ${mean(late).toFixed(2)}, max ${Math.max(...late).toFixed(2)}; (frozen-attitude baseline would be ${mean(errs.map((_, j) => angleBetween(axisAt(tr, i0), axisAt(tr, i0 + 1 + j)) / deg(1))).toFixed(2)} mean); real nose vs relative wind mean ${mean(raw).toFixed(2)}`)
        all++
        expect(mean(late)).toBeLessThan(15)
        for (const e of errs) expect(Number.isFinite(e)).toBe(true)
      })
    }
    console.log(rows.join('\n'))
    expect(all).toBeGreaterThan(0)
  })
})
