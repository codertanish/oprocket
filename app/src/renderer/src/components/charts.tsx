import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { FlightBranch } from '@shared/types'
import type { PinnedRun } from '@/store'
import { convVar, nf, NICE } from '@/lib/vars'
import type { UnitSystem } from '@/lib/units'
import { eventShort, eventTip, EVENT, varTip } from '@/lib/simGlossary'
import { fin, type BranchInfo } from '@/lib/simDerive'

export function niceTicks(min: number, max: number, count = 5): { ticks: number[]; min: number; max: number } {
  if (!isFinite(min) || !isFinite(max)) return { ticks: [0, 1], min: 0, max: 1 }
  if (min === max) { max = min + 1; if (min !== 0) min = min - Math.abs(min) * 0.1 }
  const span = max - min
  const raw = span / Math.max(1, count)
  const pow = Math.pow(10, Math.floor(Math.log10(raw)))
  const f = raw / pow
  const step = (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * pow
  const lo = Math.floor(min / step) * step
  const hi = Math.ceil(max / step) * step
  const ticks: number[] = []
  for (let v = lo; v <= hi + step * 0.001; v += step) ticks.push(Number(v.toPrecision(12)))
  return { ticks, min: lo, max: hi }
}

export const SERIES_COLORS = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s5)', 'var(--s6)', 'var(--s7)', 'var(--s8)']
export const EVENT_MAJOR = new Set(['LIFTOFF', 'BURNOUT', 'APOGEE', 'RECOVERY_DEVICE_DEPLOYMENT', 'GROUND_HIT', 'STAGE_SEPARATION'])

/** Events that get a marker on the plot (the timeline lists them all). Others (ignition, ejection, lift-off…) would only add clutter. */
const PLOT_EVENTS = new Set(['LAUNCHROD', 'BURNOUT', 'STAGE_SEPARATION', 'APOGEE', 'RECOVERY_DEVICE_DEPLOYMENT', 'GROUND_HIT', 'TUMBLE'])

// ------------------------------------------------------------------ line styles: stage = colour family + dash pattern, variable = shade
export interface LineStyle { color: string; dash?: string; cap: 'butt' | 'round'; width: number }
const DASHES: { dash?: string; cap: 'butt' | 'round'; name: string }[] = [
  { cap: 'butt', name: 'solid' }, { dash: '9 5', cap: 'butt', name: 'dashed' }, { dash: '0.1 5.4', cap: 'round', name: 'dotted' }, { dash: '12 4 0.1 4', cap: 'round', name: 'dash-dot' }
]
const HUES = [212, 18, 160, 282, 46, 335]
export const dashName = (bi: number): string => DASHES[bi % DASHES.length].name

export function lineStyle(multi: boolean, bi: number, vi: number, nVars: number, dark: boolean): LineStyle {
  const d = DASHES[bi % DASHES.length]
  if (!multi) return { color: SERIES_COLORS[vi % 8], cap: 'round', width: 2 }
  const t = nVars <= 1 ? 0.3 : vi / (nVars - 1)
  const l = dark ? 76 - t * 30 : 30 + t * 38
  return { color: `hsl(${HUES[bi % HUES.length]} ${dark ? 82 : 76}% ${l.toFixed(0)}%)`, dash: d.dash, cap: d.cap, width: d.cap === 'round' && d.dash ? 2.6 : 2.1 }
}

export function useDark(): boolean {
  const [dark, setDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const f = (): void => setDark(mq.matches)
    mq.addEventListener('change', f)
    return () => mq.removeEventListener('change', f)
  }, [])
  return dark
}

function LineSample({ st, w = 40 }: { st: LineStyle; w?: number }): ReactNode {
  return (
    <svg className="line-sample" width={w} height={10} viewBox={`0 0 ${w} 10`} aria-hidden="true">
      <line x1={3} x2={w - 3} y1={5} y2={5} stroke={st.color} strokeWidth={st.width} strokeDasharray={st.dash} strokeLinecap={st.cap} />
    </svg>
  )
}

interface PlotVar { key: string; name: string; unit: string; dec: number; f: (v: number) => number; tip: string }
function plotVars(branches: FlightBranch[], keys: string[], units: UnitSystem): PlotVar[] {
  const b0 = branches[0]
  if (!b0) return []
  return keys.map((k) => b0.variables.find((v) => v.key === k)).filter((v): v is NonNullable<typeof v> => !!v && !!b0.data[v.key]).map((v) => {
    const c = convVar(v.unit, units)
    return { key: v.key, name: NICE[v.key] ?? v.name, unit: c.unit, dec: c.dec, f: c.f, tip: varTip(v.key) }
  })
}

// ------------------------------------------------------------------ key (legend)
export function PlotKey(p: {
  branches: FlightBranch[]
  infos: BranchInfo[]
  keys: string[]
  hidden: Set<number>
  onToggle: (bi: number) => void
  units: UnitSystem
}): ReactNode {
  const dark = useDark()
  const vars = plotVars(p.branches, p.keys, p.units)
  const multi = p.branches.length > 1
  if (!vars.length) return null
  if (!multi) {
    return (
      <div className="plot-key single" role="group" aria-label="Plot key">
        {vars.map((v, vi) => (
          <span key={v.key} className="pk-item" data-tip={v.tip} data-tip-title={v.name}>
            <LineSample st={lineStyle(false, 0, vi, vars.length, dark)} /> {v.name}{v.unit ? <em>({v.unit})</em> : null}
          </span>
        ))}
      </div>
    )
  }
  return (
    <div className="plot-key" role="group" aria-label="Plot key">
      <table className="pk-table">
        <thead>
          <tr>
            <th scope="col" className="pk-corner">Key <span>stage = line style &amp; colour · variable = shade</span></th>
            {vars.map((v) => <th key={v.key} scope="col" data-tip={v.tip} data-tip-title={v.name}>{v.name}{v.unit ? <em>({v.unit})</em> : null}</th>)}
          </tr>
        </thead>
        <tbody>
          {p.branches.map((_, bi) => {
            const off = p.hidden.has(bi)
            const info = p.infos[bi]
            const visibleCount = p.branches.length - p.hidden.size
            return (
              <tr key={bi} className={off ? 'off' : ''}>
                <th scope="row">
                  <label data-tip={off ? `Show “${info.name}” on the plot.` : `Hide “${info.name}” from the plot.${visibleCount <= 1 ? '\n(At least one stage stays visible.)' : ''}`} data-tip-title={info.name}>
                    <input type="checkbox" checked={!off} disabled={!off && visibleCount <= 1} onChange={() => p.onToggle(bi)} aria-label={`Show ${info.name}`} />
                    <LineSample st={lineStyle(true, bi, 0, 1, dark)} w={34} />
                    <span className="pk-name">{info.name}</span>
                  </label>
                </th>
                {vars.map((v, vi) => <td key={v.key}><LineSample st={lineStyle(true, bi, vi, vars.length, dark)} /></td>)}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

// ------------------------------------------------------------------ plot
interface Axis { unit: string; names: string[]; min: number; max: number; ticks: number[]; side: 'l' | 'r' }
interface Ser { bi: number; vi: number; v: PlotVar; t: number[]; vals: number[] }
interface Placed { type: string; label: string; tip: string; time: number; px: number; row: number; flip: boolean; bi: number }

const ellipsize = (s: string, n: number): string => (s.length > n ? s.slice(0, Math.max(1, n - 1)) + '…' : s)

export function FlightPlot(p: {
  branches: FlightBranch[]
  infos: BranchInfo[]
  hidden: Set<number>
  keys: string[]
  units: UnitSystem
  pinned: PinnedRun[]
  svgRef: RefObject<SVGSVGElement | null>
  showEvents?: boolean
  height?: number
}): ReactNode {
  const wrap = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(900)
  const [hoverT, setHoverT] = useState<number | null>(null)
  const dark = useDark()
  const H = p.height ?? 380
  const showEvents = p.showEvents !== false
  const multi = p.branches.length > 1
  useLayoutEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(Math.max(320, el.clientWidth - 16)))
    ro.observe(el)
    setW(Math.max(320, el.clientWidth - 16))
    return () => ro.disconnect()
  }, [])

  const vars = useMemo(() => plotVars(p.branches, p.keys, p.units), [p.branches, p.keys, p.units])
  const visible = useMemo(() => p.branches.map((_, i) => i).filter((i) => !p.hidden.has(i)), [p.branches, p.hidden])

  const model = useMemo(() => {
    const series: Ser[] = []
    for (const bi of visible) {
      const b = p.branches[bi]
      const time = b.data['time'] ?? []
      const st = p.infos[bi]?.start ?? 0
      vars.forEach((v, vi) => {
        const raw = b.data[v.key]
        if (!raw) return
        const t: number[] = [], vals: number[] = []
        for (let i = st; i < time.length; i++) { t.push(time[i]); const x = fin(raw[i]); vals.push(Number.isFinite(x) ? v.f(x) : NaN) }
        series.push({ bi, vi, v, t, vals })
      })
    }
    const unitList = [...new Set(vars.map((v) => v.unit))]
    const normalized = unitList.length > 2
    const range = (ss: Ser[]): { lo: number; hi: number } => {
      let lo = Infinity, hi = -Infinity
      for (const s of ss) for (const x of s.vals) if (x === x) { if (x < lo) lo = x; if (x > hi) hi = x }
      return lo === Infinity ? { lo: 0, hi: 1 } : { lo, hi }
    }
    const axes: Axis[] = []
    const scale = new Map<string, { lo: number; hi: number }>()
    if (!normalized) {
      unitList.forEach((u, ai) => {
        const ss = series.filter((s) => s.v.unit === u)
        let { lo, hi } = range(ss)
        if (lo > 0 && lo < hi * 0.5) lo = 0
        if (hi < 0 && hi > lo * 0.5) hi = 0
        const t = niceTicks(lo, hi, 5)
        axes.push({ unit: u, names: [...new Set(ss.map((s) => s.v.name))], min: t.min, max: t.max, ticks: t.ticks, side: ai === 0 ? 'l' : 'r' })
        for (const s of ss) scale.set(s.v.key, { lo: t.min, hi: t.max })
      })
    } else {
      for (const v of vars) {
        const { lo, hi } = range(series.filter((s) => s.v.key === v.key))
        scale.set(v.key, { lo, hi: hi === lo ? lo + 1 : hi })
      }
    }
    let tmax = 0.001
    for (const s of series) if (s.t.length) tmax = Math.max(tmax, s.t[s.t.length - 1])
    return { series, axes, normalized, scale, tmax }
  }, [p.branches, p.infos, visible, vars])

  const left = model.normalized ? 16 : 62
  const right = !model.normalized && model.axes.length > 1 ? 62 : 18
  const iw = w - left - right
  const tt = niceTicks(0, model.tmax, Math.max(3, Math.floor(iw / 90)))
  const x = (t: number): number => left + (t / tt.max) * iw

  // event markers
  const placedEvents = useMemo(() => {
    if (!showEvents) return { items: [] as Placed[], rows: 0 }
    const cand: Omit<Placed, 'px' | 'row' | 'flip'>[] = []
    for (const bi of visible) {
      for (const e of p.branches[bi].events) {
        if (!PLOT_EVENTS.has(e.type) || e.time <= 1e-6 || e.time > model.tmax + 1e-6) continue
        if (cand.some((c) => c.type === e.type && Math.abs(c.time - e.time) < 0.05)) continue
        const base = eventShort(e.type, e.label)
        cand.push({ type: e.type, time: e.time, bi, label: bi > 0 && multi ? `${base} · ${p.infos[bi].short}` : base, tip: eventTip(e.type) ?? e.label })
      }
    }
    cand.sort((a, b) => a.time - b.time)
    const rowsEnd: number[] = []
    const items: Placed[] = []
    for (const c of cand) {
      const px = left + (c.time / tt.max) * iw
      const wLab = c.label.length * 5.6 + 8
      const flip = px + wLab > left + iw + right - 4
      const a = flip ? px - wLab : px, b = flip ? px : px + wLab
      let row = 0
      while (row < 3 && rowsEnd[row] !== undefined && a < rowsEnd[row] + 4) row++
      if (row >= 3) { items.push({ ...c, px, row: -1, flip }); continue }
      rowsEnd[row] = b
      items.push({ ...c, px, row, flip })
    }
    return { items, rows: Math.max(1, rowsEnd.length) }
  }, [showEvents, visible, p.branches, p.infos, model.tmax, left, iw, right, tt.max, multi])

  const titleBand = 20
  const top = titleBand + (showEvents ? placedEvents.rows * 13 + 6 : 6)
  const bottom = 36
  const ih = H - top - bottom
  const yOf = (key: string, v: number): number => {
    const s = model.scale.get(key) ?? { lo: 0, hi: 1 }
    return top + ih - ((v - s.lo) / (s.hi - s.lo || 1)) * ih
  }

  const geometry = useMemo(() => model.series.map((s) => {
    let d = '', pen = false
    for (let i = 0; i < s.t.length; i++) {
      const v = s.vals[i]
      if (v !== v) { pen = false; continue }
      d += (pen ? 'L' : 'M') + x(s.t[i]).toFixed(1) + ' ' + yOf(s.v.key, v).toFixed(1)
      pen = true
    }
    return d
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [model, w, top, ih, left, iw, tt.max])

  const idxAt = (time: number[], t: number): number => {
    let lo = 0, hi = time.length - 1
    while (lo < hi) { const mid = (lo + hi) >> 1; if (time[mid] < t) lo = mid + 1; else hi = mid }
    if (lo > 0 && Math.abs(time[lo - 1] - t) < Math.abs(time[lo] - t)) lo--
    return lo
  }
  const onMove = (e: React.PointerEvent<SVGSVGElement>): void => {
    const r = e.currentTarget.getBoundingClientRect()
    const px = e.clientX - r.left
    const py = e.clientY - r.top
    if (px < left || px > w - right || py < top - 4 || py > top + ih + 4) { setHoverT(null); return }
    setHoverT(((px - left) / iw) * tt.max)
  }

  // hover read-out: per series the sample nearest the hovered time (only while that stage is still flying)
  const readout = useMemo(() => {
    if (hoverT === null) return null
    const cells = new Map<string, { v: number; t: number } | null>()
    let tShown = hoverT
    let best = Infinity
    for (const s of model.series) {
      if (!s.t.length) continue
      const i = idxAt(s.t, hoverT)
      const within = hoverT >= s.t[0] && hoverT <= s.t[s.t.length - 1] + 1e-9
      cells.set(s.bi + ':' + s.v.key, within && s.vals[i] === s.vals[i] ? { v: s.vals[i], t: s.t[i] } : null)
      if (within && Math.abs(s.t[i] - hoverT) < best) { best = Math.abs(s.t[i] - hoverT); tShown = s.t[i] }
    }
    const nearEv = placedEvents.items.find((e) => Math.abs(x(e.time) - x(hoverT)) < 7)
    return { cells, t: tShown, ev: nearEv }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hoverT, model, placedEvents, w])

  const hx = readout ? x(readout.t) : 0
  const styleOf = (s: Ser): LineStyle => lineStyle(multi, s.bi, s.vi, vars.length, dark)
  const axisColor = (a: Axis): { fill: string } | undefined => {
    if (multi) return undefined
    const ss = model.series.filter((s) => s.v.unit === a.unit)
    return ss.length === 1 ? { fill: styleOf(ss[0]).color } : undefined
  }
  const drawOrder = [...model.series.keys()].reverse() // main stage on top

  return (
    <div className="plot-wrap" ref={wrap} style={{ position: 'relative' }}>
      <svg ref={p.svgRef} className="plot-svg" width={w} height={H} viewBox={`0 0 ${w} ${H}`} onPointerMove={onMove} onPointerLeave={() => setHoverT(null)} role="img" aria-label="Flight data plot">
        <rect width={w} height={H} fill="var(--surface)" className="plot-bg" />
        {/* time grid */}
        {tt.ticks.map((t) => (
          <g key={t}>
            <line className="grid" x1={x(t)} x2={x(t)} y1={top} y2={top + ih} />
            <text x={x(t)} y={top + ih + 17} textAnchor="middle" className="tnum">{nf(t, 1)}</text>
          </g>
        ))}
        <line className="axis" x1={left} x2={left + iw} y1={top + ih} y2={top + ih} />
        <text x={left + iw} y={H - 6} textAnchor="end" className="ax-title">Time since launch (s)</text>
        {/* value axes */}
        {!model.normalized ? model.axes.map((a) => (
          <g key={a.unit}>
            {a.side === 'l' ? a.ticks.map((tv) => <line key={tv} className="grid" x1={left} x2={left + iw} y1={yOf2(a, tv, top, ih)} y2={yOf2(a, tv, top, ih)} />) : null}
            {a.ticks.map((tv) => (
              <text key={tv} x={a.side === 'l' ? left - 8 : left + iw + 8} y={yOf2(a, tv, top, ih) + 4} textAnchor={a.side === 'l' ? 'end' : 'start'} className="tnum">{nf(tv, 2)}</text>
            ))}
            <text x={a.side === 'l' ? 6 : w - 6} y={13} textAnchor={a.side === 'l' ? 'start' : 'end'} className="ax-title" style={axisColor(a)}>
              {ellipsize(a.names.join(', '), Math.floor((w / 2 - 20) / 6))}{a.unit ? ` (${a.unit})` : ''}
            </text>
          </g>
        )) : (
          <>
            {[0, 0.25, 0.5, 0.75, 1].map((f) => <line key={f} className="grid" x1={left} x2={left + iw} y1={top + ih - f * ih} y2={top + ih - f * ih} />)}
            <text x={6} y={13} className="ax-title">Each line is scaled to its own range (hover for real values)</text>
          </>
        )}
        {/* events */}
        {showEvents ? placedEvents.items.map((e) => (
          <g key={e.type + e.time} className="ev-g">
            <line className="ev" x1={e.px} x2={e.px} y1={e.row < 0 ? top : titleBand + e.row * 13 + 8} y2={top + ih} style={e.bi > 0 ? { stroke: lineStyle(true, e.bi, 0, 1, dark).color, opacity: 0.8 } : undefined} />
            {e.row >= 0 ? (
              <text className="ev-l" x={e.flip ? e.px - 3 : e.px + 3} textAnchor={e.flip ? 'end' : 'start'} y={titleBand + e.row * 13 + 15}
                data-tip={e.tip} data-tip-title={(EVENT[e.type]?.label ?? e.label) + ` · ${nf(e.time, 2)} s`}>{e.label}</text>
            ) : <line className="ev-hit" x1={e.px} x2={e.px} y1={top} y2={top + ih} data-tip={e.tip} data-tip-title={(EVENT[e.type]?.label ?? e.label) + ` · ${nf(e.time, 2)} s`} />}
          </g>
        )) : null}
        {/* pinned runs (thin, faded) */}
        {p.pinned.map((pin, pi) => vars.map((v, vi) => {
          const arr = pin.data[v.key]
          if (!arr || !model.scale.has(v.key)) return null
          let d = '', pen = false
          for (let i = 0; i < pin.time.length; i++) {
            const val = fin(arr[i])
            if (!Number.isFinite(val)) { pen = false; continue }
            d += (pen ? 'L' : 'M') + x(pin.time[i]).toFixed(1) + ' ' + yOf(v.key, v.f(val)).toFixed(1); pen = true
          }
          return <path key={pin.id + v.key} d={d} fill="none" stroke={lineStyle(multi, 0, vi, vars.length, dark).color} strokeWidth={1.2} strokeDasharray={`${3 + pi * 2} 3`} opacity={0.55} />
        }))}
        {/* series */}
        {drawOrder.map((si) => {
          const s = model.series[si], st = styleOf(s)
          return <path key={s.bi + s.v.key} className="series" data-branch={s.bi} data-var={s.v.key} d={geometry[si]} fill="none" stroke={st.color} strokeWidth={st.width} strokeDasharray={st.dash} strokeLinejoin="round" strokeLinecap={st.cap} />
        })}
        {readout ? (
          <g>
            <line className="cross" x1={hx} x2={hx} y1={top} y2={top + ih} />
            {model.series.map((s) => {
              const c = readout.cells.get(s.bi + ':' + s.v.key)
              return c ? <circle key={s.bi + s.v.key} cx={x(c.t)} cy={yOf(s.v.key, c.v)} r={3.6} fill={styleOf(s).color} stroke="var(--surface)" strokeWidth={1.5} /> : null
            })}
          </g>
        ) : null}
      </svg>
      {readout ? (
        <div className="plot-tip tnum" style={hx > w * 0.58 ? { right: w - hx + 16 + 8, top: top + 4 } : { left: hx + 16 + 8, top: top + 4 }}>
          <div className="t">t = {nf(readout.t, 2)} s{readout.ev ? <span className="ev-name"> · {EVENT[readout.ev.type]?.label ?? readout.ev.label}</span> : null}</div>
          <table>
            {multi ? <thead><tr><th />{visible.map((bi) => <th key={bi}>{p.infos[bi].short}</th>)}</tr></thead> : null}
            <tbody>
              {vars.map((v, vi) => (
                <tr key={v.key}>
                  <td className="nm">{!multi ? <LineSample st={lineStyle(false, 0, vi, vars.length, dark)} w={22} /> : null}{v.name}</td>
                  {visible.map((bi) => {
                    const c = readout.cells.get(bi + ':' + v.key)
                    return (
                      <td key={bi} className="val">
                        {multi ? <LineSample st={lineStyle(true, bi, vi, vars.length, dark)} w={20} /> : null}
                        {c ? <b>{nf(c.v, v.dec)}</b> : <b className="na">—</b>}<em>{c ? v.unit : ''}</em>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {model.series.length === 0 ? <div className="plot-empty">Pick one or more variables above.</div> : null}
    </div>
  )
}

const yOf2 = (a: Axis, tv: number, top: number, ih: number): number => top + ih - ((tv - a.min) / (a.max - a.min || 1)) * ih

/** Thrust curve with a light axis frame. */
export function ThrustCurve({ time: timeIn, thrust: thrustIn, units }: { time: number[]; thrust: number[]; units: UnitSystem }): ReactNode {
  const time = timeIn.map((v) => (Number.isFinite(v) ? v : 0)) // the engine sends null for NaN
  const thrust = thrustIn.map((v) => (Number.isFinite(v) ? v : 0))
  const W = 340, H = 200, l = 40, r = 12, t = 22, b = 30
  const tx = niceTicks(0, Math.max(...time, 0.01), 4)
  const fconv = convVar('N', units)
  const vals = thrust.map(fconv.f)
  const ty = niceTicks(0, Math.max(...vals, 0.01), 4)
  const X = (v: number): number => l + (v / tx.max) * (W - l - r)
  const Y = (v: number): number => t + (H - t - b) - (v / ty.max) * (H - t - b)
  const line = time.map((tm, i) => `${i ? 'L' : 'M'}${X(tm).toFixed(1)} ${Y(vals[i]).toFixed(1)}`).join('')
  const area = line + `L${X(time[time.length - 1])} ${Y(0)}L${X(time[0])} ${Y(0)}Z`
  return (
    <svg className="curve plot-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Thrust curve">
      {ty.ticks.map((v) => (<g key={v}><line className="grid" x1={l} x2={W - r} y1={Y(v)} y2={Y(v)} /><text x={l - 6} y={Y(v) + 4} textAnchor="end" className="tnum">{nf(v, 1)}</text></g>))}
      {tx.ticks.map((v) => <text key={v} x={X(v)} y={H - 14} textAnchor="middle" className="tnum">{nf(v, 1)}</text>)}
      <text x={W - r} y={H - 2} textAnchor="end" className="ax-title">time (s)</text>
      <text x={l - 32} y={11} textAnchor="start" className="ax-title">thrust ({fconv.unit})</text>
      <path d={area} fill="var(--accent)" opacity={0.14} />
      <path d={line} fill="none" stroke="var(--accent)" strokeWidth={2} strokeLinejoin="round" />
    </svg>
  )
}

// ------------------------------------------------------------------ PNG export
export interface LegendItem { label: string; color: string; dash?: string; cap: 'butt' | 'round'; width: number }

/** Legend items (one per visible stage × variable) for the exported image, which has no interactive key. */
export function legendItems(branches: FlightBranch[], infos: BranchInfo[], hidden: Set<number>, keys: string[], units: UnitSystem, dark: boolean): LegendItem[] {
  const vars = plotVars(branches, keys, units)
  const multi = branches.length > 1
  const out: LegendItem[] = []
  branches.forEach((_, bi) => {
    if (hidden.has(bi)) return
    vars.forEach((v, vi) => { const st = lineStyle(multi, bi, vi, vars.length, dark); out.push({ label: `${v.name}${v.unit ? ` (${v.unit})` : ''}${multi ? ' – ' + infos[bi].name : ''}`, color: st.color, dash: st.dash, cap: st.cap, width: st.width }) })
  })
  return out
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Serialise an svg element (with resolved theme colours, a title and a key) to a PNG data URL. */
export async function svgToPng(svg: SVGSVGElement, scale = 2, opts?: { title?: string; legend?: LegendItem[] }): Promise<string> {
  const cs = getComputedStyle(document.documentElement)
  const vars = ['--surface', '--ink', '--ink-2', '--ink-3', '--grid', '--line', '--line-strong', '--s1', '--s2', '--s3', '--s4', '--s5', '--s6', '--s7', '--s8', '--accent']
  const defs = vars.map((v) => `${v}:${cs.getPropertyValue(v).trim()}`).join(';')
  const w = svg.width.baseVal.value, h = svg.height.baseVal.value
  const legend = opts?.legend ?? []
  const colW = Math.max(150, Math.min(w / 2, 260))
  const perRow = Math.max(1, Math.floor((w - 24) / colW))
  const legendRows = Math.ceil(legend.length / perRow)
  const headH = opts?.title ? 30 : 0
  const legendH = legend.length ? legendRows * 18 + 14 : 0
  const total = h + headH + legendH
  const clone = svg.cloneNode(true) as SVGSVGElement
  const NS = 'http://www.w3.org/2000/svg'
  const outer = document.createElementNS(NS, 'svg')
  outer.setAttribute('xmlns', NS)
  outer.setAttribute('width', String(w)); outer.setAttribute('height', String(total)); outer.setAttribute('viewBox', `0 0 ${w} ${total}`)
  const style = document.createElementNS(NS, 'style')
  style.textContent = `svg{${defs};font-family:'Inter Variable','Segoe UI',sans-serif}text{font-size:11px;fill:var(--ink-2)}.grid{stroke:var(--grid);stroke-width:1}.axis{stroke:var(--line-strong);stroke-width:1}.ev{stroke:var(--ink-3);stroke-width:1;stroke-dasharray:2 3}.ev-hit{stroke:none}.ev-l{font-size:10.5px;fill:var(--ink-3)}.ax-title{fill:var(--ink-3);font-size:10.5px}.cross{stroke:var(--ink-2)}.ttl{font-size:14px;font-weight:600;fill:var(--ink)}.lg{font-size:11px;fill:var(--ink)}`
  outer.appendChild(style)
  const bg = document.createElementNS(NS, 'rect')
  bg.setAttribute('width', String(w)); bg.setAttribute('height', String(total)); bg.setAttribute('fill', cs.getPropertyValue('--surface').trim() || '#fff')
  outer.appendChild(bg)
  if (opts?.title) {
    const t = document.createElementNS(NS, 'text')
    t.setAttribute('class', 'ttl'); t.setAttribute('x', '14'); t.setAttribute('y', '21'); t.textContent = opts.title
    outer.appendChild(t)
  }
  const g = document.createElementNS(NS, 'g')
  g.setAttribute('transform', `translate(0 ${headH})`)
  while (clone.firstChild) g.appendChild(clone.firstChild)
  outer.appendChild(g)
  if (legend.length) {
    const lg = document.createElementNS(NS, 'g')
    lg.setAttribute('transform', `translate(14 ${headH + h + 6})`)
    lg.innerHTML = legend.map((it, i) => {
      const cx = (i % perRow) * colW, cy = Math.floor(i / perRow) * 18 + 8
      return `<line x1="${cx}" x2="${cx + 30}" y1="${cy}" y2="${cy}" stroke="${it.color}" stroke-width="${it.width}" stroke-linecap="${it.cap}"${it.dash ? ` stroke-dasharray="${it.dash}"` : ''}/><text class="lg" x="${cx + 36}" y="${cy + 4}">${esc(it.label)}</text>`
    }).join('')
    outer.appendChild(lg)
  }
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(outer)], { type: 'image/svg+xml;charset=utf-8' }))
  const img = new Image()
  await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('Could not render the plot')); img.src = url })
  const c = document.createElement('canvas')
  c.width = w * scale; c.height = total * scale
  const ctx = c.getContext('2d')!
  ctx.scale(scale, scale)
  ctx.drawImage(img, 0, 0, w, total)
  URL.revokeObjectURL(url)
  return c.toDataURL('image/png')
}
