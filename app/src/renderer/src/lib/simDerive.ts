// Numbers derived from a simulation result for the Simulate tab: per-stage (branch) statistics, display names, and the
// text/TSV/JSON builders used by the Export menu. Pure functions, no React. The UI never computes flight *physics*;
// everything here is a read-out (max / nearest-sample / median) of the data the OpenRocket engine returned.
import type { FlightBranch, FlightSummary, SimResults } from '@shared/types'
import { convVar, nf } from './vars'
import type { UnitSystem } from './units'
import { eventLabel } from './simGlossary'

export const fin = (v: number | null | undefined): number => (v === null || v === undefined || !Number.isFinite(v) ? NaN : v)
const finite = (v: number): boolean => Number.isFinite(v)

// ------------------------------------------------------------------ branches
export interface BranchInfo {
  idx: number
  /** unique display name, e.g. "Booster stage (separates at 1.7 s)" */
  name: string
  /** compact name for chart labels */
  short: string
  /** time this stage separated from the stage above (null for the main branch) */
  sepTime: number | null
  /** first data index worth drawing: later branches repeat the parent's history up to their separation */
  start: number
}

export function branchInfos(branches: FlightBranch[]): BranchInfo[] {
  const counts = new Map<string, number>()
  for (const b of branches) counts.set(b.name, (counts.get(b.name) ?? 0) + 1)
  return branches.map((b, idx) => {
    const seps = b.events.filter((e) => e.type === 'STAGE_SEPARATION').map((e) => e.time)
    const sepTime = idx > 0 && seps.length ? Math.min(...seps) : null
    let start = 0
    const time = b.data['time'] ?? []
    if (sepTime !== null) { for (let i = 0; i < time.length; i++) { if (time[i] <= sepTime + 1e-9) start = i; else break } }
    const dup = (counts.get(b.name) ?? 0) > 1
    const name = dup && sepTime !== null ? `${b.name} (sep. ${nf(sepTime, 1)} s)` : b.name
    const short = b.name.length > 14 ? b.name.slice(0, 13) + '…' : b.name
    return { idx, name, short: dup && sepTime !== null ? `${short} ${nf(sepTime, 1)}s` : short, sepTime, start }
  })
}

// ------------------------------------------------------------------ per-stage stats
export interface StageStats {
  apogee: number
  apogeeTime: number
  maxVelocity: number
  maxAcceleration: number | null
  maxMach: number
  flightTime: number
  /** velocity at ground hit */
  landing: number
  landed: boolean
  /** median fall rate over the last 5 s (derived) */
  descent: number | null
  deployVelocity: number | null
  /** horizontal distance from the pad at the end of the flight */
  drift: number | null
}

export interface Analysis {
  infos: BranchInfo[]
  stats: StageStats[]
  multi: boolean
  rodExit: number
  rodTime: number | null
  stabRod: number | null
  ttw: number | null
  burnoutTime: number | null
  burnoutAlt: number | null
  optimumDelay: number
}

function nearest(time: number[], t: number): number {
  let lo = 0, hi = time.length - 1
  while (lo < hi) { const m = (lo + hi) >> 1; if (time[m] < t) lo = m + 1; else hi = m }
  if (lo > 0 && Math.abs(time[lo - 1] - t) < Math.abs(time[lo] - t)) lo--
  return lo
}
/** Value of a series at the sample closest to time t (NaN when missing). */
export function valueAt(b: FlightBranch, key: string, t: number): number {
  const time = b.data['time'], arr = b.data[key]
  if (!time || !arr || !time.length) return NaN
  return fin(arr[nearest(time, t)])
}
/** Nearest *valid* sample (some series, like stability, are blank until the rod is cleared). */
function validNear(b: FlightBranch, key: string, t: number): number | null {
  const time = b.data['time'], arr = b.data[key]
  if (!time || !arr) return null
  let best = -1
  for (let i = 0; i < arr.length; i++) if (finite(fin(arr[i])) && (best < 0 || Math.abs(time[i] - t) < Math.abs(time[best] - t))) best = i
  return best < 0 ? null : arr[best]
}
const maxOf = (a: number[] | undefined, from: number): number => {
  if (!a) return NaN
  let m = -Infinity
  for (let i = from; i < a.length; i++) { const v = fin(a[i]); if (v > m) m = v }
  return m === -Infinity ? NaN : m
}
const median = (xs: number[]): number => { const s = [...xs].sort((a, b) => a - b); const n = s.length; return n % 2 ? s[(n - 1) >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2 }

function stageStats(b: FlightBranch, info: BranchInfo, summary: FlightSummary, primary: boolean): StageStats {
  const time = b.data['time'] ?? []
  const alt = b.data['altitude']
  let ai = info.start, am = -Infinity
  if (alt) for (let i = info.start; i < alt.length; i++) { const v = fin(alt[i]); if (v > am) { am = v; ai = i } }
  const apoEv = b.events.find((e) => e.type === 'APOGEE')
  const hit = b.events.find((e) => e.type === 'GROUND_HIT')
  const end = time.length ? time[time.length - 1] : 0
  const landed = !!hit
  const last = time.length - 1
  const landingDerived = fin(b.data['total_velocity']?.[last])
  const deploys = b.events.filter((e) => e.type === 'RECOVERY_DEVICE_DEPLOYMENT')
  const depV = deploys.length ? valueAt(b, 'total_velocity', deploys[deploys.length - 1].time) : NaN
  // descent: median vertical speed over the final 5 s of the flight
  let descent: number | null = null
  const vv = b.data['vertical_velocity']
  if (vv && landed) {
    const xs: number[] = []
    for (let i = Math.max(info.start, 0); i < vv.length; i++) if (time[i] >= end - 5 && finite(fin(vv[i]))) xs.push(-vv[i])
    if (xs.length >= 3) { const m = median(xs); if (m > 0) descent = m }
  }
  const lat = b.data['lateral_distance']
  const drift = lat && landed ? fin(lat[last]) : NaN
  return {
    apogee: primary ? summary.maxAltitude : am === -Infinity ? NaN : am,
    apogeeTime: primary ? summary.timeToApogee : apoEv ? apoEv.time : time[ai] ?? NaN,
    maxVelocity: primary ? summary.maxVelocity : maxOf(b.data['total_velocity'], info.start),
    maxAcceleration: primary ? summary.maxAcceleration : null, // booster tumble/impact spikes make a derived value misleading
    maxMach: primary ? summary.maxMach : maxOf(b.data['mach_number'], info.start),
    flightTime: primary ? summary.flightTime : hit ? hit.time : end,
    landing: primary && landed ? summary.groundHitVelocity : landingDerived,
    landed,
    descent,
    deployVelocity: deploys.length ? (primary && summary.deploymentVelocity > 0 ? summary.deploymentVelocity : finite(depV) ? depV : null) : null,
    drift: finite(drift) ? drift : null
  }
}

export function analyse(r: SimResults): Analysis {
  const infos = branchInfos(r.branches)
  const stats = r.branches.map((b, i) => stageStats(b, infos[i], r.summary, i === 0))
  const b0 = r.branches[0]
  const rodEv = b0?.events.find((e) => e.type === 'LAUNCHROD')
  const liftEv = b0?.events.find((e) => e.type === 'LIFTOFF')
  const burn = b0?.events.find((e) => e.type === 'BURNOUT')
  const ttw = b0 && liftEv ? valueAt(b0, 'thrust_to_weight_ratio', liftEv.time) : NaN
  return {
    infos, stats, multi: r.branches.length > 1,
    rodExit: r.summary.launchRodVelocity,
    rodTime: rodEv ? rodEv.time : null,
    stabRod: b0 && rodEv ? validNear(b0, 'stability_margin_calibers', rodEv.time) : null,
    ttw: finite(ttw) ? ttw : null,
    burnoutTime: burn ? burn.time : null,
    burnoutAlt: b0 && burn ? valueAt(b0, 'altitude', burn.time) : null,
    optimumDelay: r.summary.optimumDelay
  }
}

// ------------------------------------------------------------------ result rows (shared by the stage table, TSV, text and JSON)
export interface MetricRow { id: string; label: string; unit: string; /** one cell per stage, display units */ cells: (number | null)[]; dec: number }
export function metricRows(a: Analysis, units: UnitSystem): MetricRow[] {
  const len = convVar('m', units), vel = convVar('m/s', units), acc = convVar('m/s²', units)
  const pick = (f: (s: StageStats) => number | null | undefined, conv?: (v: number) => number): (number | null)[] =>
    a.stats.map((s) => { const v = f(s); return v === null || v === undefined || !finite(v) ? null : conv ? conv(v) : v })
  return [
    { id: 'apogee', label: 'Apogee (above launch site)', unit: len.unit, dec: 1, cells: pick((s) => s.apogee, len.f) },
    { id: 'timeToApogee', label: 'Time to apogee', unit: 's', dec: 2, cells: pick((s) => s.apogeeTime) },
    { id: 'maxVelocity', label: 'Maximum velocity', unit: vel.unit, dec: 1, cells: pick((s) => s.maxVelocity, vel.f) },
    { id: 'maxAcceleration', label: 'Maximum acceleration', unit: acc.unit, dec: 0, cells: pick((s) => s.maxAcceleration, acc.f) },
    { id: 'maxMach', label: 'Maximum Mach number', unit: '', dec: 2, cells: pick((s) => s.maxMach) },
    { id: 'deployVelocity', label: 'Deployment velocity', unit: vel.unit, dec: 1, cells: pick((s) => s.deployVelocity, vel.f) },
    { id: 'landing', label: 'Landing (impact) velocity', unit: vel.unit, dec: 1, cells: a.stats.map((s) => (s.landed && finite(s.landing) ? vel.f(s.landing) : null)) },
    { id: 'descent', label: 'Descent rate (approx.)', unit: vel.unit, dec: 1, cells: pick((s) => s.descent, vel.f) },
    { id: 'drift', label: 'Landing distance from pad', unit: len.unit, dec: 1, cells: pick((s) => s.drift, len.f) },
    { id: 'flightTime', label: 'Flight time', unit: 's', dec: 1, cells: pick((s) => s.flightTime) }
  ]
}

// ------------------------------------------------------------------ export builders
export interface ExportInfo {
  rocketName: string
  simName: string
  configName: string
  motors: string[]
  options: Record<string, unknown> | null
  units: UnitSystem
  results: SimResults
  analysis: Analysis
  staticStability?: number | null
}

const q = (units: UnitSystem, kind: 'm' | 'm/s' | 'rad' | 'K' | 'Pa', v: unknown): string => {
  const n = Number(v)
  if (!Number.isFinite(n)) return '—'
  const c = convVar(kind, units)
  return `${nf(c.f(n), c.dec)} ${c.unit}`.trim()
}

export function summaryText(x: ExportInfo): string {
  const { results: r, analysis: a, units, options: o } = x
  const L: string[] = []
  const len = convVar('m', units), vel = convVar('m/s', units)
  L.push(`${x.rocketName} – ${x.simName}`)
  L.push('Simulated with OpenRocket 24.12')
  L.push('')
  L.push('INPUTS')
  L.push(`  Motors (${x.configName || 'no motor'}): ${x.motors.length ? x.motors.join('; ') : 'none'}`)
  if (o) {
    L.push(`  Launch rod: ${q(units, 'm', o['launchRodLength'])}, tilted ${nf((Number(o['launchRodAngle']) * 180) / Math.PI, 1)}° from vertical${o['launchIntoWind'] ? ', into the wind' : `, direction ${nf((Number(o['launchRodDirection']) * 180) / Math.PI, 0)}°`}`)
    L.push(`  Wind: ${q(units, 'm/s', o['windSpeedAverage'])} average, ±${q(units, 'm/s', o['windSpeedDeviation'])}, direction ${nf((Number(o['windDirection']) * 180) / Math.PI, 0)}°, turbulence ${nf(Number(o['windTurbulenceIntensity']) * 100, 0)} %`)
    L.push(`  Launch site: ${q(units, 'm', o['launchAltitude'])} above sea level, ${nf(Number(o['launchLatitude']), 3)}°, ${nf(Number(o['launchLongitude']), 3)}°`)
    L.push(`  Atmosphere: ${o['iSAAtmosphere'] ? 'standard (ISA)' : `${q(units, 'K', o['launchTemperature'])}, ${q(units, 'Pa', o['launchPressure'])}`}`)
  }
  const stageNames = a.infos.map((i) => i.name)
  const rows = metricRows(a, units)
  L.push('')
  L.push('RESULTS')
  L.push(`  Launch rod exit velocity: ${nf(vel.f(a.rodExit), 1)} ${vel.unit}${a.rodTime !== null ? ` (at ${nf(a.rodTime, 2)} s)` : ''}`)
  if (a.stabRod !== null) L.push(`  Stability margin at rod exit: ${nf(a.stabRod, 2)} calibers`)
  if (x.staticStability !== undefined && x.staticStability !== null && Number.isFinite(x.staticStability)) L.push(`  Stability margin at launch (static, design): ${nf(x.staticStability, 2)} calibers`)
  if (a.ttw !== null) L.push(`  Thrust-to-weight at lift-off: ${nf(a.ttw, 1)} : 1`)
  L.push(`  Optimum ejection delay: ${nf(a.optimumDelay, 1)} s`)
  for (let i = 0; i < stageNames.length; i++) {
    L.push('')
    L.push(`  ${a.multi ? stageNames[i] : 'Flight'}${i === 0 && a.multi ? ' (main branch)' : ''}`)
    for (const row of rows) {
      const c = row.cells[i]
      if (c === null || c === undefined) continue
      L.push(`    ${row.label}: ${nf(c, row.dec)}${row.unit ? ' ' + row.unit : ''}`)
    }
    if (i === 0 && a.stats[0].maxAcceleration !== null) L.push(`    (= ${nf(a.stats[0].maxAcceleration / 9.80665, 1)} g peak)`)
  }
  if (r.warnings.length) { L.push(''); L.push('WARNINGS'); for (const w of [...new Set(r.warnings)]) L.push('  - ' + w) }
  const b0 = r.branches[0]
  if (b0) {
    L.push('')
    L.push('EVENTS (' + (a.multi ? stageNames[0] : 'flight') + ')')
    const seen = new Set<string>()
    for (const e of b0.events) {
      if (['SIMULATION_END', 'SIM_WARN', 'IGNITION', 'EJECTION_CHARGE', 'LAUNCH'].includes(e.type)) continue
      const k = e.type + nf(e.time, 2); if (seen.has(k)) continue; seen.add(k)
      const alt = valueAt(b0, 'altitude', e.time)
      L.push(`  ${nf(e.time, 2).padStart(7)} s  ${eventLabel(e.type, e.label)}${finite(alt) ? `  (${nf(len.f(alt), 1)} ${len.unit})` : ''}`)
    }
  }
  return L.join('\n')
}

/** Key results as a tab-separated table: one row per measure, one column per stage. */
export function resultsTsv(x: ExportInfo): string {
  const rows = metricRows(x.analysis, x.units)
  const head = ['Measure', 'Unit', ...x.analysis.infos.map((i) => i.name)]
  const lines = [head.join('\t')]
  const vel = convVar('m/s', x.units)
  lines.push(['Launch rod exit velocity', vel.unit, nf(vel.f(x.analysis.rodExit), 2), ...x.analysis.infos.slice(1).map(() => '')].join('\t'))
  if (x.analysis.stabRod !== null) lines.push(['Stability margin at rod exit', 'calibers', nf(x.analysis.stabRod, 2), ...x.analysis.infos.slice(1).map(() => '')].join('\t'))
  for (const r of rows) lines.push([r.label, r.unit, ...r.cells.map((c) => (c === null ? '' : nf(c, r.dec + 1)))].join('\t'))
  return lines.join('\n')
}

export function summaryJson(x: ExportInfo): string {
  const { results: r, analysis: a, options } = x
  const si = (v: number | null): number | null => (v === null || !Number.isFinite(v) ? null : v)
  return JSON.stringify({
    generator: 'OPRocket (OpenRocket 24.12 simulation core)',
    rocket: x.rocketName,
    simulation: x.simName,
    flightConfiguration: x.configName,
    motors: x.motors,
    units: 'SI (metres, seconds, m/s, kilograms, radians)',
    launchConditions: options,
    launchRodExitVelocity: si(a.rodExit),
    stabilityMarginAtRodExitCalibers: si(a.stabRod),
    thrustToWeightAtLiftoff: si(a.ttw),
    optimumEjectionDelay: si(a.optimumDelay),
    engineSummary: r.summary,
    stages: a.infos.map((info, i) => {
      const s = a.stats[i]
      return {
        name: info.name,
        separatesAt: info.sepTime,
        apogee: si(s.apogee),
        timeToApogee: si(s.apogeeTime),
        maxVelocity: si(s.maxVelocity),
        maxAcceleration: si(s.maxAcceleration),
        maxMach: si(s.maxMach),
        deploymentVelocity: si(s.deployVelocity),
        landingVelocity: s.landed ? si(s.landing) : null,
        descentRateApprox: si(s.descent),
        landingDistanceFromPad: si(s.drift),
        flightTime: si(s.flightTime),
        events: r.branches[i].events.map((e) => ({ type: e.type, label: e.label, time: e.time }))
      }
    }),
    warnings: [...new Set(r.warnings)]
  }, null, 2)
}

export interface DataTable { header: string[]; rows: string[][] }
/** Data of the plotted variables (display units) for the visible stages. Later stages start at their separation. */
export function dataTable(r: SimResults, a: Analysis, keys: string[], hidden: Set<number>, units: UnitSystem): DataTable {
  const vars = keys.map((k) => r.branches[0].variables.find((v) => v.key === k)).filter((v): v is NonNullable<typeof v> => !!v)
  const conv = vars.map((v) => convVar(v.unit, units))
  const multi = r.branches.length > 1
  const header = [...(multi ? ['Stage'] : []), 'Time (s)', ...vars.map((v, i) => `${v.name}${conv[i].unit ? ` (${conv[i].unit})` : ''}`)]
  const rows: string[][] = []
  r.branches.forEach((b, bi) => {
    if (hidden.has(bi)) return
    const time = b.data['time'] ?? []
    for (let i = a.infos[bi].start; i < time.length; i++) {
      rows.push([...(multi ? [a.infos[bi].name] : []), String(Number(time[i].toFixed(4))), ...vars.map((v, vi) => { const x = fin(b.data[v.key]?.[i]); return finite(x) ? String(Number(conv[vi].f(x).toPrecision(7))) : '' })])
    }
  })
  return { header, rows }
}
export const tsv = (t: DataTable): string => [t.header.join('\t'), ...t.rows.map((r) => r.join('\t'))].join('\n')
const csvCell = (s: string): string => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
export const csv = (t: DataTable): string => [t.header.map(csvCell).join(','), ...t.rows.map((r) => r.map(csvCell).join(','))].join('\n')
