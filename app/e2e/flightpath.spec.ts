import { test, expect } from '@playwright/test'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { EngineClient } from '@oprocket/engine-client'
import {
  anglesFromAxis, derivedStart, isDerivedAt, predictCoast,
  MESH_NOSE, advance, axisFromAngles, buildFlightTracks, buildMarkers, buildQuaternions, collectStages, continuousAnchor, enuToThree, findMarker, gridPlan, groupMarkers,
  lerpSeries, locate, markerAtOrBefore, neighbourMarker, niceCeil, niceStep, planBranches, plumeLevel, poseAt, quatFromUnitVectors, quatRotate, quatSlerp, seriesAt,
  stageOwners, windBlowVector, type BranchTrack, type V3
} from '../src/renderer/src/lib/flightPath'
import { analyseDesign } from '../src/renderer/src/lib/recoveryDesign'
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

// ---------------------------------------------------------------- attitude after recovery deployment / tumbling (derived by descentPhysics.ts, not OpenRocket data)
const angleBetween = (a: V3, b: V3): number => Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(...a) * Math.hypot(...b)))))
const axisAt = (tr: BranchTrack, i: number): V3 => [tr.axis[3 * i], tr.axis[3 * i + 1], tr.axis[3 * i + 2]]
const relVel = (tr: BranchTrack, i: number): V3 => {
  const sw = tr.series['wind_velocity'][i], b = windBlowVector(tr.series['wind_direction'][i])
  return [tr.vel[3 * i] - b[0] * sw, tr.vel[3 * i + 1] - b[1] * sw, tr.vel[3 * i + 2] - b[2] * sw]
}
const neg = (v: V3): V3 => [-v[0], -v[1], -v[2]]

/** Tree node with geometry and properties (the design knowledge the attitude physics reads). */
const part = (id: string, type: string, name: string, absX: number, length: number, props: Record<string, number | string> = {}, children: TreeNode[] = []): TreeNode =>
  ({ id, type, typeLabel: type, name, absX, length, mass: 0, totalMass: 0, massOverridden: false, geometry: { kind: 'none' }, properties: Object.entries(props).map(([name, value]) => ({ name, value })), children }) as unknown as TreeNode

/** A one-stage rocket 1 m long: nose cone 0..0.3, body tube 0.3..1.0. The recovery device sits where the caller says; its shock cord too. */
function designOf(o: { chute?: 'body' | 'nose'; cordAt?: number | null; cordLength?: number; material?: string; chuteName?: string; kind?: 'Parachute' | 'Streamer'; extra?: TreeNode[] } = {}): ReturnType<typeof analyseDesign> {
  const kind = o.kind ?? 'Parachute', name = o.chuteName ?? 'Chute'
  const props = kind === 'Parachute' ? { cD: 0.8, area: 0.5, lineLength: 0.6 } : { cD: 0.1, area: 0.02 }
  const cord = o.cordAt === null ? [] : [part('cord', 'ShockCord', 'Shock cord', o.cordAt ?? 0.5, 0.05, { cordLength: o.cordLength ?? 0.6, material: o.material ?? 'Tubular nylon, 11 mm, 1/2 in (18 kN)' })]
  const nose = part('nose', 'NoseCone', 'Nose cone', 0, 0.3, {}, o.chute === 'nose' ? [part('dev', kind, name, 0.1, 0.1, props), ...cord] : [])
  const tube = part('tube', 'BodyTube', 'Body tube', 0.3, 0.7, {}, o.chute === 'nose' ? [] : [part('dev', kind, name, 0.35, 0.1, props), ...cord, ...(o.extra ?? [])])
  const tree = part('r', 'Rocket', 'Rocket', 0, 1, {}, [part('s0', 'AxialStage', 'Sustainer', 0, 1, {}, [nose, tube])])
  return analyseDesign(tree, collectStages(tree))
}

/**
 * A synthetic OpenRocket-like flight of a 1 m, 0.5 kg rocket (CG 0.5 m from the nose, CP 0.7 m): it climbs for 10 s with the nose turning over at
 * `turn` rad/s from 80 deg above the horizon (heading east), then, exactly like OpenRocket's landing stepper, its attitude freezes and angle of attack /
 * rates become empty, the centre of pressure becomes 0 and it falls at `fall` m/s with the canopy drag equal to the weight.
 */
function descent(o: { wind?: number; windFrom?: number; drift?: [number, number]; fall?: number; events?: FlightBranch['events']; ground?: boolean; dt?: number; turn?: number; after?: number; tEvent?: number } = {}): FlightBranch {
  const wind = o.wind ?? 0, windFrom = o.windFrom ?? 0, drift = o.drift ?? [0, 0], fall = o.fall ?? 20, dt = o.dt ?? 0.5, turn = o.turn ?? 0, tE = o.tEvent ?? 10
  const times: number[] = []
  for (let t = 0; t <= tE + 1e-9; t += dt) times.push(+t.toFixed(6))
  const tLand = tE + 500 / fall
  for (let t = tE + dt; t < tLand; t += dt) times.push(+t.toFixed(6))
  times.push(tLand)
  for (let a = dt; a <= (o.after ?? 0) + 1e-9; a += dt) times.push(+(tLand + a).toFixed(6))
  const falling = (t: number): boolean => t > tE
  const alt = times.map((t) => (t <= tE ? 50 * t : Math.max(0, 500 - fall * (t - tE))))
  const east = times.map((t) => (t <= tE ? 0 : drift[0] * Math.min(t - tE, tLand - tE))), north = times.map((t) => (t <= tE ? 0 : drift[1] * Math.min(t - tE, tLand - tE)))
  const th = (t: number): number => deg(80) - turn * Math.min(t, tE), ph = Math.PI / 2
  const real = (t: number): boolean => t < tE - 1e-9
  return mkBranch('Sustainer', times, {
    altitude: alt, position_east_of_launch: east, position_north_of_launch: north,
    vertical_orientation_zenith: times.map(th), lateral_orientation_azimuth: times.map(() => ph),
    roll_rate: times.map((t) => (real(t) ? 0.3 : null)), angle_of_attack: times.map((t) => (real(t) ? 0.05 : null)),
    wind_velocity: times.map(() => wind), wind_direction: times.map(() => windFrom),
    mass: times.map(() => 0.5), longitudinal_moment_of_inertia: times.map(() => 0.04), rotational_moment_of_inertia: times.map(() => 0.0005),
    cg_location: times.map(() => 0.5), cp_location: times.map((t) => (real(t) ? 0.7 : 0)), air_density: times.map(() => 1.2), reference_length: times.map(() => 0.05),
    drag_force: times.map((t) => (falling(t) && t <= tLand ? 0.5 * 9.81 : 0))
  }, o.events ?? [
    { type: 'LAUNCH', label: 'Launch', time: 0 }, { type: 'APOGEE', label: 'Apogee', time: tE },
    { type: 'RECOVERY_DEVICE_DEPLOYMENT', label: 'Recovery device deployment', time: tE, source: 'Chute' },
    ...(o.ground === false ? [] : [{ type: 'GROUND_HIT', label: 'Ground hit', time: tLand }]), { type: 'SIMULATION_END', label: 'Simulation end', time: tLand + (o.after ?? 0) }
  ])
}
/** Records of a derived attitude that are not finite, whose quaternion is not unit length, or whose angle of attack is out of [0, pi]. */
const badRecords = (att: NonNullable<BranchTrack['att']>): number => {
  let bad = 0
  for (let i = 0; i < att.n; i++) {
    let ok = Math.abs(Math.hypot(att.quat[4 * i], att.quat[4 * i + 1], att.quat[4 * i + 2], att.quat[4 * i + 3]) - 1) < 1e-9
    for (const key of Object.keys(att.series)) if (!Number.isFinite(att.series[key][i])) ok = false
    const a = att.series['angle_of_attack'][i]
    if (a < 0 || a > Math.PI + 1e-9) ok = false
    if (!ok) bad++
  }
  return bad
}
const firstDerived = (tr: BranchTrack): number => tr.derived.indexOf(1)
const mean = (a: number[]): number => a.reduce((x, y) => x + y, 0) / a.length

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

  test('a stage that never deploys or tumbles keeps exactly OpenRocket attitude: nothing derived, no flag, no attitude record', () => {
    const b = descent({ events: [{ type: 'LAUNCH', label: 'Launch', time: 0 }, { type: 'APOGEE', label: 'Apogee', time: 10 }, { type: 'GROUND_HIT', label: 'Ground hit', time: 35 }] })
    const tr = buildFlightTracks([b], designOf())!.tracks[0] // its angle of attack even goes empty (landed / unknown) - still not derived without a deployment
    expect(Number.isNaN(tr.derivedFrom)).toBe(true); expect(tr.derivedKind).toBeNull(); expect(tr.att).toBeNull(); expect(tr.derivedInfo).toBeNull()
    expect(tr.derived.every((x) => x === 0)).toBe(true)
    for (let i = 0; i < tr.n; i++) near(axisAt(tr, i), axisFromAngles(deg(80), Math.PI / 2), 1e-9)
    expect(isDerivedAt(tr, 30)).toBe(false); expect(poseAt(tr, 30).derived).toBe(false)
    expect(tr.series['vertical_orientation_zenith'][tr.n - 1]).toBeCloseTo(deg(80), 12)
    expect(tr.series['angle_of_attack'][0]).toBeCloseTo(0.05, 12) // OpenRocket's own value stays
  })

  test('OpenRocket values before the handoff are untouched, sample for sample', () => {
    const b = descent({ turn: 0.02, wind: 3, windFrom: 1 })
    const tr = buildFlightTracks([b], designOf())!.tracks[0]
    const k = firstDerived(tr)
    for (let i = 0; i < k; i++) {
      for (const key of ['vertical_orientation_zenith', 'lateral_orientation_azimuth', 'angle_of_attack', 'roll_rate']) expect(tr.series[key][i]).toBe(b.data[key][i])
      near(axisAt(tr, i), axisFromAngles(b.data.vertical_orientation_zenith[i] as number, b.data.lateral_orientation_azimuth[i] as number), 1e-12)
    }
    expect(tr.derived.slice(0, k).every((x) => x === 0)).toBe(true)
  })

  test('handoff: the first derived record IS the last real attitude, and the angular rate carries on (no jump in attitude or rate)', () => {
    const turn = 0.05 // rad/s the nose was turning over when OpenRocket stopped computing
    const tr = buildFlightTracks([descent({ turn, wind: 2, windFrom: 0 })], designOf({ cordAt: 0.5 }))!.tracks[0]
    const k = firstDerived(tr), att = tr.att!
    expect(tr.t[k]).toBeCloseTo(10, 9); expect(tr.derivedFrom).toBe(tr.t[k]); expect(tr.derivedKind).toBe('recovery')
    const last = axisFromAngles(deg(80) - turn * 10, Math.PI / 2)
    near(axisAt(tr, k), last, 1e-9)
    near([att.axis[0], att.axis[1], att.axis[2]], last, 1e-9)
    near(poseAt(tr, tr.derivedFrom - 1e-6).axis, poseAt(tr, tr.derivedFrom + 1e-6).axis, 1e-4)
    // the transverse angular rate at the start is the one the attitude had just before (0.05 rad/s), the roll rate is OpenRocket's last (0.3 rad/s)
    const p0 = att.series['pitch_rate'][0], y0 = att.series['yaw_rate'][0]
    console.log(`  handoff rates: OpenRocket turn rate ${turn} rad/s, derived transverse rate ${Math.hypot(p0, y0).toFixed(4)} rad/s, roll ${att.series['roll_rate'][0].toFixed(4)} rad/s (OpenRocket 0.3)`)
    expect(Math.hypot(p0, y0)).toBeGreaterThan(0.9 * turn); expect(Math.hypot(p0, y0)).toBeLessThan(1.1 * turn)
    expect(att.series['roll_rate'][0]).toBeCloseTo(0.3, 9)
    // the rate is a starting condition only: the canopy's pull (it decelerates the rocket at once in OpenRocket) then turns the body, so the first dense step is small but not zero
    const step = angleBetween([att.axis[0], att.axis[1], att.axis[2]], [att.axis[3], att.axis[4], att.axis[5]]) / deg(1)
    console.log(`  turn of the nose in the first 0.02 s after the handoff: ${step.toFixed(3)} deg`)
    expect(step).toBeLessThan(2)
    // no step in the drawn pose across the handoff
    const a = poseAt(tr, tr.derivedFrom - 0.01), b = poseAt(tr, tr.derivedFrom + 0.01)
    expect(angleBetween(quatRotate(a.quat, MESH_NOSE), quatRotate(b.quat, MESH_NOSE))).toBeLessThan(deg(2))
    // the readout channels continue: angle of attack and the rates are there after the handoff, flagged as derived
    for (const key of ['angle_of_attack', 'roll_rate', 'pitch_rate', 'yaw_rate']) expect(Number.isFinite(seriesAt(tr, key, tr.derivedFrom + 3))).toBe(true)
    for (const key of ['angle_of_attack', 'roll_rate']) expect(Number.isFinite(seriesAt(tr, key, tr.derivedFrom - 1))).toBe(true) // OpenRocket's own, before
  })

  test('deterministic, finite, unit quaternions, evenly spaced dense record, series agree with the attitude', () => {
    const run = (): BranchTrack => buildFlightTracks([descent({ turn: 0.03, wind: 4, windFrom: 0.5, drift: [1, 2] })], designOf())!.tracks[0]
    const a = run(), b = run()
    expect(Array.from(a.att!.quat)).toEqual(Array.from(b.att!.quat))
    const att = a.att!
    expect(badRecords(att)).toBe(0)
    expect(att.t[2] - att.t[1]).toBeCloseTo(0.02, 9)
    for (let i = firstDerived(a), bad = 0; i < a.n; i++) { if (!Number.isFinite(a.axis[3 * i] + a.axis[3 * i + 1] + a.axis[3 * i + 2])) bad++; if (i === a.n - 1) expect(bad).toBe(0) }
    const g = anglesFromAxis(axisAt(a, a.n - 1)) // readout channel == the attitude
    expect(a.series['vertical_orientation_zenith'][a.n - 1]).toBeCloseTo(g.theta, 6)
  })

  test('what the design says decides the attachment: nose cone / forward tube = forward (nose up), aft section = aft (nose down), at the CG = mid', () => {
    const cases: { name: string; d: ReturnType<typeof designOf>; side: string; anchor: string; zSign: number }[] = [
      { name: 'parachute mounted in the nose cone', d: designOf({ chute: 'nose' }), side: 'forward', anchor: 'nose cone', zSign: 1 },
      { name: 'parachute and cord in the forward body tube', d: designOf({ cordAt: 0.35 }), side: 'forward', anchor: 'shock cord', zSign: 1 },
      { name: 'cord in the aft end of the tube', d: designOf({ cordAt: 0.92 }), side: 'aft', anchor: 'shock cord', zSign: -1 },
      { name: 'cord at the CG', d: designOf({ cordAt: 0.475 }), side: 'mid', anchor: 'shock cord', zSign: 0 }
    ]
    for (const c of cases) {
      const tr = buildFlightTracks([descent({ fall: 10 })], c.d)!.tracks[0]
      const dv = tr.derivedInfo!.devices[0]
      console.log(`  ${c.name}: ${dv.side}, ${dv.anchor}, ${dv.z.toFixed(3)} m from the CG, cord ${dv.cord?.length} m`)
      expect(dv.known).toBe(true); expect(dv.side).toBe(c.side); expect(dv.anchor).toBe(c.anchor); expect(Math.sign(Math.round(dv.z * 100) / 100)).toBe(c.zSign)
      expect(dv.cord?.length).toBeCloseTo(0.6, 9); expect(dv.tether).toBeCloseTo(1.2, 9) // cord + shroud lines
    }
    // the design does not mention the device: the documented default (forward, 0.5 m cord), flagged as not known
    const tr = buildFlightTracks([descent({ fall: 10 })], null)!.tracks[0]
    const dv = tr.derivedInfo!.devices[0]
    expect(dv.known).toBe(false); expect(dv.side).toBe('forward'); expect(dv.anchor).toBe('default'); expect(dv.tether).toBeCloseTo(0.5, 9)
  })

  test('still air, attached forward: the rocket hangs nose up from the canopy (angle of attack ~180 deg), the tail below', () => {
    const tr = buildFlightTracks([descent({ wind: 0, fall: 5, events: undefined })], designOf({ chute: 'nose' }))!.tracks[0]
    const up = poseAt(tr, tr.t[tr.n - 1]).axis
    console.log(`  still air, nose cone attachment: nose ${(angleBetween(up, [0, 1, 0]) / deg(1)).toFixed(2)} deg from vertical up, AoA ${(seriesAt(tr, 'angle_of_attack', tr.t[tr.n - 1]) / deg(1)).toFixed(1)} deg`)
    expect(angleBetween(up, [0, 1, 0])).toBeLessThan(deg(3))
    expect(seriesAt(tr, 'angle_of_attack', tr.t[tr.n - 1])).toBeGreaterThan(deg(170))
  })

  test('still air, attached aft: nose down along the motion (angle of attack ~0); attached at the CG: weathercocks nose-first along the motion', () => {
    for (const [label, d] of [['aft', designOf({ cordAt: 0.92 })], ['at the CG', designOf({ cordAt: 0.475 })]] as const) {
      const tr = buildFlightTracks([descent({ wind: 0, fall: 5, events: undefined })], d)!.tracks[0]
      const n = poseAt(tr, tr.t[tr.n - 1]).axis
      const e = angleBetween(n, [0, -1, 0]) / deg(1), aoa = seriesAt(tr, 'angle_of_attack', tr.t[tr.n - 1]) / deg(1)
      console.log(`  still air, attached ${label}: nose ${e.toFixed(2)} deg from straight down, AoA ${aoa.toFixed(2)} deg`)
      expect(e).toBeLessThan(5); expect(aoa).toBeLessThan(5)
    }
  })

  test('relative wind (drifting slower than the air): a forward-attached rocket hangs along the line to the canopy, the opposite of the relative wind', () => {
    const tr = buildFlightTracks([descent({ wind: 5, windFrom: 0, fall: 6, events: undefined })], designOf({ chute: 'nose' }))!.tracks[0] // wind from the north blows south; the rocket stays put horizontally
    const i = tr.n - 1, vr = relVel(tr, i)
    const e = angleBetween(axisAt(tr, i), neg(vr)) / deg(1)
    console.log(`  crosswind 5 m/s, forward: relative wind (${vr.map((x) => x.toFixed(1)).join(', ')}) m/s, nose ${e.toFixed(2)} deg from against it`)
    expect(e).toBeLessThan(6)
    // aft: along it
    const tr2 = buildFlightTracks([descent({ wind: 5, windFrom: 0, fall: 6, events: undefined })], designOf({ cordAt: 0.92 }))!.tracks[0]
    const e2 = angleBetween(axisAt(tr2, i), vr) / deg(1)
    console.log(`  crosswind 5 m/s, aft: nose ${e2.toFixed(2)} deg from along the relative wind`)
    expect(e2).toBeLessThan(6)
  })

  test('drogue then main with different attachments: the hang follows the tethers that are out, weighted by their drag', () => {
    const drogue = part('dev', 'Parachute', 'Drogue', 0.35, 0.1, { cD: 0.8, area: 0.05, lineLength: 0.3 })
    const main = part('dev2', 'Parachute', 'Main', 0.75, 0.1, { cD: 0.8, area: 1.0, lineLength: 0.8 })
    const nose = part('nose', 'NoseCone', 'Nose cone', 0, 0.3, {}, [])
    const tube = part('tube', 'BodyTube', 'Body tube', 0.3, 0.7, {}, [drogue, part('cordA', 'ShockCord', 'Forward cord', 0.33, 0.05, { cordLength: 0.5 }), main, part('cordB', 'ShockCord', 'Aft cord', 0.93, 0.05, { cordLength: 0.5 })])
    const tree = part('r', 'Rocket', 'Rocket', 0, 1, {}, [part('s0', 'AxialStage', 'Sustainer', 0, 1, {}, [nose, tube])])
    const ev = [
      { type: 'LAUNCH', label: 'Launch', time: 0 }, { type: 'APOGEE', label: 'Apogee', time: 10 },
      { type: 'RECOVERY_DEVICE_DEPLOYMENT', label: 'Recovery device deployment', time: 10, source: 'Drogue' },
      { type: 'RECOVERY_DEVICE_DEPLOYMENT', label: 'Recovery device deployment', time: 40, source: 'Main' },
      { type: 'GROUND_HIT', label: 'Ground hit', time: 60 }, { type: 'SIMULATION_END', label: 'Simulation end', time: 60 }
    ]
    const tr = buildFlightTracks([descent({ fall: 10, events: ev })], analyseDesign(tree, collectStages(tree)))!.tracks[0]
    const devs = tr.derivedInfo!.devices
    expect(devs.map((d) => `${d.name}:${d.side}`)).toEqual(['Drogue:forward', 'Main:aft'])
    const early = seriesAt(tr, 'angle_of_attack', 38) / deg(1), late = seriesAt(tr, 'angle_of_attack', 59) / deg(1)
    console.log(`  drogue (forward) then main (aft): AoA ${early.toFixed(1)} deg just before the main, ${late.toFixed(1)} deg by the end`)
    expect(early).toBeGreaterThan(165); expect(late).toBeLessThan(30) // the big aft-attached canopy decides once it is out
  })

  test('tumble without a chute is a free body (no tether), stable rocket weathercocks along the motion; tumble then chute switches to the hang', () => {
    const tumble = [{ type: 'LAUNCH', label: 'Launch', time: 0 }, { type: 'TUMBLE', label: 'Tumble', time: 10 }, { type: 'GROUND_HIT', label: 'Ground hit', time: 60 }, { type: 'SIMULATION_END', label: 'Simulation end', time: 60 }]
    const b = descent({ fall: 10, events: tumble })
    const tr = buildFlightTracks([b], designOf())!.tracks[0]
    expect(tr.derivedKind).toBe('tumble'); expect(tr.derivedInfo!.devices.length).toBe(0); expect(tr.derivedInfo!.tumbleFrom).toBe(10)
    const e = angleBetween(poseAt(tr, 59).axis, [0, -1, 0]) / deg(1)
    console.log(`  tumble, CP 0.2 m behind the CG: nose ${e.toFixed(2)} deg from the direction of motion at the end`)
    expect(badRecords(tr.att!)).toBe(0)
    // then a chute comes out at 40 s
    // (5 m/s: the body's own cross-flow drag stays small against the canopy force, so the hang decides; at 10 m/s this synthetic 1 m body is half-way to sailing)
    const land = 10 + 500 / 5
    const ev2 = [tumble[0], tumble[1], { type: 'RECOVERY_DEVICE_DEPLOYMENT', label: 'Recovery device deployment', time: 40, source: 'Chute' }, { type: 'GROUND_HIT', label: 'Ground hit', time: land }, { type: 'SIMULATION_END', label: 'Simulation end', time: land }]
    const tr2 = buildFlightTracks([descent({ fall: 5, events: ev2 })], designOf({ chute: 'nose' }))!.tracks[0]
    expect(tr2.derivedKind).toBe('tumble'); expect(tr2.derivedInfo!.devices.length).toBe(1)
    const end = seriesAt(tr2, 'angle_of_attack', land - 1) / deg(1)
    console.log(`  tumble then chute (nose cone): AoA ${end.toFixed(1)} deg at the end`)
    expect(end).toBeGreaterThan(165)
  })

  test('a streamer is a recovery device too (attached like a parachute, little drag)', () => {
    const tr = buildFlightTracks([descent({ fall: 10 })], designOf({ kind: 'Streamer', chuteName: 'Chute' }))!.tracks[0]
    expect(tr.derivedInfo!.devices[0].kind).toBe('streamer')
    expect(badRecords(tr.att!)).toBe(0)
  })

  test('after the ground contact the attitude is held (no more integration, no drift)', () => {
    const b = descent({ fall: 10, after: 5 })
    const tr = buildFlightTracks([b], designOf({ chute: 'nose' }))!.tracks[0]
    const hit = tr.events.find((e) => e.type === 'GROUND_HIT')!.time
    expect(tr.att!.t[tr.att!.n - 1]).toBeLessThanOrEqual(hit + 1e-6)
    const iHit = tr.t.findIndex((x) => x >= hit - 1e-9)
    for (let i = iHit + 1; i < tr.n; i++) { near(axisAt(tr, i), axisAt(tr, iHit), 1e-9); expect(tr.quat[4 * i]).toBeCloseTo(tr.quat[4 * iHit], 9) }
    expect(tr.t[tr.n - 1]).toBeGreaterThan(hit + 4)
  })

  test('degenerate input never throws: one sample, no mass data, no design', () => {
    const one = mkBranch('S', [0], { altitude: [0], vertical_orientation_zenith: [Math.PI / 2], lateral_orientation_azimuth: [0], angle_of_attack: [null] }, [{ type: 'RECOVERY_DEVICE_DEPLOYMENT', label: 'x', time: 0 }])
    expect(buildFlightTracks([one])).not.toBeNull()
    const bare = descent({ fall: 10 })
    for (const k of ['mass', 'longitudinal_moment_of_inertia', 'rotational_moment_of_inertia', 'cg_location', 'cp_location', 'air_density', 'drag_force', 'reference_length']) delete (bare.data as Record<string, unknown>)[k]
    bare.variables = bare.variables.filter((v) => bare.data[v.key] !== undefined)
    const tr = buildFlightTracks([bare])!.tracks[0]
    expect(badRecords(tr.att!)).toBe(0)
  })
})

// ---------------------------------------------------------------- the derived attitude against real OpenRocket flights
const EX_DIR = resolve(__dirname, '../../examples')
const WIND = { windSpeedAverage: 5, windTurbulenceIntensity: 0.1, windDirection: 1.0, randomSeed: 1, launchIntoWind: false }
const CALM = { windSpeedAverage: 0, windTurbulenceIntensity: 0, randomSeed: 1, launchRodAngle: 0.1 }
type Flight = NonNullable<ReturnType<typeof buildFlightTracks>>
const findNode = (n: TreeNode, type: string): TreeNode | undefined => (n.type === type ? n : n.children.map((c) => findNode(c, type)).find(Boolean))

test.describe('derived attitude on real OpenRocket flights', () => {
  test.skip(!HAVE_ENGINE, 'engine jar not built (scripts/build-engine)')
  let client: EngineClient
  test.beforeAll(async () => { client = new EngineClient(); await client.start() })
  test.afterAll(async () => { await client?.stop() })

  /** Opens an example, applies `edit` to the design (through the engine), flies it and builds the tracks with the design. */
  async function fly(file: string, options: Record<string, unknown> | 'default' = WIND, edit?: (docId: string, tree: TreeNode) => Promise<void>): Promise<{ flight: Flight; branches: FlightBranch[]; design: ReturnType<typeof analyseDesign> }> {
    const d = await client.call('doc.open', { path: resolve(EX_DIR, file) })
    try {
      if (edit) await edit(d.docId, (await client.call('rocket.get', { docId: d.docId })).tree)
      const tree: TreeNode = (await client.call('rocket.get', { docId: d.docId })).tree
      const sim = (await client.call('sim.list', { docId: d.docId })).simulations[0]
      if (options !== 'default') await client.call('sim.setOptions', { docId: d.docId, simId: sim.id, options })
      const r = await client.call('sim.run', { docId: d.docId, simId: sim.id, maxPoints: 20000 })
      const design = analyseDesign(tree, collectStages(tree))
      return { flight: buildFlightTracks(r.branches, design)!, branches: r.branches, design }
    } finally { await client.call('doc.close', { docId: d.docId }) }
  }
  const cases = ['Dual parachute deployment.ork', 'Two stage high power rocket.ork', 'Parallel booster staging.ork', 'A simple model rocket.ork']

  for (const file of cases) {
    test(`${file}: every deploying / tumbling branch is derived from the engine's gap on, continuous at the handoff, finite, with the attachment taken from the design`, async () => {
      const { flight, branches } = await fly(file)
      let derivedBranches = 0
      flight.tracks.forEach((tr, bi) => {
        const b = branches[bi]
        const k = firstDerived(tr)
        if (k < 0) return
        derivedBranches++
        // OpenRocket really did leave the gap there: angle of attack empty from k on, present before (after the first finite sample)
        expect(b.data.angle_of_attack[k]).toBeNull(); expect(b.data.angle_of_attack[k - 1]).not.toBeNull()
        // the handoff: the first derived record is OpenRocket's own last attitude
        const th = b.data.vertical_orientation_zenith[k] as number, ph = b.data.lateral_orientation_azimuth[k] as number
        near(axisAt(tr, k), axisFromAngles(th, ph), 1e-9)
        const att = tr.att!
        near([att.axis[0], att.axis[1], att.axis[2]], axisFromAngles(th, ph), 1e-9)
        // the angular speed of the nose just after the handoff continues that before it (finite differences of OpenRocket's attitude over ~0.15 s)
        let j = k - 1
        while (j > 0 && tr.t[k] - tr.t[j] < 0.15 && k - j < 8) j--
        const before = tr.t[k] > tr.t[j] ? angleBetween(axisAt(tr, j), axisAt(tr, k)) / (tr.t[k] - tr.t[j]) : 0
        const after = Math.hypot(att.series['pitch_rate'][0], att.series['yaw_rate'][0]) // the derived transverse rate at the first record
        const orRate = Math.hypot(b.data.pitch_rate[k - 1] as number, b.data.yaw_rate[k - 1] as number) // OpenRocket's own pitch / yaw rates, one sample before the gap
        const step = angleBetween([att.axis[0], att.axis[1], att.axis[2]], [att.axis[3], att.axis[4], att.axis[5]]) / deg(1)
        console.log(`  [${file} / ${tr.name}] ${tr.derivedKind} from ${tr.derivedFrom.toFixed(2)} s; nose turn rate from OpenRocket's attitude ${before.toFixed(4)}, its own pitch/yaw rates ${Number.isFinite(orRate) ? orRate.toFixed(4) : 'n/a'}, derived start rate ${after.toFixed(4)} rad/s; first 0.02 s turn ${step.toFixed(2)} deg; devices: ${tr.derivedInfo!.devices.map((d) => `${d.name} ${d.side} (${d.anchor}, ${d.z.toFixed(2)} m from the CG, cord ${d.cord?.length ?? '-'} m)`).join('; ') || 'none (tumbling)'}`)
        if (before < 10) {
          expect(Math.abs(after - before)).toBeLessThan(1e-6 + 0.02 * before) // the start rate is the finite-difference one
          if (Number.isFinite(orRate)) expect(Math.abs(after - orRate)).toBeLessThan(0.1 + 0.5 * orRate) // and agrees with OpenRocket's own rates
          expect(step).toBeLessThan(8)
        } else {
          // a stage that starts to tumble right after a separation: OpenRocket's own attitude is flipping at tens of rad/s there; the start rate is clamped at 20 rad/s
          expect(after).toBeCloseTo(20, 6)
        }
        // finite everywhere, angle of attack in range, quaternions unit
        expect(badRecords(att)).toBe(0)
        let badAxis = 0
        for (let i = 0; i < tr.n; i++) if (!Number.isFinite(tr.axis[3 * i] + tr.axis[3 * i + 1] + tr.axis[3 * i + 2])) badAxis++
        expect(badAxis).toBe(0)
        // OpenRocket's data before k is untouched
        for (let i = 0; i < k; i++) { expect(tr.series['vertical_orientation_zenith'][i]).toBe(b.data.vertical_orientation_zenith[i]) }
        if (tr.derivedInfo!.devices.length) for (const d of tr.derivedInfo!.devices) expect(d.known).toBe(true) // the design names every device OpenRocket fired
      })
      expect(derivedBranches).toBeGreaterThan(0)
    })
  }

  // Attachment variants of one design: the same flight with the recovery harness moved, with and without wind, and what it does to the hang
  const simple = 'A simple model rocket.ork'
  const moveTo = async (id: string, parentId: string, nodes: (TreeNode | undefined)[]): Promise<void> => { for (const n of nodes) if (n) await client.call('component.move', { docId: id, id: n.id, newParentId: parentId }) }
  const variants: { name: string; side: string; anchor: string; edit?: (id: string, tree: TreeNode) => Promise<void> }[] = [
    { name: 'as designed (shock cord in the body tube, forward of the CG)', side: 'forward', anchor: 'shock cord' },
    { name: 'parachute and cord moved into the nose cone', side: 'forward', anchor: 'nose cone', edit: async (id, tree) => moveTo(id, findNode(tree, 'NoseCone')!.id, [findNode(tree, 'Parachute'), findNode(tree, 'ShockCord')]) },
    { name: 'parachute and cord at the aft end of the body tube', side: 'aft', anchor: 'shock cord', edit: async (id, tree) => {
      // the same two components, slid to the aft end of the tube (offsets from the top of it, as the example has them)
      await client.call('component.setProperties', { docId: id, id: findNode(tree, 'Parachute')!.id, properties: { axialOffset: 0.235 } })
      await client.call('component.setProperties', { docId: id, id: findNode(tree, 'ShockCord')!.id, properties: { axialOffset: 0.23 } })
    } }
  ]
  for (const v of variants) {
    for (const wind of [false, true]) {
      test(`${simple}, ${v.name}, ${wind ? 'wind 5 m/s with turbulence' : 'no wind'}: settles hanging as the attachment says`, async () => {
        const { flight } = await fly(simple, wind ? WIND : CALM, v.edit)
        const tr = flight.tracks[0]
        const dv = tr.derivedInfo!.devices[0]
        console.log(`  [${v.name}, ${wind ? 'wind' : 'calm'}] detected ${dv.side} (${dv.anchor}), ${dv.z.toFixed(3)} m from the CG, cord ${dv.cord?.length} m ${dv.cord?.material ?? ''}`)
        expect(dv.side).toBe(v.side); expect(dv.anchor).toBe(v.anchor)
        // the last seconds before the ground, at several instants: the nose is against the relative wind (forward) or along it (aft)
        const hit = tr.events.find((e) => e.type === 'GROUND_HIT')?.time ?? tr.t[tr.n - 1]
        let worst = 0, sum = 0, n = 0
        for (let i = firstDerived(tr); i < tr.n; i++) {
          if (tr.t[i] < tr.derivedFrom + 2.5 || tr.t[i] > hit - 0.3) continue
          const vr = relVel(tr, i)
          if (Math.hypot(...vr) < 1) continue
          const e = angleBetween(axisAt(tr, i), dv.side === 'forward' ? neg(vr) : vr)
          worst = Math.max(worst, e); sum += e; n++
        }
        expect(n).toBeGreaterThan(3)
        console.log(`    settled hang direction (${dv.side}): mean ${(sum / n / deg(1)).toFixed(2)} deg, max ${(worst / deg(1)).toFixed(2)} deg from ${dv.side === 'forward' ? 'against' : 'along'} the relative wind (${n} samples)`)
        expect(sum / n).toBeLessThan(deg(wind ? 20 : 8))
        expect(worst).toBeLessThan(deg(wind ? 45 : 25))
        const aoa = seriesAt(tr, 'angle_of_attack', tr.t[tr.n - 1]) / deg(1)
        expect(dv.side === 'forward' ? aoa > (wind ? 140 : 165) : aoa < (wind ? 40 : 15)).toBe(true)
      })
    }
  }

  test(`${simple} with a streamer instead of the parachute: derived from the streamer's attachment, finite, with and without wind`, async () => {
    for (const wind of [false, true]) {
      const { flight } = await fly(simple, wind ? WIND : CALM, async (id, tree) => {
        const bt = findNode(tree, 'BodyTube')!
        await client.call('component.remove', { docId: id, id: findNode(tree, 'Parachute')!.id })
        await client.call('component.add', { docId: id, type: 'Streamer', parentId: bt.id, properties: { name: 'Streamer', deployEvent: 'EJECTION' } })
      })
      const tr = flight.tracks[0]
      const dv = tr.derivedInfo!.devices[0]
      console.log(`  [streamer, ${wind ? 'wind' : 'calm'}] ${dv.kind} ${dv.side} (${dv.anchor}); AoA at the end ${(seriesAt(tr, 'angle_of_attack', tr.t[tr.n - 1]) / deg(1)).toFixed(1)} deg, nose ${(anglesFromAxis(axisAt(tr, tr.n - 1)).theta / deg(1)).toFixed(1)} deg above the horizon`)
      expect(dv.kind).toBe('streamer'); expect(dv.known).toBe(true)
      expect(badRecords(tr.att!)).toBe(0)
    }
  })

  test('predictor check: the same model applied to the coast right before deployment, where OpenRocket DOES supply the attitude, tracks it', async () => {
    const rows: string[] = []
    let all = 0
    for (const file of [...cases, 'Simulation extensions.ork']) {
      const { flight, design } = await fly(file)
      const plan = planBranches(flight.tracks)
      flight.tracks.forEach((tr, bi) => {
        const k = firstDerived(tr)
        if (k < 0 || tr.derivedKind !== 'recovery') return
        // the coast: from 1 s after the last motor burnout (or the branch's start) until the deployment
        const burn = [...tr.events].filter((e) => e.type === 'BURNOUT' && e.time < tr.derivedFrom).sort((a, b) => b.time - a.time)[0]
        const t0 = Math.max(burn ? burn.time + 1 : 0, tr.birth + 0.5)
        const i0 = tr.t.findIndex((x) => x >= t0)
        if (i0 < 2 || i0 >= k - 6) return
        const p = predictCoast(tr, i0, k - 1, { design, plan, index: bi })
        const errs: number[] = []
        for (let m = 1; m < p.n; m++) errs.push(angleBetween([p.axis[3 * m], p.axis[3 * m + 1], p.axis[3 * m + 2]], poseAt(tr, p.t[m]).axis) / deg(1))
        // the last second before the deployment is the apogee region: the air speed is ~0 there and OpenRocket's nose flips; reported, but not the measure
        const main = errs.slice(0, Math.max(1, errs.length - 50))
        // the frozen-attitude baseline: what you get by just keeping the attitude of the start of the coast
        const base = errs.map((_, m) => angleBetween(axisAt(tr, i0), poseAt(tr, p.t[m + 1]).axis) / deg(1))
        rows.push(`  [${file} / ${tr.name}] coast ${tr.t[i0].toFixed(1)}-${tr.t[k - 1].toFixed(1)} s (${errs.length} records): model vs OpenRocket attitude: mean ${mean(main).toFixed(2)} deg, max ${Math.max(...main).toFixed(2)} deg excluding the last second (whole coast: mean ${mean(errs).toFixed(2)}, max ${Math.max(...errs).toFixed(2)}); (frozen attitude: mean ${mean(base).toFixed(2)}, max ${Math.max(...base).toFixed(2)})`)
        all++
        console.log(rows[rows.length - 1])
        expect(mean(main)).toBeLessThan(3); expect(Math.max(...main)).toBeLessThan(12); expect(mean(errs)).toBeLessThan(mean(base))
        expect(errs.every(Number.isFinite)).toBe(true)
      })
    }
    expect(all).toBeGreaterThan(0)
  })
})
