import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Summary, TreeNode } from '@shared/types'
import { buildScene, findNode } from '@/lib/scene'
import { useStore, select, selectMany, requestFit, addComponent } from '@/store'
import { paletteDrag } from '@/lib/dnd'
import { useDropOnRocket } from '@/lib/dropOnRocket'
import { formatQty } from '@/lib/units'
import { partIconBody } from './partIcons'
import { Icon } from './Icon'
import { showContextMenu } from './ContextMenu'
import { partMenu, canvasMenu } from '@/lib/menus'

interface View { s: number; tx: number; ty: number }

function stabilityVerdict(cal: number, hasMotors: boolean): { tone: 'bad' | 'warn' | 'good'; word: string; hint: string } {
  if (!isFinite(cal)) return { tone: 'warn', word: 'Unknown', hint: 'Stability could not be computed.' }
  if (cal < 0) return { tone: 'bad', word: 'Unstable', hint: 'The centre of pressure is ahead of the centre of gravity. Add nose weight or bigger / further-aft fins.' }
  if (cal < 1) return { tone: 'bad', word: 'Unstable', hint: 'Less than one caliber of margin. Add nose weight or enlarge the fins.' }
  if (cal < 2) return { tone: 'warn', word: 'Marginal – OK', hint: 'Stable, but the margin is slim. 1–2 calibers is acceptable; aim for 2 or more.' }
  if (cal <= 5) return { tone: 'good', word: 'Well stable', hint: hasMotors ? 'Healthy margin for a straight flight.' : 'Healthy margin – add a motor to see the real launch value.' }
  return { tone: 'warn', word: 'Overstable', hint: 'Very large margin – the rocket may weathercock strongly into the wind.' }
}

export function StabilityCard({ summary }: { summary: Summary }): ReactNode {
  const units = useStore((s) => s.units)
  const v = stabilityVerdict(summary.stabilityCalibers, summary.hasMotors)
  const cal = summary.stabilityCalibers
  // gauge 0..4 calibers (clamped); zones: <1 bad, 1-2 warn, >2 good
  const pct = Math.max(0, Math.min(1, (cal + 0.5) / 5)) * 100
  return (
    <div className={'stab tone-' + v.tone} role="status" aria-label={`Stability ${cal.toFixed(2)} calibers, ${v.word}`}>
      <div className="stab-top">
        <span className="stab-val tnum" data-tip-title="Stability margin" data-tip={"How far ahead of the centre of pressure (CP) the centre of gravity (CG) sits, in body diameters (“calibers”): (CP − CG) ÷ reference diameter.\nAbout 1–2 is the minimum for a straight flight; 2 or more is comfortable. OpenRocket finds the CP with the Barrowman equations.\nNegative = unstable: the rocket will tumble."}>{isFinite(cal) ? cal.toFixed(2) : '—'}</span>
        <span className="stab-unit" data-tip-title="Caliber" data-tip="One caliber is one body diameter (the reference diameter). 2 cal = the CG is two diameters ahead of the CP.">cal</span>
        <span className="stab-word">{v.word}</span>
      </div>
      <div className="stab-gauge" aria-hidden="true">
        <i className="z bad" style={{ width: `${(1.5 / 5) * 100}%` }} /><i className="z warn" style={{ width: `${(1 / 5) * 100}%` }} /><i className="z good" style={{ width: `${(2.5 / 5) * 100}%` }} />
        <b style={{ left: `${pct}%` }} />
      </div>
      <p className="stab-hint">{v.hint}</p>
      <dl className="stab-meta tnum">
        <div data-tip-title="At burnout" data-tip="Stability once the motor’s propellant is gone. The rocket is lighter at the back, so the CG moves forward and stability goes up."><dt>At burnout</dt><dd>{summary.hasMotors ? `${summary.stabilityCalibersBurnout.toFixed(2)} cal` : '—'}</dd></div>
        <div data-tip-title="CG – centre of gravity" data-tip="The balance point of the loaded rocket on the pad, measured from the nose tip."><dt>CG</dt><dd>{formatQty(units, 'length', summary.launchCgX)}</dd></div>
        <div data-tip-title="CP – centre of pressure" data-tip="The point where the air forces on the rocket act, from the Barrowman equations. It should sit behind the CG for the rocket to fly straight."><dt>CP</dt><dd>{formatQty(units, 'length', summary.cpX)}</dd></div>
        <div data-tip-title="Launch mass" data-tip="Total mass on the pad: structure plus the motors of the selected configuration."><dt>Launch mass</dt><dd>{formatQty(units, 'mass', summary.launchMass, { dec: 1 })}</dd></div>
      </dl>
      {!summary.hasMotors ? <p className="stab-note"><Icon name="info" size={12} /> No motor in this configuration – CG is without propellant.</p> : null}
      {summary.warnings.length ? <p className="stab-note warn"><Icon name="warn" size={12} /> {summary.warnings[0]}{summary.warnings.length > 1 ? ` (+${summary.warnings.length - 1})` : ''}</p> : null}
    </div>
  )
}

const GLYPH_TYPES = new Set(['Parachute', 'Streamer', 'ShockCord', 'MassComponent'])

export const RocketView = memo(function RocketView({ tree, summary }: { tree: TreeNode; summary: Summary }): ReactNode {
  const selectedId = useStore((s) => s.selectedId)
  const selectedIds = useStore((s) => s.selectedIds)
  const fitNonce = useStore((s) => s.fitNonce)
  const units = useStore((s) => s.units)
  const wrap = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 800, h: 500 })
  const [view, setView] = useState<View | null>(null)
  const [panning, setPanning] = useState(false)
  const [tool, setTool] = useState<'select' | 'pan'>(() => (localStorage.getItem('rocketTool') === 'pan' ? 'pan' : 'select'))
  const [space, setSpace] = useState(false)
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const [dropHover, setDropHover] = useState<string | null>(null)
  const [dropping, setDropping] = useState(false)
  const dropOn = useDropOnRocket()
  const selSet = useMemo(() => new Set(selectedIds), [selectedIds])
  const scene = useMemo(() => buildScene(tree), [tree])

  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    setSize({ w: el.clientWidth, h: el.clientHeight })
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const typing = (t: EventTarget | null): boolean => { const e = t as HTMLElement | null; return !!e && (e.tagName === 'INPUT' || e.tagName === 'TEXTAREA' || e.tagName === 'SELECT' || e.isContentEditable) }
    const down = (e: KeyboardEvent): void => { if (e.code === 'Space' && !typing(e.target)) { e.preventDefault(); setSpace(true) } }
    const up = (e: KeyboardEvent): void => { if (e.code === 'Space') setSpace(false) }
    window.addEventListener('keydown', down); window.addEventListener('keyup', up)
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up) }
  }, [])

  const fit = useMemo<View>(() => {
    const padX = 110, padTop = 120, padBottom = 110
    const L = Math.max(scene.length, 0.05)
    const H = Math.max(scene.maxY - scene.minY, scene.maxR * 2, 0.02)
    const s = Math.min((size.w - padX * 2) / L, (size.h - padTop - padBottom) / H, 5000)
    const cy = padTop + (size.h - padTop - padBottom) / 2
    return { s, tx: (size.w - L * s) / 2, ty: cy + ((scene.maxY + scene.minY) / 2) * s }
  }, [scene, size])

  // refit when requested, and the first time the geometry has size
  useEffect(() => { setView(null) }, [fitNonce])
  const v = view ?? fit

  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      const px = e.clientX - rect.left, py = e.clientY - rect.top
      setView((cur) => {
        const c = cur ?? fit
        const k = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016))
        const ns = Math.min(Math.max(c.s * k, fit.s * 0.25), fit.s * 60)
        const r = ns / c.s
        return { s: ns, tx: px - (px - c.tx) * r, ty: py - (py - c.ty) * r }
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [fit])

  const drag = useRef<{ x: number; y: number; tx: number; ty: number; moved: boolean; mode: 'pan' | 'marquee'; additive: boolean } | null>(null)
  const local = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
    const r = wrap.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const onDown = (e: React.PointerEvent): void => {
    if (e.button !== 0 && e.button !== 1) return
    if ((e.target as HTMLElement).closest('.zoomctl,.legend,.toolbox')) return
    const mode = e.button === 1 || tool === 'pan' || space ? 'pan' : 'marquee'
    drag.current = { x: e.clientX, y: e.clientY, tx: v.tx, ty: v.ty, moved: false, mode, additive: e.shiftKey || e.ctrlKey || e.metaKey }
  }
  const onMove = (e: React.PointerEvent): void => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x, dy = e.clientY - d.y
    if (!d.moved && Math.hypot(dx, dy) < 4) return
    if (!d.moved) (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    d.moved = true
    if (d.mode === 'pan') { setPanning(true); setView({ s: v.s, tx: d.tx + dx, ty: d.ty + dy }) }
    else { const a = local({ clientX: d.x, clientY: d.y }); const b = local(e); setMarquee({ x0: a.x, y0: a.y, x1: b.x, y1: b.y }) }
  }
  const onUp = (e: React.PointerEvent): void => {
    const d = drag.current
    if (d && d.mode === 'marquee') {
      if (d.moved && marquee) {
        // marquee in scene metres; select what is fully inside, or (for small drags) what it touches
        const X0 = (Math.min(marquee.x0, marquee.x1) - v.tx) / v.s, X1 = (Math.max(marquee.x0, marquee.x1) - v.tx) / v.s
        const Y0 = (Math.min(marquee.y0, marquee.y1) - v.ty) / v.s, Y1 = (Math.max(marquee.y0, marquee.y1) - v.ty) / v.s
        const real = scene.shapes.filter((sh) => Number.isFinite(sh.x0))
        let hit = real.filter((sh) => sh.x0 >= X0 && sh.x1 <= X1 && sh.y0 >= Y0 && sh.y1 <= Y1)
        if (!hit.length) hit = real.filter((sh) => sh.x1 >= X0 && sh.x0 <= X1 && sh.y1 >= Y0 && sh.y0 <= Y1)
        const ids = [...new Set(hit.map((h) => h.id))]
        const merged = d.additive ? [...new Set([...selectedIds, ...ids])] : ids
        if (merged.length) selectMany(merged, ids[ids.length - 1] ?? merged[merged.length - 1])
        else if (!d.additive) select(tree.id)
      } else if (!d.moved && !(e.target as Element).closest?.('.sh')) {
        if (!d.additive) select(tree.id) // click on empty canvas
      }
    }
    setMarquee(null)
    setPanning(false)
    setTimeout(() => { drag.current = null }, 0)
  }

  const zoomBy = (k: number): void => setView((cur) => {
    const c = cur ?? fit
    const ns = Math.min(Math.max(c.s * k, fit.s * 0.25), fit.s * 60)
    const r = ns / c.s, px = size.w / 2, py = size.h / 2
    return { s: ns, tx: px - (px - c.tx) * r, ty: py - (py - c.ty) * r }
  })

  const X = (m: number): number => v.tx + m * v.s
  const sel = findNode(tree, selectedId)
  const L = scene.length
  const topY = v.ty - scene.maxY * v.s
  const botY = v.ty - scene.minY * v.s
  const cgX = X(summary.launchCgX), cpX = X(summary.cpX), cgbX = X(summary.burnoutCgX)
  const showMarkers = summary.cpX > 0 && isFinite(summary.cpX) && L > 0
  const empty = scene.shapes.length === 0

  return (
    <div className={'canvas' + (panning ? ' panning' : '') + (dropping ? ' dropping' : '')} ref={wrap} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onDoubleClick={() => requestFit()}
      onContextMenu={(e) => { if (!(e.target as Element).closest?.('.sh')) showContextMenu(e, canvasMenu()) }}
      onDragOver={(e) => {
        if (!paletteDrag.type) return
        e.preventDefault(); e.dataTransfer.dropEffect = 'copy'
        const id = (e.target as Element).closest?.('[data-id]')?.getAttribute('data-id') ?? null
        if (id !== dropHover) setDropHover(id)
        if (!dropping) setDropping(true)
      }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) { setDropHover(null); setDropping(false) } }}
      onDrop={(e) => { if (!paletteDrag.type) return; e.preventDefault(); const id = (e.target as Element).closest?.('[data-id]')?.getAttribute('data-id') ?? null; setDropHover(null); setDropping(false); dropOn(id) }}
      style={{ cursor: panning ? 'grabbing' : tool === 'pan' || space ? 'grab' : 'default' }}>
      {empty ? (
        <div className="canvas-empty">
          <h3>Start with the body</h3>
          <p>Add a nose cone and a body tube, then fins and a motor mount.</p>
          <div className="row">
            {[['NoseCone', 'Nose cone'], ['BodyTube', 'Body tube'], ['TrapezoidFinSet', 'Fins']].map(([t, l]) => (
              <button key={t} className="btn" onClick={() => { const stage = tree.children[0]; if (stage) void addComponent(t === 'TrapezoidFinSet' ? 'TrapezoidFinSet' : t, t === 'TrapezoidFinSet' ? (stage.children.find((c) => c.type === 'BodyTube')?.id ?? stage.id) : stage.id) }}>
                <Icon name={t} size={16} /> {l}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <svg width={size.w} height={size.h} role="img" aria-label="Side view of the rocket" className="rocket-svg">
        <rect x={0} y={0} width={size.w} height={size.h} className="bgrect" />
        {/* centre line */}
        {!empty ? <line x1={X(-0.02)} x2={X(L + 0.02)} y1={v.ty} y2={v.ty} className="axis" /> : null}
        <g transform={`translate(${v.tx} ${v.ty}) scale(${v.s})`}>
          {scene.shapes.map((sh) => (
            <path key={sh.key} d={sh.d} vectorEffect="non-scaling-stroke"
              data-id={sh.id}
              style={sh.color ? (sh.kind === 'internal' ? { fill: `color-mix(in srgb, ${sh.color} 55%, transparent)`, stroke: sh.color } : { fill: sh.color }) : undefined}
              onContextMenu={(e) => showContextMenu(e, partMenu(sh.id))}
              className={`sh sh-${sh.kind} ty-${sh.type}` + (selSet.has(sh.id) ? ' sel' : '') + (sh.id === selectedId ? ' primary' : '') + (dropHover === sh.id ? ' drop' : '')}
              onClick={(e) => { if (drag.current?.moved) return; e.stopPropagation(); select(sh.id, e.ctrlKey || e.metaKey ? 'toggle' : e.shiftKey ? 'add' : 'replace') }} />
          ))}
        </g>
        {/* pictograms on the loose parts inside the airframe, so a parachute reads as a parachute */}
        <g className="glyphs" pointerEvents="none">
          {scene.shapes.filter((sh) => sh.kind === 'internal' && GLYPH_TYPES.has(sh.type)).map((sh) => {
            const w = (sh.x1 - sh.x0) * v.s, h = (sh.y1 - sh.y0) * v.s
            const size = Math.min(26, Math.min(w, h) * 0.86)
            if (size < 13) return null
            const cx = v.tx + ((sh.x0 + sh.x1) / 2) * v.s, cy = v.ty + ((sh.y0 + sh.y1) / 2) * v.s
            return (
              <g key={'g' + sh.key} transform={`translate(${cx - size / 2} ${cy - size / 2}) scale(${size / 24})`} className={'glyph' + (selSet.has(sh.id) ? ' sel' : '')}>
                {partIconBody(sh.type)}
              </g>
            )
          })}
        </g>
        {/* guides + markers (screen space so they stay crisp) */}
        {showMarkers && !empty ? (
          <g className="markers">
            <line x1={cpX} x2={cpX} y1={topY - 36} y2={botY + 36} className="guide cp" />
            <line x1={cgX} x2={cgX} y1={topY - 36} y2={botY + 36} className="guide cg" />
            <g transform={`translate(${cgX} ${v.ty})`} className="cg-mark">
              <title>Centre of gravity (launch) {formatQty(units, 'length', summary.launchCgX)}</title>
              <circle r={8} /><path d="M0 0 L0 -8 A8 8 0 0 1 8 0Z M0 0 L0 8 A8 8 0 0 1 -8 0Z" className="q" />
            </g>
            {summary.hasMotors && Math.abs(cgbX - cgX) > 3 ? (
              <g transform={`translate(${cgbX} ${v.ty})`} className="cg-mark burnout"><title>Centre of gravity (burnout) {formatQty(units, 'length', summary.burnoutCgX)}</title><circle r={5.5} /></g>
            ) : null}
            <g transform={`translate(${cpX} ${v.ty})`} className="cp-mark">
              <title>Centre of pressure {formatQty(units, 'length', summary.cpX)}</title>
              <path d="M0 -9 L9 0 L0 9 L-9 0Z" />
            </g>
            <g className="mlabel">
              <text x={cgX} y={topY - 44} textAnchor={cpX >= cgX ? 'end' : 'start'} dx={cpX >= cgX ? -6 : 6} className="cgtxt">CG</text>
              <text x={cpX} y={topY - 44} textAnchor={cpX >= cgX ? 'start' : 'end'} dx={cpX >= cgX ? 6 : -6} className="cptxt">CP</text>
              {Math.abs(cpX - cgX) > 10 ? (
                <g className="cal" transform={`translate(0 ${topY - 26})`}>
                  <path d={`M${Math.min(cgX, cpX)} 0 H${Math.max(cgX, cpX)}`} />
                  <text x={(cgX + cpX) / 2} y={-6} textAnchor="middle" className="tnum">{summary.stabilityCalibers.toFixed(2)} cal</text>
                </g>
              ) : null}
            </g>
          </g>
        ) : null}
        {/* dimensions */}
        {!empty ? (
          <g className="dims tnum">
            <g transform={`translate(0 ${botY + 52})`}>
              <path d={`M${X(0)} -5 V5 M${X(L)} -5 V5 M${X(0)} 0 H${X(L)}`} />
              <text x={(X(0) + X(L)) / 2} y={18} textAnchor="middle">{formatQty(units, 'length', L)}</text>
            </g>
            <g transform={`translate(${X(L) + 26} 0)`}>
              <path d={`M-5 ${topY} H5 M-5 ${botY} H5 M0 ${topY} V${botY}`} />
              <text x={10} y={v.ty + 4} dominantBaseline="middle">Ø {formatQty(units, 'length', summary.maxDiameter)}</text>
            </g>
            {sel && sel.length > 0 && sel.id !== tree.id && sel.geometry.kind !== 'none' && sel.type !== 'AxialStage' ? (
              <g className="seldim" transform={`translate(0 ${botY + 20})`}>
                <path d={`M${X(sel.absX)} -4 V4 M${X(sel.absX + sel.length)} -4 V4 M${X(sel.absX)} 0 H${X(sel.absX + sel.length)}`} />
                <text x={(X(sel.absX) + X(sel.absX + sel.length)) / 2} y={-8} textAnchor="middle">{formatQty(units, 'length', sel.length)}</text>
              </g>
            ) : null}
          </g>
        ) : null}
      </svg>
      <div className="legend" aria-hidden="true">
        <span><svg width="16" height="16" viewBox="-9 -9 18 18" className="cg-mark"><circle r={7} /><path d="M0 0 L0 -7 A7 7 0 0 1 7 0Z M0 0 L0 7 A7 7 0 0 1 -7 0Z" className="q" /></svg> Centre of gravity</span>
        <span><svg width="16" height="16" viewBox="-9 -9 18 18" className="cp-mark"><path d="M0 -8 L8 0 L0 8 L-8 0Z" /></svg> Centre of pressure</span>
      </div>
      {marquee ? <div className="marquee" style={{ left: Math.min(marquee.x0, marquee.x1), top: Math.min(marquee.y0, marquee.y1), width: Math.abs(marquee.x1 - marquee.x0), height: Math.abs(marquee.y1 - marquee.y0) }} /> : null}
      {dropping ? <div className="drop-hint">Drop to add {dropHover ? `to ${findNode(tree, dropHover)?.name ?? 'this part'}` : 'to the rocket'}</div> : null}
      <div className="toolbox">
        <button className={'icon-btn' + (tool === 'select' ? ' on' : '')} title="Select tool – click or drag a box to select (V)" aria-pressed={tool === 'select'} onClick={() => { localStorage.setItem('rocketTool', 'select'); setTool('select') }}><Icon name="cursor" size={15} /></button>
        <button className={'icon-btn' + (tool === 'pan' ? ' on' : '')} title="Pan tool – drag to move the view (hold Space for a moment)" aria-pressed={tool === 'pan'} onClick={() => { localStorage.setItem('rocketTool', 'pan'); setTool('pan') }}><Icon name="hand" size={15} /></button>
      </div>
      <div className="zoomctl">
        <button className="icon-btn" title="Zoom out" onClick={() => zoomBy(1 / 1.4)}><Icon name="minus" size={14} /></button>
        <button className="icon-btn" title="Fit to view (Ctrl+0)" onClick={() => requestFit()}><Icon name="fit" size={14} /></button>
        <button className="icon-btn" title="Zoom in" onClick={() => zoomBy(1.4)}><Icon name="plus" size={14} /></button>
      </div>
    </div>
  )
})
