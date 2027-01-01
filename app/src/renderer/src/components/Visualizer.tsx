import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { SimBrief, SimResults } from '@shared/types'
import { useStore } from '@/store'
import { rpc } from '@/lib/engine'
import { buildScene3D } from '@/lib/scene3d'
import { flatten } from '@/lib/scene'
import { convVar, nf } from '@/lib/vars'
import { eventLabel, eventTip, varTip } from '@/lib/simGlossary'
import {
  VIZ_VARIABLES, SPEEDS, advance, buildFlightTracks, clampTime, collectStages, gridPlan, isDerivedAt, markerAtOrBefore, groupMarkers, neighbourMarker, planBranches, seriesAt, stageIndexOfComponents,
  stepSize, type BranchTrack, type FlightTracks
} from '@/lib/flightPath'
import { analyseDesign, type DesignInfo } from '@/lib/recoveryDesign'
import { FlightView, type CameraMode, type ViewOptions } from '@/lib/flightScene'
import { Icon } from './Icon'

// ------------------------------------------------------------------ data
const cache = new WeakMap<SimResults, Promise<FlightTracks | null>>()

/** A denser copy of the flight than the Simulate tab keeps (it is thinned to ~1200 points), with only the channels the view needs. */
function loadFlight(simId: string, r: SimResults): Promise<FlightTracks | null> {
  let p = cache.get(r)
  if (!p) {
    const docId = useStore.getState().doc?.docId
    // The design tells the attitude model where each recovery device attaches (OpenRocket itself does not model that).
    const tree = useStore.getState().rocket?.tree
    let design: DesignInfo | null = null
    try { design = tree ? analyseDesign(tree, collectStages(tree)) : null } catch { design = null }
    const own = (): FlightTracks | null => buildFlightTracks(r.branches, design)
    p = (docId ? rpc<SimResults>('sim.results', { docId, simId, maxPoints: 6000, variables: VIZ_VARIABLES }).then((res) => buildFlightTracks(res.branches, design) ?? own()) : Promise.resolve(own()))
      .catch(() => own())
    cache.set(r, p)
  }
  return p
}

type Loaded = { r: SimResults; flight: FlightTracks | null } | null

// ------------------------------------------------------------------ small pieces
const flag = (k: string, d: boolean): boolean => { try { const v = localStorage.getItem(k); return v === null ? d : v === '1' } catch { return d } }
const store = (k: string, v: boolean): void => { try { localStorage.setItem(k, v ? '1' : '0') } catch { /* private mode */ } }

function Glyph({ name }: { name: 'pause' | 'restart' | 'prev' | 'next' | 'play' }): ReactNode {
  const p: Record<string, ReactNode> = {
    pause: <path d="M5 3.5v9M11 3.5v9" strokeWidth="2" />,
    play: <path d="M5 3.2v9.6L12.8 8Z" fill="currentColor" />,
    restart: <><path d="M3.5 8a4.5 4.5 0 1 0 1.5-3.4" /><path d="M3 2.6v3h3" /></>,
    prev: <><path d="M4 3v10" /><path d="M12 3.5 6.5 8l5.5 4.5Z" fill="currentColor" /></>,
    next: <><path d="M12 3v10" /><path d="M4 3.5 9.5 8 4 12.5Z" fill="currentColor" /></>
  }
  return <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{p[name]}</svg>
}

interface ReadRow { key: string; label: string; unit?: string; dec?: number; derived?: 'tilt' }
const READOUT: { title: string; rows: ReadRow[] }[] = [
  { title: 'Flight', rows: [
    { key: 'altitude', label: 'Altitude' }, { key: 'lateral_distance', label: 'Lateral distance' }, { key: 'total_velocity', label: 'Total velocity' },
    { key: 'vertical_velocity', label: 'Vertical velocity' }, { key: 'total_acceleration', label: 'Total acceleration' }, { key: 'mach_number', label: 'Mach number', dec: 3 }
  ] },
  { title: 'Orientation', rows: [
    { key: 'angle_of_attack', label: 'Angle of attack' }, { key: 'vertical_orientation_zenith', label: 'Vertical orientation (zenith)' },
    { key: 'vertical_orientation_zenith', label: 'Tilt from vertical', derived: 'tilt' }, { key: 'lateral_orientation_azimuth', label: 'Lateral orientation (azimuth)' },
    { key: 'roll_rate', label: 'Roll rate' }, { key: 'pitch_rate', label: 'Pitch rate' }, { key: 'yaw_rate', label: 'Yaw rate' }
  ] },
  { title: 'Forces', rows: [
    { key: 'thrust', label: 'Thrust' }, { key: 'drag_force', label: 'Drag force' }, { key: 'stability_margin_calibers', label: 'Stability margin', unit: 'cal', dec: 2 },
    { key: 'mass', label: 'Mass' }, { key: 'wind_velocity', label: 'Wind velocity' }
  ] }
]
const ROW_TIP: Record<string, string> = {
  vertical_orientation_zenith: 'OpenRocket reports the elevation of the rocket’s axis above the horizon here: 90° = pointing straight up, 0° = horizontal.',
  tilt: 'Derived: 90° minus OpenRocket’s “Vertical orientation (zenith)”. 0° = pointing straight up.',
  lateral_distance: 'Horizontal distance from the launch pad (downrange).'
}

/** Readout rows whose value comes from OPRocket's own attitude simulation (not OpenRocket) while the attitude is derived. */
const DERIVED_ROWS = new Set(['vertical_orientation_zenith', 'tilt', 'lateral_orientation_azimuth', 'angle_of_attack', 'roll_rate', 'pitch_rate', 'yaw_rate'])
const SIDE_WORD = { forward: 'forward of the CG (nose up)', aft: 'aft of the CG (nose down)', mid: 'near the CG (settles by physics)' } as const
const DERIVED_WHY = {
  recovery: 'After a recovery device deploys OpenRocket treats the rocket as a point mass and stops computing its attitude (angle of attack and the rates are left empty). OPRocket simulates it here: a rigid body hanging from the device on its shock cord, driven by the tension OpenRocket’s own trajectory implies, aerodynamic force on the body, damping and gravity. The path and velocity stay OpenRocket’s.',
  tumble: 'When the rocket tumbles OpenRocket treats it as a point mass and stops computing its attitude (angle of attack and the rates are left empty). OPRocket simulates it here: a free rigid body in the relative wind with aerodynamic force and damping, started from the last OpenRocket attitude and rates. The path and velocity stay OpenRocket’s.'
} as const

/** What the attitude model assumed: which device, where it attaches, the cord. */
function attachmentText(tr: BranchTrack): string {
  const info = tr.derivedInfo
  if (!info) return ''
  const parts = info.devices.map((d) => {
    const where = d.known ? `${d.anchor} in ${d.mountedIn}` : 'default (the design does not say)'
    const cord = d.cord ? `, cord ${nf(d.cord.length, 2)} m${d.cord.material ? ' ' + d.cord.material.toLowerCase() : ''}` : ', no shock cord (0.5 m assumed)'
    return `${d.name}: attached ${SIDE_WORD[d.side]}, ${nf(Math.abs(d.z), 2)} m ${d.z >= 0 ? 'ahead of' : 'behind'} the CG, ${where}${cord}`
  })
  if (info.tumbleFrom != null) parts.unshift(`Tumbling from ${nf(info.tumbleFrom, 2)} s (free body, no tether)`)
  return parts.join('\n')
}

function Readout({ tr, t, units }: { tr: BranchTrack; t: number; units: 'metric' | 'imperial' }): ReactNode {
  const tt = Math.min(t, tr.t[tr.n - 1])
  const derived = isDerivedAt(tr, tt)
  const why = DERIVED_WHY[tr.derivedKind ?? 'recovery']
  const att = attachmentText(tr)
  return (
    <div className="viz-rows">
      {READOUT.map((g) => {
        const rows = g.rows.filter((r) => tr.series[r.key])
        if (!rows.length) return null
        return (
          <section key={g.title} aria-label={g.title}>
            <h3>{g.title}</h3>
            {rows.map((r) => {
              let v = seriesAt(tr, r.key, tt)
              const c = convVar(tr.units[r.key] ?? '', units)
              let shown: number, unit = r.unit ?? c.unit
              if (r.derived === 'tilt') { shown = Number.isFinite(v) ? ((Math.PI / 2 - v) * 180) / Math.PI : NaN; unit = '°'; v = shown } else shown = c.f(v)
              const dec = r.dec ?? c.dec
              const id = r.derived ?? r.key
              const isModel = derived && DERIVED_ROWS.has(id)
              const tip = isModel ? `${ROW_TIP[id] ?? varTip(r.key)}\nDerived by OPRocket’s attitude simulation, not output by OpenRocket. ${why}${att ? '\n' + att : ''}` : ROW_TIP[id] ?? varTip(r.key)
              return (
                <div key={id} className={'vr' + (isModel ? ' derived' : '')} data-readout={id} data-derived={isModel ? 'true' : undefined} data-tip={tip} data-tip-title={isModel ? `${r.label} (derived)` : r.label} tabIndex={0}>
                  <span className="k">{r.label}</span>
                  <b className="v tnum">{isModel ? <em className="vr-d">derived</em> : null}{nf(shown, dec)}{unit ? <i>{unit}</i> : null}</b>
                </div>
              )
            })}
          </section>
        )
      })}
    </div>
  )
}

// ------------------------------------------------------------------ the stage (3D view + transport)
interface StageProps { simId: string; simName: string; flight: FlightTracks }

function FlightStage({ simId, simName, flight }: StageProps): ReactNode {
  const tree = useStore((s) => s.rocket?.tree)
  const units = useStore((s) => s.units)
  const host = useRef<HTMLDivElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const view = useRef<FlightView | null>(null)
  const [fatal, setFatal] = useState<string | null>(null)
  const [lost, setLost] = useState(false)
  const [mode, setModeState] = useState<CameraMode>(() => (localStorage.getItem('viz.mode') as CameraMode) || 'orbit')
  const [opts, setOpts] = useState<ViewOptions>(() => ({ path: flag('viz.path', true), velocity: flag('viz.velocity', false), wind: flag('viz.wind', true), plume: flag('viz.plume', true) }))
  const [focus, setFocus] = useState(0)
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(() => Number(localStorage.getItem('viz.speed')) || 1)
  const pb = useRef({ t: 0, playing: false, speed: 1, last: 0, ui: 0 })
  const duration = flight.duration

  const scene = useMemo(() => (tree ? buildScene3D(tree) : null), [tree])
  const stages = useMemo(() => (tree ? collectStages(tree) : []), [tree])
  const stageOf = useMemo(() => stageIndexOfComponents(stages), [stages])
  const plan = useMemo(() => planBranches(flight.tracks), [flight])
  const colors = useMemo(() => new Map(tree ? flatten(tree).flatMap((n) => { const c = n.properties.find((p) => p.name === 'color')?.value; return typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? [[n.id, c] as const] : [] }) : []), [tree])
  const imperial = units === 'imperial'
  const grid = useMemo(() => gridPlan(flight.maxHorizontal, flight.maxAltitude, imperial), [flight, imperial])
  const markers = flight.markers
  const groups = useMemo(() => groupMarkers(markers, duration), [markers, duration])
  const track = flight.tracks[Math.min(focus, flight.tracks.length - 1)]
  const hasDerived = Number.isFinite(track.derivedFrom)
  const derivedNow = hasDerived && isDerivedAt(track, time)

  // ---- create / destroy the WebGL view
  useEffect(() => {
    const el = host.current
    if (!el) return
    let v: FlightView | null = null
    try { v = new FlightView(el, { lost: setLost }); view.current = v; setFatal(null) } catch (e) { setFatal(e instanceof Error ? e.message : String(e)) }
    return () => { v?.dispose(); if (view.current === v) view.current = null }
  }, [])

  // ---- (re)load the flight into the view
  useEffect(() => {
    const v = view.current
    if (!v || !scene) return
    v.setFlight({ flight, scene, stages, plan, stageOf, colors, imperial })
    v.setOptions(opts)
    v.setFocusBranch(focus)
    v.setTime(pb.current.t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flight, scene, stages, plan, stageOf, colors, imperial, fatal])
  useEffect(() => { view.current?.setMode(mode); localStorage.setItem('viz.mode', mode) }, [mode, flight, fatal])
  useEffect(() => { view.current?.setOptions(opts) }, [opts])
  useEffect(() => { view.current?.setFocusBranch(focus) }, [focus])

  // ---- playback
  const seek = useCallback((t: number, keepPlaying = true) => {
    const c = clampTime(t, duration)
    pb.current.t = c
    if (!keepPlaying) { pb.current.playing = false; setPlaying(false) }
    view.current?.setTime(c)
    setTime(c)
  }, [duration])
  const play = useCallback((on: boolean) => {
    if (on && pb.current.t >= duration - 1e-9) seek(0)
    pb.current.playing = on
    pb.current.last = 0
    setPlaying(on)
  }, [duration, seek])
  useEffect(() => { pb.current.speed = speed; localStorage.setItem('viz.speed', String(speed)) }, [speed])
  useEffect(() => {
    if (!playing) return
    let raf = 0
    const tick = (ts: number): void => {
      const s = pb.current
      if (!s.playing) return
      const dt = s.last ? (ts - s.last) / 1000 : 0
      s.last = ts
      const r = advance(s.t, dt, s.speed, duration)
      s.t = r.t
      view.current?.setTime(r.t)
      if (ts - s.ui > 33 || r.ended) { s.ui = ts; setTime(r.t) }
      if (r.ended) { s.playing = false; setPlaying(false); return }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, duration])
  // a new flight (another simulation, or a re-run) starts again from lift-off
  useEffect(() => { pb.current.playing = false; setPlaying(false); seek(0); setFocus(0) }, [flight, seek])

  const jump = useCallback((dir: 1 | -1) => {
    const m = neighbourMarker(markers, pb.current.t, dir)
    if (m) seek(m.time)
    else if (dir > 0) seek(duration); else seek(0)
  }, [markers, duration, seek])

  // ---- keyboard: space = play / pause, arrows = step (Shift = 1 s), Home / End, [ ] = previous / next event
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return
      const el = e.target as HTMLElement | null
      const tag = el?.tagName
      if (el && (tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable || (tag === 'INPUT' && (el as HTMLInputElement).type !== 'range'))) return
      if (document.querySelector('[role=dialog],.popover')) return
      const t = pb.current.t
      switch (e.key) {
        case ' ': case 'Spacebar': play(!pb.current.playing); break
        case 'ArrowRight': seek(t + stepSize(e.shiftKey), false); break
        case 'ArrowLeft': seek(t - stepSize(e.shiftKey), false); break
        case 'Home': seek(0, false); break
        case 'End': seek(duration, false); break
        case ']': case 'PageDown': jump(1); break
        case '[': case 'PageUp': jump(-1); break
        default: return
      }
      e.preventDefault()
    }
    const onUp = (e: KeyboardEvent): void => {
      // Space on a focused button would click it again on key-up
      if ((e.key === ' ' || e.key === 'Spacebar') && (e.target as HTMLElement | null)?.tagName === 'BUTTON' && rootRef.current?.contains(e.target as Node)) e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onUp)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onUp) }
  }, [play, seek, jump, duration])

  // scrubbing: pause while the thumb is held, resume afterwards
  const startScrub = (): void => {
    const was = pb.current.playing
    if (was) play(false)
    const up = (): void => { window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); if (was && pb.current.t < duration - 1e-9) play(true) }
    window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up)
  }
  const phase = markerAtOrBefore(markers, time)
  const toggle = (k: keyof ViewOptions): void => setOpts((o) => { const n = { ...o, [k]: !o[k] }; store('viz.' + k, n[k]); return n })
  const modes: [CameraMode, string, string][] = [
    ['follow', 'Follow rocket', 'Chase camera: orbit around the rocket while it flies.'],
    ['orbit', 'Orbit', 'Free orbit around the whole trajectory.'],
    ['side', 'Side view', 'Look at the flight from the side with the whole trajectory in frame.'],
    ['top', 'Top view', 'Look straight down on the flight path (north is up).']
  ]
  const multi = flight.tracks.length > 1

  return (
    <div className="panel viz" ref={rootRef} data-sim={simId}>
      <div className="viz-stage" ref={host}>
        {fatal || lost ? (
          <div className="canvas-empty v3d-msg" role="alert">
            <h3>{fatal ? '3D view unavailable' : '3D view paused'}</h3>
            <p>{fatal ? 'This computer could not start WebGL. The Flight and Data tabs still show the simulation.' : 'The graphics context was lost. It will come back on its own.'}</p>
          </div>
        ) : null}
        <div className="viz-bar" role="toolbar" aria-label="Visualizer view controls">
          <div className="seg" role="radiogroup" aria-label="Camera">
            {modes.map(([id, label, tip]) => (
              <button key={id} role="radio" aria-checked={mode === id} className={mode === id ? 'on' : ''} data-mode={id} data-tip={tip} data-tip-title={label} onClick={() => setModeState(id)}>{label}</button>
            ))}
          </div>
          <span className="v3d-sep" aria-hidden="true" />
          {([['path', 'Trajectory', 'Draw the whole flight path: flown so far bright, still to come dim.'], ['velocity', 'Velocity', 'Arrow along the rocket’s velocity.'], ['wind', 'Wind', 'Arrow on the ground showing where the wind blows towards.'], ['plume', 'Exhaust', 'Flame while a motor is burning.']] as const).map(([k, label, tip]) => (
            <button key={k} className="btn small v3d-toggle" aria-pressed={opts[k]} data-tip={tip} data-tip-title={label} onClick={() => toggle(k)}>{label}</button>
          ))}
          {multi ? (
            <>
              <span className="v3d-sep" aria-hidden="true" />
              <label className="viz-stage-sel small muted">Stage
                <div className="selwrap" style={{ width: 130 }}>
                  <select className="fsel" value={focus} aria-label="Stage to follow and read out" onChange={(e) => setFocus(Number(e.target.value))}>
                    {flight.tracks.map((t, i) => <option key={i} value={i}>{t.name}</option>)}
                  </select><Icon name="chevD" size={11} className="selchev" />
                </div>
              </label>
            </>
          ) : null}
        </div>
        <aside className="viz-readout" aria-label="Flight readout">
          <div className="vr-head"><b>{simName}</b><span className="tnum" data-readout-time>{nf(time, 2)} s</span></div>
          {derivedNow ? (
            <p className="viz-derived-note" role="note" data-derived-note data-tip={DERIVED_WHY[track.derivedKind ?? 'recovery'] + (attachmentText(track) ? '\n' + attachmentText(track) : '')} data-tip-title="Attitude derived by OPRocket">
              <b>Derived attitude.</b> From here OpenRocket no longer outputs the rocket’s orientation; OPRocket simulates it as a rigid body under the recovery device (path and velocity remain OpenRocket’s).
              {track.derivedInfo && track.derivedInfo.devices.length ? <span className="viz-derived-att" data-derived-attach>{' '}{track.derivedInfo.devices.map((d) => `${d.name} attached ${d.side === 'forward' ? 'forward' : d.side === 'aft' ? 'aft' : 'near the CG'}${d.known ? ` (${d.anchor})` : ' (default)'}`).join('; ')}.</span> : track.derivedInfo && track.derivedInfo.tumbleFrom != null ? <span className="viz-derived-att" data-derived-attach> Tumbling as a free body.</span> : null}
            </p>
          ) : null}
          <Readout tr={track} t={time} units={units} />
        </aside>
        <div className="viz-hint" aria-hidden="true">Grid {grid.label} · drag to orbit, scroll to zoom, right-drag to pan, double-click to reset the view</div>
      </div>

      <div className="viz-transport" role="group" aria-label="Playback">
        <button className="btn small icon-only" onClick={() => seek(0, false)} aria-label="Restart" data-tip="Back to the launch pad (Home)." data-tip-title="Restart"><Glyph name="restart" /></button>
        <button className="btn primary viz-play" onClick={() => play(!playing)} aria-label={playing ? 'Pause' : 'Play'} data-tip="Space" data-tip-title={playing ? 'Pause' : 'Play'}>
          <Glyph name={playing ? 'pause' : 'play'} /> {playing ? 'Pause' : 'Play'}
        </button>
        <button className="btn small icon-only" onClick={() => jump(-1)} aria-label="Previous event" data-tip="Jump to the previous flight event ( [ )." data-tip-title="Previous event"><Glyph name="prev" /></button>
        <button className="btn small icon-only" onClick={() => jump(1)} aria-label="Next event" data-tip="Jump to the next flight event ( ] )." data-tip-title="Next event"><Glyph name="next" /></button>
        <output className="viz-time tnum" aria-label="Flight time" data-time={time.toFixed(3)}><b>{nf(time, 2)}</b> / {nf(duration, 2)} s</output>
        <div className="viz-track">
          <input type="range" className="viz-slider" min={0} max={duration} step="any" value={time} aria-label="Flight time" aria-valuetext={`${nf(time, 2)} seconds`}
            onPointerDown={startScrub}
            onChange={(e) => seek(Number(e.target.value))} />
          <div className="viz-marks">
            {hasDerived && duration > 0 ? (
              <div className="viz-derived-band" data-derived-band data-from={track.derivedFrom.toFixed(3)} data-to={track.t[track.n - 1].toFixed(3)}
                style={{ left: `calc(7px + (100% - 14px) * ${track.derivedFrom / duration})`, width: `calc((100% - 14px) * ${Math.max(0, track.t[track.n - 1] - track.derivedFrom) / duration})` }} />
            ) : null}
            {groups.map((g) => {
              const names = g.items.map((m) => `${multi && m.branch > 0 ? m.branchName + ': ' : ''}${eventLabel(m.type, m.label)}`)
              return (
                <button key={g.items[0].id} className={'viz-mark' + (g.items.some((m) => m.major) ? ' major' : '')} style={{ left: `calc(7px + (100% - 14px) * ${duration > 0 ? g.time / duration : 0})` }}
                  data-event={g.primary.type} data-events={g.items.map((m) => m.type).join(' ')} data-time={g.time.toFixed(3)} aria-label={`${names.join(', ')} at ${nf(g.time, 2)} s`}
                  data-tip={g.items.map((m) => `${eventLabel(m.type, m.label)}${m.source ? ` (${m.source})` : ''}${m.time !== g.time ? ` · ${nf(m.time, 2)} s` : ''}${g.items.length === 1 ? '\n' + (eventTip(m.type) ?? '') : ''}`).join('\n')}
                  data-tip-title={`${g.items.length === 1 ? eventLabel(g.primary.type, g.primary.label) : `${g.items.length} events`} · ${nf(g.time, 2)} s`}
                  onClick={() => seek(g.time)} />
              )
            })}
          </div>
        </div>
        <div className="selwrap viz-speed">
          <select className="fsel" value={speed} aria-label="Playback speed" onChange={(e) => setSpeed(Number(e.target.value))}>
            {SPEEDS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select><Icon name="chevD" size={11} className="selchev" />
        </div>
      </div>
      <p className="viz-phase small muted" aria-live="off">
        {phase ? <>Last event: <b>{eventLabel(phase.type, phase.label)}</b> at <span className="tnum">{nf(phase.time, 2)} s</span></> : 'On the launch pad'}
        {hasDerived ? <span className="viz-derived-key" data-tip={DERIVED_WHY[track.derivedKind ?? 'recovery'] + (attachmentText(track) ? '\n' + attachmentText(track) : '')} data-tip-title="Attitude derived by OPRocket" tabIndex={0}> · <i aria-hidden="true" />Shaded: attitude derived by OPRocket from {nf(track.derivedFrom, 2)} s, not output by OpenRocket</span> : null}
        <span className="viz-keys"> · Space play/pause · ←/→ step (Shift = 1 s) · Home/End · [ / ] previous/next event</span>
      </p>
    </div>
  )
}

// ------------------------------------------------------------------ tab
export function Visualizer({ sim, r, busy, onRun }: { sim: SimBrief; r: SimResults | undefined; busy: boolean; onRun: () => void }): ReactNode {
  const [loaded, setLoaded] = useState<Loaded>(null)
  useEffect(() => {
    if (!r) { setLoaded(null); return }
    let alive = true
    void loadFlight(sim.id, r).then((flight) => { if (alive) setLoaded({ r, flight }) })
    return () => { alive = false }
  }, [sim.id, r])
  const ready = loaded && loaded.r === r ? loaded.flight : undefined
  if (busy && !ready) return <div className="empty-state panel"><span className="spinner dark" /><h3>Running OpenRocket’s flight simulator…</h3></div>
  if (!r) {
    return (
      <div className="empty-state panel viz-empty">
        <Icon name="play" size={26} /><h3>Run the simulation to watch the flight</h3>
        <p>The Visualizer replays the flight OpenRocket simulated: the path, the orientation of the rocket and every flight event.</p>
        <button className="btn primary" onClick={onRun}><Icon name="play" size={14} /> Run simulation</button>
      </div>
    )
  }
  if (ready === undefined) return <div className="empty-state panel"><span className="spinner dark" /><h3>Loading the flight…</h3></div>
  if (ready === null) {
    return (
      <div className="empty-state panel viz-empty">
        <Icon name="warn" size={26} /><h3>No flight data</h3>
        <p>This simulation did not produce a trajectory. Check the launch conditions and the motors, then run it again.</p>
        <button className="btn primary" disabled={busy} onClick={onRun}><Icon name="play" size={14} /> Run simulation</button>
      </div>
    )
  }
  return <FlightStage key={sim.id} simId={sim.id} simName={sim.name} flight={ready} />
}
