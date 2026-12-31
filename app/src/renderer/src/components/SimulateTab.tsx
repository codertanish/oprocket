import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { FlightBranch, Prop, SimBrief, SimResults } from '@shared/types'
import {
  useStore, createSim, deleteSim, runSim, updateSim, selectSim, setFixedSeed, loadSimResults, exportCsv, pinRun, unpinRun, toast
} from '@/store'
import { rpc } from '@/lib/engine'
import { humanize } from '@/lib/labels'
import { formatQty, type UnitSystem } from '@/lib/units'
import { convVar, nf, NICE } from '@/lib/vars'
import {
  EVENT, METRIC, OPTION, OPTION_GROUP_TIP, eventLabel, eventTip, landingTone, rodExitTone, stabilityTone, varTip, ROD_EXIT_MIN, type Tone
} from '@/lib/simGlossary'
import {
  analyse, csv, dataTable, metricRows, resultsTsv, summaryJson, summaryText, tsv, valueAt, type Analysis, type ExportInfo
} from '@/lib/simDerive'
import { showContextMenu } from './ContextMenu'
import { Icon } from './Icon'
import { Popover } from './Popover'
import { NumberField, SelectField, TextField, ToggleField } from './fields'
import { Visualizer } from './Visualizer'
import { FlightPlot, PlotKey, svgToPng, legendItems, lineStyle, useDark, EVENT_MAJOR } from './charts'

// ------------------------------------------------------------------ option groups
type FieldDef = [name: string, quantity?: string]
const GROUPS: { title: string; open?: boolean; fields: FieldDef[] }[] = [
  { title: 'Launch rod', open: true, fields: [['launchRodLength', 'length-m'], ['launchRodAngle', 'angle'], ['launchRodDirection', 'angle'], ['launchIntoWind']] },
  { title: 'Wind', open: true, fields: [['windSpeedAverage', 'velocity'], ['windSpeedDeviation', 'velocity'], ['windTurbulenceIntensity', 'percent'], ['windDirection', 'angle']] },
  { title: 'Launch site', fields: [['launchAltitude', 'length-m'], ['launchLatitude', 'deg'], ['launchLongitude', 'deg']] },
  { title: 'Atmospheric conditions', fields: [['iSAAtmosphere'], ['launchTemperature', 'temperature'], ['launchPressure', 'pressure']] },
  { title: 'Simulator options', fields: [['timeStep', 'time'], ['maximumStepAngle', 'angle'], ['maxSimulationTime', 'time'], ['geodeticComputation'], ['windModelType']] }
]

function statusDot(st: string): string {
  if (st === 'UPTODATE' || st === 'LOADED') return 'ok'
  if (st === 'OUTDATED') return 'stale'
  return 'none'
}
function statusText(st: string): string {
  return st === 'UPTODATE' || st === 'LOADED' ? 'Up to date' : st === 'OUTDATED' ? 'Out of date – run again' : st === 'CANT_RUN' ? 'Can’t run' : 'Not run yet'
}

function groupSummary(title: string, o: Record<string, unknown>, units: UnitSystem): string {
  const deg = (v: unknown): string => `${nf((Number(v) * 180) / Math.PI, 0)}°`
  switch (title) {
    case 'Launch rod': return `${formatQty(units, 'length-m', Number(o['launchRodLength']))} · ${deg(o['launchRodAngle'])} tilt`
    case 'Wind': return `${formatQty(units, 'velocity', Number(o['windSpeedAverage']), { dec: 1 })} · ${nf(Number(o['windTurbulenceIntensity']) * 100, 0)} % turbulence`
    case 'Launch site': return `${formatQty(units, 'length-m', Number(o['launchAltitude']))} elevation`
    case 'Atmospheric conditions': return o['iSAAtmosphere'] ? 'Standard (ISA)' : `${formatQty(units, 'temperature', Number(o['launchTemperature']))} · ${formatQty(units, 'pressure', Number(o['launchPressure']))}`
    default: return `${formatQty(units, 'time', Number(o['timeStep']))} step`
  }
}

// ------------------------------------------------------------------ options form
interface OptState { opts: Record<string, unknown> | null; schema: Prop[]; push: (k: string, v: unknown, debounce: number) => void }
function useSimOptions(sim: SimBrief): OptState {
  const [opts, setOpts] = useState<Record<string, unknown> | null>(null)
  const [schema, setSchema] = useState<Prop[]>([])
  const pend = useRef<Record<string, unknown>>({})
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    let alive = true
    setOpts(null)
    if (!sim.id) return
    rpc<{ options: Record<string, unknown>; schema: Prop[] }>('sim.getOptions', { docId: useStore.getState().doc!.docId, simId: sim.id })
      .then((r) => { if (alive) { setOpts(r.options); setSchema(r.schema) } }).catch((e) => toast(String(e.message ?? e), 'error'))
    return () => { alive = false }
  }, [sim.id])
  const push = (k: string, v: unknown, debounce: number): void => {
    setOpts((o) => ({ ...(o ?? {}), [k]: v }))
    pend.current[k] = v
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(async () => {
      const batch = pend.current; pend.current = {}
      const r = await updateSim(sim.id, { options: batch })
      if (r) setOpts(r)
    }, debounce)
  }
  return { opts, schema, push }
}

function OptionsForm({ sim, st }: { sim: SimBrief; st: OptState }): ReactNode {
  const fixed = useStore((s) => s.fixedSeed[sim.id] !== false)
  const units = useStore((s) => s.units)
  const [openG, setOpenG] = useState<Record<string, boolean>>({})
  const { opts, schema, push } = st
  if (!opts) return <div className="opt-grid"><div className="opt-group"><p className="muted">Loading conditions…</p></div></div>
  const byName = new Map(schema.map((p) => [p.name, p]))
  const isa = opts['iSAAtmosphere'] === true

  const render = ([name, q]: FieldDef): ReactNode => {
    const p = byName.get(name)
    if (!p) return null
    const g = OPTION[name]
    const label = g?.label ?? humanize(name)
    const v = opts[name]
    const isaLocked = isa && (name === 'launchTemperature' || name === 'launchPressure')
    const hint = isaLocked ? 'Set by the standard atmosphere – turn it off to enter your own value.' : g?.tip
    if (p.kind === 'boolean') return <ToggleField key={name} label={label} hint={hint} value={!!v} onChange={(b) => push(name, b, 0)} />
    if (p.kind === 'enum') return <SelectField key={name} label={label} hint={hint} value={String(v)} options={p.options ?? []} onChange={(s) => push(name, s, 0)} />
    if (p.kind === 'number' || p.kind === 'int')
      return <NumberField key={name} label={label} hint={hint} value={Number(v ?? 0)} quantity={q ?? p.quantity} kind={p.kind === 'int' ? 'int' : 'number'}
        disabled={isaLocked}
        onCommit={(n, d) => push(name, n, d || 350)} min={name === 'timeStep' ? 0.0001 : undefined} />
    return null
  }

  const group = (g: (typeof GROUPS)[number]): ReactNode => {
    const open = openG[g.title] ?? !!g.open
    return (
      <div key={g.title} className={'opt-group' + (open ? ' open' : '')}>
        <button type="button" className="og-h" aria-expanded={open} onClick={() => setOpenG({ ...openG, [g.title]: !open })} data-tip={OPTION_GROUP_TIP[g.title]} data-tip-title={g.title}>
          <Icon name={open ? 'chevD' : 'chevR'} size={12} />
          <h3>{g.title}</h3>
          {!open ? <span className="og-sum tnum">{groupSummary(g.title, opts, units)}</span> : null}
        </button>
        {open ? (
          <div className="og-body">
            {g.fields.map(render)}
            {g.title === 'Simulator options' ? (
              <>
                <ToggleField label="Fixed random seed" hint="Wind turbulence is random. A fixed seed gives identical results on every run." value={fixed} onChange={(b) => setFixedSeed(sim.id, b)} />
                {fixed ? <NumberField label="Seed" kind="int" hint="Random-number seed for the wind turbulence. The same seed with the same design and conditions repeats the flight exactly." value={Number(opts['randomSeed'] ?? 0)} onCommit={(n) => push('randomSeed', Math.round(n), 350)} />
                  : <p className="muted small">A new seed is drawn for every run, so results vary with turbulence.</p>}
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <div className="opt-grid">
      {GROUPS.filter((g) => g.open).map(group)}
      <div className="opt-more">{GROUPS.filter((g) => !g.open).map(group)}</div>
    </div>
  )
}

// ------------------------------------------------------------------ key results
const STAB_WORD: Record<Tone, string> = { good: 'Good', warn: 'Acceptable (1–2 cal)', bad: 'Risky (under 1 cal)' }

function Hero({ r, an, units, opts }: { r: SimResults; an: Analysis; units: UnitSystem; opts: Record<string, unknown> | null }): ReactNode {
  const dark = useDark()
  const len = convVar('m', units), vel = convVar('m/s', units)
  const s0 = an.stats[0]
  const rodLen = opts ? Number(opts['launchRodLength']) : NaN
  const wind = opts ? Number(opts['windSpeedAverage']) : NaN
  const rodTone = rodExitTone(an.rodExit)
  const landTone = landingTone(s0.landing)
  const swatch = (bi: number): string => lineStyle(true, bi, 0, 1, dark).color
  const tag = an.multi ? <span className="ht-tag"><i style={{ background: swatch(0) }} />{an.infos[0].name}</span> : null
  const tile = (key: string, label: string, value: string, unit: string, o: { tone?: Tone; sub?: ReactNode; tip: string; title: string; extra?: ReactNode; hero?: boolean }): ReactNode => (
    <div key={key} className={'hero-tile' + (o.tone ? ' tone-' + o.tone : '') + (o.hero ? ' hero' : '')} data-tip={o.tip} data-tip-title={o.title} data-metric={key} tabIndex={0}>
      <span className="ht-l">{label}</span>
      <b className="ht-v tnum">{value}{unit ? <i>{unit}</i> : null}</b>
      {tag}
      {o.sub ? <span className="ht-s">{o.sub}</span> : null}
      {o.extra}
    </div>
  )
  const rodTip = `${METRIC.rodExit.tip}${Number.isFinite(rodLen) ? `\nThis run: ${formatQty(units, 'length-m', rodLen)} rod, ${formatQty(units, 'velocity', wind, { dec: 1 })} average wind → 5× wind is ${formatQty(units, 'velocity', wind * 5, { dec: 1 })}.` : ''}`
  const landWord = landTone === 'good' ? 'Gentle landing' : landTone === 'warn' ? 'Firm landing' : landTone === 'bad' ? 'Hard landing' : ''
  const ft = s0.flightTime
  return (
    <div className="hero-row" role="group" aria-label="Key results">
      {tile('apogee', 'Apogee', nf(len.f(s0.apogee), 1), len.unit, { hero: true, title: METRIC.apogee.title, tip: METRIC.apogee.tip, sub: `at ${nf(s0.apogeeTime, 1)} s · above launch site` })}
      {tile('maxVelocity', 'Maximum velocity', nf(vel.f(s0.maxVelocity), 1), vel.unit, { title: METRIC.maxVelocity.title, tip: METRIC.maxVelocity.tip, sub: `Mach ${nf(s0.maxMach, 2)}` })}
      {tile('rodExit', 'Launch rod exit velocity', nf(vel.f(an.rodExit), 1), vel.unit, {
        tone: rodTone, title: METRIC.rodExit.title, tip: rodTip,
        sub: <>{Number.isFinite(rodLen) ? `off a ${formatQty(units, 'length-m', rodLen)} rod · ` : ''}{rodTone ? (rodTone === 'good' ? `meets ${formatQty(units, 'velocity', ROD_EXIT_MIN, { dec: 0 })} guideline` : `below ${formatQty(units, 'velocity', ROD_EXIT_MIN, { dec: 0 })} guideline`) : ''}</>
      })}
      {tile('landing', 'Landing (impact) velocity', s0.landed ? nf(vel.f(s0.landing), 1) : '—', s0.landed ? vel.unit : '', {
        tone: s0.landed ? landTone : undefined, title: METRIC.impact.title, tip: METRIC.impact.tip,
        sub: s0.landed ? <>{landWord}{s0.descent !== null ? ` · ≈ ${nf(vel.f(s0.descent), 1)} ${vel.unit} descent (derived)` : ''}</> : 'did not land in the simulated time',
      })}
      {tile('flightTime', 'Flight time', nf(ft, 1), 's', {
        title: METRIC.flightTime.title, tip: METRIC.flightTime.tip, sub: ft >= 60 ? `${Math.floor(ft / 60)} min ${nf(ft % 60, 0)} s` : 'launch to touchdown',
      })}
    </div>
  )
}

function Kv(p: { label: string; value: string; unit?: string; tone?: Tone; sub?: string; tip: string; title: string; id?: string }): ReactNode {
  return (
    <div className={'kv' + (p.tone ? ' tone-' + p.tone : '')} data-tip={p.tip} data-tip-title={p.title} data-kv={p.id} tabIndex={0}>
      <span className="k">{p.label}{p.sub ? <em>{p.sub}</em> : null}</span>
      <b className="v tnum">{p.value}{p.unit ? <i>{p.unit}</i> : null}</b>
    </div>
  )
}

function Details({ r, an, units, sim, opts }: { r: SimResults; an: Analysis; units: UnitSystem; sim: SimBrief; opts: Record<string, unknown> | null }): ReactNode {
  const rocket = useStore((s) => s.rocket)
  const len = convVar('m', units), vel = convVar('m/s', units), acc = convVar('m/s²', units)
  const s = an.stats[0]
  const sm = rocket?.summary
  const staticStab = sm && sm.configId === sim.configId && sm.hasMotors && Number.isFinite(sm.stabilityCalibers) ? sm.stabilityCalibers : null
  const rodLen = opts ? Number(opts['launchRodLength']) : NaN
  void r
  const stabTone = an.stabRod !== null ? stabilityTone(an.stabRod) : undefined
  return (
    <div className="detail-grid">
      <section className="panel detail" aria-label="Launch">
        <h3>Launch</h3>
        <Kv id="rodExit" label="Launch rod exit velocity" value={nf(vel.f(an.rodExit), 1)} unit={vel.unit} tone={rodExitTone(an.rodExit)} sub={an.rodTime !== null ? `at ${nf(an.rodTime, 2)} s${Number.isFinite(rodLen) ? ` · ${formatQty(units, 'length-m', rodLen)} rod` : ''}` : undefined} title={METRIC.rodExit.title} tip={METRIC.rodExit.tip} />
        {an.stabRod !== null ? <Kv id="stabRod" label="Stability margin, off the rod" value={nf(an.stabRod, 2)} unit="cal" tone={stabTone} sub={stabTone ? STAB_WORD[stabTone] : undefined} title={METRIC.stabilityRod.title} tip={METRIC.stabilityRod.tip} /> : null}
        {staticStab !== null ? <Kv id="stabLaunch" label="Stability margin, at launch" value={nf(staticStab, 2)} unit="cal" tone={stabilityTone(staticStab)} sub="design, Mach 0.3" title={METRIC.stabilityLaunch.title} tip={METRIC.stabilityLaunch.tip + '\nShown for the design as currently configured (Mach 0.3, 0° angle of attack, like OpenRocket’s design view); the simulation only reports stability once the rocket leaves the rod.'} /> : null}
        {an.ttw !== null ? <Kv id="ttw" label="Thrust-to-weight at lift-off" value={nf(an.ttw, 1)} unit=": 1" title={METRIC.thrustToWeight.title} tip={METRIC.thrustToWeight.tip} /> : null}
      </section>
      <section className="panel detail" aria-label="Ascent">
        <h3>Ascent</h3>
        <Kv id="apogee" label="Apogee" value={nf(len.f(s.apogee), 1)} unit={len.unit} title={METRIC.apogee.title} tip={METRIC.apogee.tip} />
        <Kv id="timeToApogee" label="Time to apogee" value={nf(s.apogeeTime, 2)} unit="s" title={METRIC.timeToApogee.title} tip={METRIC.timeToApogee.tip} />
        <Kv id="maxVelocity" label="Maximum velocity" value={nf(vel.f(s.maxVelocity), 1)} unit={vel.unit} title={METRIC.maxVelocity.title} tip={METRIC.maxVelocity.tip} />
        <Kv id="maxAcceleration" label="Maximum acceleration" value={nf(acc.f(s.maxAcceleration ?? NaN), 0)} unit={acc.unit} sub={s.maxAcceleration !== null ? `${nf(s.maxAcceleration / 9.80665, 1)} g` : undefined} title={METRIC.maxAcceleration.title} tip={METRIC.maxAcceleration.tip} />
        <Kv id="maxMach" label="Maximum Mach number" value={nf(s.maxMach, 3)} title={METRIC.maxMach.title} tip={METRIC.maxMach.tip} />
        {an.burnoutTime !== null ? <Kv id="burnout" label="Motor burnout" value={nf(an.burnoutTime, 2)} unit="s" sub={an.burnoutAlt !== null && Number.isFinite(an.burnoutAlt) ? `at ${nf(len.f(an.burnoutAlt), 0)} ${len.unit}` : undefined} title={METRIC.burnout.title} tip={METRIC.burnout.tip} /> : null}
      </section>
      <section className="panel detail" aria-label="Recovery and landing">
        <h3>Recovery &amp; landing</h3>
        {s.deployVelocity !== null ? <Kv id="deploymentVelocity" label="Deployment velocity" value={nf(vel.f(s.deployVelocity), 1)} unit={vel.unit} title={METRIC.deploymentVelocity.title} tip={METRIC.deploymentVelocity.tip} /> : null}
        <Kv id="optimumDelay" label="Optimum ejection delay" value={nf(an.optimumDelay, 1)} unit="s" title={METRIC.optimumDelay.title} tip={METRIC.optimumDelay.tip} />
        <Kv id="landing" label="Landing (impact) velocity" value={s.landed ? nf(vel.f(s.landing), 1) : '—'} unit={s.landed ? vel.unit : ''} tone={s.landed ? landingTone(s.landing) : undefined} title={METRIC.impact.title} tip={METRIC.impact.tip} />
        {s.descent !== null ? <Kv id="descent" label="Descent rate" value={`≈ ${nf(vel.f(s.descent), 1)}`} unit={vel.unit} sub="derived, approx." title={METRIC.descent.title} tip={METRIC.descent.tip} /> : null}
        {s.drift !== null ? <Kv id="drift" label="Landing distance from pad" value={nf(len.f(s.drift), 0)} unit={len.unit} title={METRIC.drift.title} tip={METRIC.drift.tip} /> : null}
        <Kv id="flightTime" label="Flight time" value={nf(s.flightTime, 1)} unit="s" title={METRIC.flightTime.title} tip={METRIC.flightTime.tip} />
      </section>
    </div>
  )
}

const ROW_GLOSS: Record<string, string> = { deployVelocity: 'deploymentVelocity', landing: 'impact' }
function StageTable({ an, units }: { an: Analysis; units: UnitSystem }): ReactNode {
  const dark = useDark()
  const rows = metricRows(an, units).filter((r) => r.cells.some((c) => c !== null))
  const vel = convVar('m/s', units)
  return (
    <div className="panel">
      <div className="panel-h"><Icon name="table" size={15} /> Results by stage<span className="muted small" style={{ fontWeight: 400 }}> · each separated stage flies its own branch</span></div>
      <div className="stage-table-wrap">
        <table className="stage-table tnum">
          <thead>
            <tr><th scope="col">Measure</th>{an.infos.map((i) => <th key={i.idx} scope="col"><i className="sw" style={{ background: lineStyle(true, i.idx, 0, 1, dark).color }} />{i.name}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const g = METRIC[ROW_GLOSS[row.id] ?? row.id]
              return (
                <tr key={row.id}>
                  <th scope="row" data-tip={g?.tip} data-tip-title={g?.title}>{row.label}{row.unit ? <em>{row.unit}</em> : null}</th>
                  {row.cells.map((c, i) => {
                    const tone = row.id === 'landing' && c !== null ? landingTone(c / (vel.f(1))) : undefined
                    return <td key={i} className={tone ? 'tone-' + tone : ''}>{c === null ? '—' : nf(c, row.dec)}</td>
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function Timeline({ b, units }: { b: FlightBranch; units: UnitSystem }): ReactNode {
  const len = convVar('m', units)
  const evs = b.events.filter((e) => ['LIFTOFF', 'LAUNCHROD', 'BURNOUT', 'STAGE_SEPARATION', 'APOGEE', 'RECOVERY_DEVICE_DEPLOYMENT', 'GROUND_HIT'].includes(e.type))
  const uniq = evs.filter((e, i) => evs.findIndex((x) => x.type === e.type && Math.abs(x.time - e.time) < 0.02) === i)
  if (!uniq.length) return null
  return (
    <ol className="steps" aria-label="Flight events">
      {uniq.map((e, i) => {
        const alt = valueAt(b, 'altitude', e.time)
        const info = EVENT[e.type]
        return (
          <li key={e.type + i} className={EVENT_MAJOR.has(e.type) ? 'major' : ''} data-tip={eventTip(e.type)} data-tip-title={info?.title ?? e.label} data-event={e.type} tabIndex={0}>
            <i /><b>{eventLabel(e.type, e.label)}</b>
            <span className="tnum">{nf(e.time, 2)} s</span>
            {Number.isFinite(alt) ? <span className="tnum alt">{nf(len.f(alt), 1)} {len.unit}</span> : null}
          </li>
        )
      })}
    </ol>
  )
}

// ------------------------------------------------------------------ plot panel
const PLOT_PRESETS: { id: string; label: string; keys: string[]; tip: string }[] = [
  { id: 'profile', label: 'Altitude & velocity', keys: ['altitude', 'vertical_velocity'], tip: 'How high and how fast, over time.' },
  { id: 'speed', label: 'Speed & Mach', keys: ['total_velocity', 'mach_number'], tip: 'Total speed and the same speed as a Mach number.' },
  { id: 'accel', label: 'Acceleration & thrust', keys: ['vertical_acceleration', 'thrust'], tip: 'Acceleration compared with the motor’s thrust curve.' },
  { id: 'forces', label: 'Thrust & drag', keys: ['thrust', 'drag_force'], tip: 'Motor thrust against aerodynamic drag.' },
  { id: 'stab', label: 'Stability', keys: ['stability_margin_calibers', 'cg_location', 'cp_location'], tip: 'Stability margin and the CG / CP positions it comes from.' },
  { id: 'drift', label: 'Altitude & drift', keys: ['altitude', 'lateral_distance'], tip: 'Height and horizontal distance from the pad.' }
]
const QUICK = ['altitude', 'vertical_velocity', 'total_velocity', 'vertical_acceleration', 'thrust', 'drag_force', 'mach_number', 'stability_margin_calibers', 'mass', 'cg_location', 'cp_location', 'angle_of_attack', 'lateral_distance', 'thrust_to_weight_ratio']

type SimPane = 'flight' | 'details' | 'data' | 'visualizer' | 'conditions'
interface PlotState {
  tab: SimPane
  setTab: (t: SimPane) => void
  view: 'plot' | 'table'
  setView: (v: 'plot' | 'table') => void
  keys: string[]
  setKeys: (k: string[]) => void
  hidden: Set<number>
  setHidden: (h: Set<number>) => void
  showEvents: boolean
  setShowEvents: (b: boolean) => void
  svgRef: React.RefObject<SVGSVGElement | null>
}

function Results({ sim, r, an, ps, opts }: { sim: SimBrief; r: SimResults; an: Analysis; ps: PlotState; opts: Record<string, unknown> | null }): ReactNode {
  const units = useStore((s) => s.units)
  const pinned = useStore((s) => s.pinned)
  const dark = useDark()
  const [evBranch, setEvBranch] = useState(0)
  const [tblBranch, setTblBranch] = useState(0)
  const [more, setMore] = useState('')
  useEffect(() => { setEvBranch(0); setTblBranch(0) }, [sim.id])
  const b0 = r.branches[0]
  if (!b0) return null
  const avail = new Set(b0.variables.map((v) => v.key))
  const sel = ps.keys.filter((k) => avail.has(k))
  const toggle = (k: string): void => ps.setKeys(sel.includes(k) ? sel.filter((x) => x !== k) : [...sel, k].slice(-6))
  const quick = QUICK.filter((k) => avail.has(k))
  const rest = b0.variables.filter((v) => !quick.includes(v.key) && v.key !== 'time')
  const unitOf = (k: string): string => { const v = b0.variables.find((x) => x.key === k); return v ? convVar(v.unit, units).unit : '' }
  const nameOf = (k: string): string => NICE[k] ?? b0.variables.find((v) => v.key === k)?.name ?? k
  const colorOf = (k: string): string => lineStyle(an.multi, 0, Math.max(0, sel.indexOf(k)), sel.length, dark).color
  const same = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i])
  const tb = r.branches[Math.min(tblBranch, r.branches.length - 1)]
  const tInfo = an.infos[Math.min(tblBranch, r.branches.length - 1)]
  const cols = ['time', ...quick]
  const rowIdx: number[] = []
  { const n = tb.data['time']?.length ?? 0; const from = tInfo.start; const step = Math.max(1, Math.ceil((n - from) / 400)); for (let i = from; i < n; i += step) rowIdx.push(i) }
  const evB = r.branches[Math.min(evBranch, r.branches.length - 1)]

  return (
    <>
      {ps.tab === 'flight' ? (
        <>
      <Hero r={r} an={an} units={units} opts={opts} />
      {an.multi || r.warnings.length ? (
        <p className="flight-note">
          {an.multi ? <>Showing the <b>{an.infos[0].name}</b>. Other stages are on the plot and in <button className="linkbtn" onClick={() => ps.setTab('details')}>Details</button>.</> : null}
          {r.warnings.length ? <>{an.multi ? ' ' : ''}<button className="linkbtn warn-link" onClick={() => ps.setTab('details')}><Icon name="warn" size={12} /> {new Set(r.warnings).size} {new Set(r.warnings).size === 1 ? 'warning' : 'warnings'}</button></> : null}
        </p>
      ) : null}
      <div className="panel plot-panel">
        <div className="plot-head">
          <div className="plot-presets" role="group" aria-label="What to plot">
            {PLOT_PRESETS.filter((p) => p.keys.every((k) => avail.has(k))).map((p) => <button key={p.id} className={'chip' + (same(sel, p.keys) ? ' on' : '')} data-tip={p.tip} data-tip-title={p.label} onClick={() => ps.setKeys(p.keys)}>{p.label}</button>)}
            <div className="selwrap add-var" style={{ width: 150, flex: 'none' }}>
              <select className="fsel" value={more} aria-label="Add a variable to the plot" onChange={(e) => { if (e.target.value) toggle(e.target.value); setMore('') }}>
                <option value="">Add variable…</option>
                {b0.variables.filter((v) => v.key !== 'time' && !sel.includes(v.key)).map((v) => <option key={v.key} value={v.key}>{NICE[v.key] ?? v.name}</option>)}
              </select><Icon name="chevD" size={11} className="selchev" />
            </div>
          </div>
          <span style={{ flex: 1 }} />
          <button className="btn small ghost tog" aria-pressed={ps.showEvents} onClick={() => ps.setShowEvents(!ps.showEvents)}
            data-tip="Show or hide the labelled vertical markers for flight events (rod clearance, burnout, apogee, deployment, landing…)." data-tip-title="Event markers">
            <Icon name={ps.showEvents ? 'check' : 'minus'} size={13} /> Events
          </button>
          <button className="btn small ghost" onClick={() => pinRun(sim.name + ' · ' + sim.configName, r, 0)} data-tip="Keep this run as a thin dashed overlay on the plot, so you can compare it with the next one." data-tip-title="Pin to compare"><Icon name="pin" size={13} /> Pin to compare</button>
        </div>
        {sel.length && !PLOT_PRESETS.some((p) => same(sel, p.keys)) ? (
          <div className="plot-vars">
            {sel.map((k) => (
              <button key={k} className="vchip on" style={{ ['--c' as string]: colorOf(k) }} onClick={() => toggle(k)} data-tip={varTip(k) + '\nClick to remove from the plot.'} data-tip-title={nameOf(k)}><i />{nameOf(k)}{unitOf(k) ? <em>{unitOf(k)}</em> : null}<span className="x" aria-hidden="true">×</span></button>
            ))}
          </div>
        ) : null}

            <PlotKey branches={r.branches} infos={an.infos} keys={sel} hidden={ps.hidden} units={units}
              onToggle={(bi) => { const h = new Set(ps.hidden); if (h.has(bi)) h.delete(bi); else h.add(bi); ps.setHidden(h) }} />
            <FlightPlot branches={r.branches} infos={an.infos} hidden={ps.hidden} keys={sel} units={units} pinned={pinned} svgRef={ps.svgRef} showEvents={ps.showEvents} />
        {pinned.length ? (
          <div className="pinned" style={{ padding: '4px 14px 12px' }}>
            Thin dashed lines = pinned runs:
            {pinned.map((p) => <span key={p.id} className="chip">{p.label}<button className="icon-btn" style={{ width: 18, height: 18, marginLeft: 4 }} aria-label="Unpin" onClick={() => unpinRun(p.id)}><Icon name="x" size={10} /></button></span>)}
          </div>
        ) : null}
      </div>
        </>
      ) : null}
      {ps.tab === 'details' ? (
        <>
      {r.warnings.length ? (
        <div className="warns">{[...new Set(r.warnings)].slice(0, 8).map((w, i) => <div key={i} className="warn-box"><Icon name="warn" size={14} /><span>{w}</span></div>)}</div>
      ) : null}
      <Details r={r} an={an} units={units} sim={sim} opts={opts} />
      {an.multi ? <StageTable an={an} units={units} /> : null}
      <div className="panel">
        <div className="panel-h"><Icon name="chart" size={15} /> Flight events<span className="grow" />
          {an.multi ? (
            <div className="seg" role="radiogroup" aria-label="Stage branch">
              {r.branches.map((_, i) => <button key={i} role="radio" aria-checked={i === evBranch} className={i === evBranch ? 'on' : ''} onClick={() => setEvBranch(i)}>{an.infos[i].name}</button>)}
            </div>
          ) : null}
        </div>
        <Timeline b={evB} units={units} />
      </div>
      {pinned.length ? <Comparison r={r} sim={sim} units={units} /> : null}
        </>
      ) : null}
      {ps.tab === 'data' ? (
        <>
      <div className="panel plot-panel">
        <div className="plot-head">
          <span className="muted small">Samples from the simulation, about every 0.1 s. Choose the stage, then copy or export from <b>Export</b>.</span>
          <span style={{ flex: 1 }} />
          {r.computeMillis ? <span className="muted small tnum sim-ms">simulated in {r.computeMillis} ms</span> : null}
        </div>

            {an.multi ? (
              <div className="plot-controls" style={{ paddingTop: 0 }}>
                <div className="seg" role="radiogroup" aria-label="Stage">
                  {r.branches.map((_, i) => <button key={i} role="radio" aria-checked={i === tblBranch} className={i === tblBranch ? 'on' : ''} onClick={() => setTblBranch(i)}>{an.infos[i].name}</button>)}
                </div>
              </div>
            ) : null}
            <div className="data-table-wrap">
              <table className="data-table tnum">
                <thead><tr>{cols.map((k) => { const v = tb.variables.find((x) => x.key === k); const c = v ? convVar(v.unit, units) : null; return <th key={k} data-tip={varTip(k)} data-tip-title={k === 'time' ? 'Time' : nameOf(k)}>{(k === 'time' ? 'Time' : nameOf(k))}{c?.unit ? ` (${c.unit})` : ''}</th> })}</tr></thead>
                <tbody>
                  {rowIdx.map((i) => (
                    <tr key={i}>{cols.map((k) => { const v = tb.variables.find((x) => x.key === k)!; const c = convVar(v.unit, units); const x = tb.data[k]?.[i]; return <td key={k}>{x === null || x === undefined ? '—' : nf(c.f(x), c.dec)}</td> })}</tr>
                  ))}
                </tbody>
              </table>
            </div>
      </div>
        </>
      ) : null}
    </>
  )
}

function Comparison({ r, sim, units }: { r: SimResults; sim: SimBrief; units: UnitSystem }): ReactNode {
  const pinned = useStore((s) => s.pinned)
  const len = convVar('m', units), vel = convVar('m/s', units)
  const rows: [string, (s: SimResults['summary']) => string][] = [
    ['Apogee', (s) => `${nf(len.f(s.maxAltitude), 1)} ${len.unit}`],
    ['Maximum velocity', (s) => `${nf(vel.f(s.maxVelocity), 1)} ${vel.unit}`],
    ['Launch rod exit velocity', (s) => `${nf(vel.f(s.launchRodVelocity), 1)} ${vel.unit}`],
    ['Flight time', (s) => `${nf(s.flightTime, 1)} s`],
    ['Landing (impact) velocity', (s) => `${nf(vel.f(s.groundHitVelocity), 1)} ${vel.unit}`]
  ]
  return (
    <div className="panel">
      <div className="panel-h">Compare runs</div>
      <table className="cmp tnum">
        <thead><tr><th /><th>{sim.name} (current)</th>{pinned.map((p) => <th key={p.id}>{p.label}</th>)}</tr></thead>
        <tbody>{rows.map(([l, f]) => <tr key={l}><td>{l}</td><td><b>{f(r.summary)}</b></td>{pinned.map((p) => <td key={p.id}>{f(p.summary)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  )
}

// ------------------------------------------------------------------ export menu
function ExportMenu(p: { sim: SimBrief; r: SimResults | undefined; an: Analysis | null; ps: PlotState; opts: Record<string, unknown> | null }): ReactNode {
  const [open, setOpen] = useState(false)
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null)
  const dark = useDark()
  const { sim, r, an, ps } = p
  const disabled = !r || !an

  const info = (): ExportInfo => {
    const st = useStore.getState()
    const cfg = st.configs.find((c) => c.id === sim.configId)
    const motors = (cfg?.motors ?? []).map((m) => `${m.mountName}: ${m.motor}${m.delay !== null && m.delay !== undefined && Number.isFinite(m.delay) ? ` (${m.delay >= 900 ? 'no ejection charge' : nf(m.delay, 1) + ' s delay'})` : ''}`)
    const sm = st.rocket?.summary
    return {
      rocketName: st.rocket?.tree.name ?? st.doc?.name ?? 'Rocket', simName: sim.name, configName: sim.configName, motors, options: p.opts, units: st.units, results: r!, analysis: an!,
      staticStability: sm && sm.configId === sim.configId && sm.hasMotors ? sm.stabilityCalibers : null
    }
  }
  const ensurePlot = async (): Promise<SVGSVGElement | null> => {
    if (ps.tab !== 'flight') { ps.setTab('flight'); await new Promise((res) => setTimeout(res, 350)) }
    return ps.svgRef.current
  }
  const chartPng = async (): Promise<string> => {
    const svg = await ensurePlot()
    if (!svg) throw new Error('The plot is not visible.')
    const x = info()
    const sel = ps.keys.filter((k) => r!.branches[0].variables.some((v) => v.key === k))
    return svgToPng(svg, 2, { title: `${x.rocketName} – ${sim.name}`, legend: legendItems(r!.branches, an!.infos, ps.hidden, sel, x.units, dark) })
  }
  const table = (): ReturnType<typeof dataTable> => {
    const sel = ps.keys.filter((k) => r!.branches[0].variables.some((v) => v.key === k))
    return dataTable(r!, an!, sel, ps.hidden, useStore.getState().units)
  }
  const act = (label: string, fn: () => Promise<string | null | void>): (() => void) => () => {
    setOpen(false)
    void (async () => {
      try { const msg = await fn(); if (msg) toast(msg, 'success') } catch (e) { toast(`${label} failed: ${(e as Error).message ?? e}`, 'error') }
    })()
  }
  const copy = (c: { text?: string; imageDataUrl?: string }): Promise<void> => window.oprocket.clipboard.write(c)
  const fname = (suffix: string): string => `${sim.name}${suffix ? ' - ' + suffix : ''}`

  const items: { title: string; items: { id: string; icon: string; label: string; hint?: string; run: () => void }[] }[] = [
    {
      title: 'Data', items: [
        { id: 'csv-all', icon: 'download', label: 'Save CSV – all variables…', hint: 'every variable', run: act('Export', async () => { await exportCsv(sim.id) }) },
        { id: 'csv-plot', icon: 'download', label: 'Save CSV – plotted variables…', hint: 'as charted', run: act('Export', async () => { const p0 = await window.oprocket.files.saveText(fname('plotted data'), 'csv', 'CSV', csv(table())); return p0 ? 'Chart data saved as CSV' : null }) },
        { id: 'copy-data', icon: 'copy', label: 'Copy data table', hint: 'tab-separated', run: act('Copy', async () => { const t = table(); await copy({ text: tsv(t) }); return `Copied ${t.rows.length} rows – paste into Excel or Sheets` }) }
      ]
    },
    {
      title: 'Summary', items: [
        { id: 'copy-text', icon: 'copy', label: 'Copy summary as text', hint: 'inputs + results', run: act('Copy', async () => { await copy({ text: summaryText(info()) }); return 'Summary copied to the clipboard' }) },
        { id: 'copy-results', icon: 'table', label: 'Copy results table', hint: 'tab-separated', run: act('Copy', async () => { await copy({ text: resultsTsv(info()) }); return 'Results table copied – paste into Excel or Sheets' }) },
        { id: 'save-json', icon: 'file', label: 'Save summary as JSON…', run: act('Export', async () => { const p0 = await window.oprocket.files.saveText(fname('summary'), 'json', 'JSON', summaryJson(info())); return p0 ? 'Summary saved as JSON' : null }) }
      ]
    },
    {
      title: 'Chart', items: [
        { id: 'save-png', icon: 'image', label: 'Save chart as PNG…', run: act('Export', async () => { const url = await chartPng(); const p0 = await window.oprocket.files.savePng(fname('chart'), url); return p0 ? 'Chart saved as PNG' : null }) },
        { id: 'copy-png', icon: 'image', label: 'Copy chart image', hint: 'to clipboard', run: act('Copy', async () => { await copy({ imageDataUrl: await chartPng() }); return 'Chart image copied to the clipboard' }) }
      ]
    }
  ]

  return (
    <>
      <button ref={setAnchor} className="btn export-btn" disabled={disabled} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        data-tip={disabled ? 'Run the simulation first, then export its data, summary or chart.' : 'Save or copy the data, a summary, or the chart.'} data-tip-title="Export">
        <Icon name="download" size={14} /> Export <Icon name="chevD" size={11} />
      </button>
      {open && anchor ? (
        <Popover anchor={anchor} onClose={() => setOpen(false)} align="right" label="Export" width={300} className="export-menu">
          {items.map((g) => (
            <div key={g.title} className="menu-group">
              <div className="menu-title">{g.title}</div>
              {g.items.map((it) => (
                <button key={it.id} role="menuitem" className="menu-item" data-export={it.id} onClick={it.run}>
                  <Icon name={it.icon} size={15} /><span>{it.label}</span>{it.hint ? <em>{it.hint}</em> : null}
                </button>
              ))}
            </div>
          ))}
        </Popover>
      ) : null}
    </>
  )
}

// ------------------------------------------------------------------ tab
export function SimulateTab(): ReactNode {
  const sims = useStore((s) => s.sims)
  const selectedSimId = useStore((s) => s.selectedSimId)
  const configs = useStore((s) => s.configs)
  const results = useStore((s) => s.results)
  const running = useStore((s) => s.running)
  const units = useStore((s) => s.units)
  const [tab, setTab] = useState<SimPane>('flight')
  const view: 'plot' | 'table' = tab === 'data' ? 'table' : 'plot'
  const setView = (v: 'plot' | 'table'): void => setTab(v === 'plot' ? 'flight' : 'data')
  const [keys, setKeys] = useState<string[]>(['altitude', 'vertical_velocity'])
  const [hidden, setHidden] = useState<Set<number>>(new Set())
  const [showEvents, setShowEvents] = useState(true)
  const svgRef = useRef<SVGSVGElement>(null)
  const sim = sims.find((s) => s.id === selectedSimId) ?? sims[0] ?? null
  const len = convVar('m', units)

  useEffect(() => { if (sim && !results[sim.id]) void loadSimResults(sim.id) }, [sim?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!selectedSimId && sims[0]) selectSim(sims[0].id) }, [selectedSimId, sims])

  const r = sim ? results[sim.id] : undefined
  const an = useMemo(() => (r ? analyse(r) : null), [r])
  useEffect(() => { setHidden(new Set()) }, [sim?.id, r?.branches.length])
  const optSt = useSimOptions(sim ?? ({ id: '' } as SimBrief))
  const summaryText0 = optSt.opts ? `${formatQty(units, 'length-m', Number(optSt.opts['launchRodLength']))} rod · ${formatQty(units, 'velocity', Number(optSt.opts['windSpeedAverage']), { dec: 1 })} wind · ${formatQty(units, 'length-m', Number(optSt.opts['launchAltitude']))} elevation` : ''
  const busy = sim ? !!running[sim.id] : false
  const configOptions = useMemo(() => configs.map((c) => c.id), [configs])
  const ps: PlotState = { tab, setTab, view, setView, keys, setKeys, hidden, setHidden, showEvents, setShowEvents, svgRef }

  return (
    <div className="split simulate">
      <aside className="pane" aria-label="Simulations">
        <div className="pane-h"><h2>Simulations</h2><span className="grow" />
          <button className="btn small" onClick={() => void createSim()}><Icon name="plus" size={13} /> New</button></div>
        <div className="pane-scroll" style={{ padding: '0 6px 12px' }}>
          {sims.map((s) => (
            <button key={s.id} className={'sim-item' + (s.id === sim?.id ? ' sel' : '')} onClick={() => selectSim(s.id)}
              onContextMenu={(e) => { selectSim(s.id); showContextMenu(e, [
                { label: 'Run simulation', icon: 'play', onClick: () => void runSim(s.id) },
                { label: 'Duplicate', icon: 'dup', onClick: () => void createSim({ copyOf: s.id }) },
                { separator: true },
                { label: 'Delete simulation', icon: 'trash', danger: true, onClick: () => void deleteSim(s.id) }
              ]) }} aria-pressed={s.id === sim?.id}>
              <span className={'status-dot ' + (running[s.id] ? 'stale' : statusDot(s.status))} />
              <b>{s.name}</b>
              <span className="ap tnum">{s.summary && s.status !== 'NOT_SIMULATED' ? `${nf(len.f(s.summary.maxAltitude), 0)} ${len.unit}` : '—'}</span>
              <span className="sub tnum">{s.configName || 'No motor'}{s.summary && s.status !== 'NOT_SIMULATED' ? ` · ${nf(s.summary.flightTime, 0)} s flight` : ''}</span>
            </button>
          ))}
          {sims.length === 0 ? <p className="muted pad">No simulations yet. Create one to see how high this rocket flies.</p> : null}
        </div>
      </aside>
      <main className="sim-main">
        {!sim ? (
          <div className="empty-state"><Icon name="chart" size={30} /><h3>Fly it before you build it</h3><p>Create a simulation to see altitude, speed, stability and landing for this design.</p>
            <button className="btn primary" onClick={() => void createSim()}><Icon name="plus" size={14} /> New simulation</button></div>
        ) : (
          <div className="sim-wrap">
            <div className="sim-title">
              <TextField bare label="Name" value={sim.name} onCommit={(v) => void updateSim(sim.id, { name: v })} />
              <span className="muted small row"><span className={'status-dot ' + statusDot(sim.status)} />{statusText(sim.status)}</span>
              <span className="grow" />
              <label className="row small muted" data-tip="Which motor configuration of the rocket this simulation flies." data-tip-title="Motor configuration">Motors
                <div className="selwrap" style={{ width: 170 }}>
                  <select className="fsel" value={sim.configId} onChange={(e) => void updateSim(sim.id, { configId: e.target.value })} aria-label="Flight configuration">
                    {configOptions.map((id) => <option key={id} value={id}>{configs.find((c) => c.id === id)?.name ?? id}</option>)}
                  </select><Icon name="chevD" size={12} className="selchev" />
                </div>
              </label>
              <button className="icon-btn" title="Duplicate simulation" aria-label="Duplicate simulation" onClick={() => void createSim({ copyOf: sim.id })}><Icon name="dup" /></button>
              <ExportMenu sim={sim} r={r} an={an} ps={ps} opts={optSt.opts} />
              <button className="btn primary run-btn" disabled={busy} onClick={() => void runSim(sim.id)}>
                {busy ? <><span className="spinner" /> Simulating…</> : <><Icon name="play" size={14} /> Run simulation</>}
              </button>
            </div>
            <div className="sim-tabs" role="tablist" aria-label="Simulation sections">
              {([['flight', 'Flight'], ['details', 'Details'], ['data', 'Data'], ['visualizer', 'Visualizer'], ['conditions', 'Launch conditions']] as const).map(([id, label]) => (
                <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label}</button>
              ))}
              <span className="grow" />
              {tab !== 'conditions' ? <button className="sim-cond-sum tnum" onClick={() => setTab('conditions')} data-tip="Change the launch rod, wind, site and atmosphere." data-tip-title="Launch conditions">{summaryText0}</button> : null}
            </div>
            {tab === 'conditions' ? (
              <div className="panel"><OptionsForm key={sim.id} sim={sim} st={optSt} /></div>
            ) : tab === 'visualizer' ? (
              <Visualizer sim={sim} r={r} busy={busy} onRun={() => void runSim(sim.id)} />
            ) : r && an ? <Results sim={sim} r={r} an={an} ps={ps} opts={optSt.opts} /> : busy ? (
              <div className="empty-state panel"><span className="spinner dark" /><h3>Running OpenRocket’s flight simulator…</h3></div>
            ) : (
              <div className="empty-state panel"><Icon name="play" size={26} /><h3>No results yet</h3><p>Check the <button className="linkbtn" onClick={() => setTab('conditions')}>launch conditions</button>, then press <b>Run simulation</b>.</p></div>
            )}
          </div>
        )}
      </main>
    </div>
  )
}
