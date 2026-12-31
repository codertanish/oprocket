import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useStore } from '@/store'
import { enumLabel } from '@/lib/labels'
import { formatQty, parseQty, stepFor, toDisplay, unitDef, unitLabel, trim } from '@/lib/units'
import { Icon } from './Icon'

interface FieldShell { label: string; error?: string; hint?: string; readOnly?: boolean; children: ReactNode; htmlFor?: string; auto?: ReactNode; below?: ReactNode }
export function Row({ label, error, hint, children, htmlFor, auto, below }: FieldShell): ReactNode {
  return (
    <div className={'frow' + (error ? ' has-error' : '')}>
      <label className="flabel" htmlFor={htmlFor} data-tip={hint} data-tip-title={hint ? label : undefined}>{label}</label>
      <div className="fctl">{children}{auto}</div>
      {below ? <div className="fbelow">{below}</div> : null}
      {error ? <div className="ferr" role="alert">{error}</div> : null}
    </div>
  )
}

interface NumberProps {
  label: string
  value: number
  quantity?: string
  kind?: 'number' | 'int'
  readOnly?: boolean
  error?: string
  onCommit: (si: number, debounceMs: number) => void
  min?: number
  max?: number
  auto?: ReactNode
  disabled?: boolean
  hint?: string
  /** inline (no label) variant for tables / compact forms */
  bare?: boolean
  /** show a slider under the field (default: yes when there is a sensible range) */
  slider?: boolean
}


/** A sensible slider range around the current value (SI). The value sits at ~40% so there is room both ways. */
function sliderRange(value: number, quantity: string | undefined, isInt: boolean): { min: number; max: number } {
  if (isInt) return { min: value >= 1 ? 1 : 0, max: Math.max(8, Math.ceil(value * 2)) }
  if (quantity === 'percent') return { min: 0, max: 1 }
  if (quantity === 'temperature') return { min: value - 40, max: value + 40 }
  if (quantity === 'pressure') return { min: value * 0.7, max: value * 1.3 }
  if (quantity === 'deg') { const lim = Math.abs(value) <= 90 ? 90 : 360; return { min: value < 0 ? -lim : 0, max: lim } }
  const angle = quantity === 'angle'
  if (angle) {
    const lim = Math.abs(value) <= Math.PI / 2 ? Math.PI / 2 : Math.PI * 2
    return { min: value < 0 ? -lim : 0, max: lim }
  }
  const a = Math.abs(value)
  const fallback = quantity === 'mass' ? 0.1 : quantity === 'velocity' ? 10 : 0.1
  const span = a > 0 ? a * 2.5 : fallback
  return value < 0 ? { min: -span, max: 0 } : { min: 0, max: span }
}

/** Unit-aware numeric input. Enter/blur commit; arrows / wheel-scrub / label-drag are debounced. */
export function NumberField(p: NumberProps): ReactNode {
  const sys = useStore((s) => s.units)
  const id = useId()
  const isInt = p.kind === 'int'
  const q = isInt ? undefined : p.quantity
  const def = unitDef(sys, q)
  const shown = isInt ? String(Math.round(p.value)) : formatQty(sys, q, p.value, { unit: false })
  const [draft, setDraft] = useState<string | null>(null)
  const ref = useRef<HTMLInputElement>(null)
  const unit = isInt ? '' : unitLabel(sys, q)
  // The slider shows `live` while the user is moving it: the committed value only arrives after the
  // debounce + engine round-trip, and a controlled thumb would otherwise snap back mid-drag / mid-keypress.
  const [live, setLive] = useState<number | null>(null)
  const liveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // The range is remembered, so the thumb does not hop around as the value changes. It is only re-derived when the
  // value leaves it, or is dwarfed by it (a different part with another scale, a typed value, undo).
  const rangeRef = useRef<{ min: number; max: number } | null>(null)

  const interacting = useRef(false)
  useEffect(() => { setDraft(null); if (!interacting.current) setLive(null) }, [p.value, sys])
  useEffect(() => () => { if (liveTimer.current) clearTimeout(liveTimer.current) }, [])
  const releaseLive = (): void => {
    if (liveTimer.current) clearTimeout(liveTimer.current)
    // if the commit was refused/clamped the value never changes, so let go after the debounce has had time to land
    liveTimer.current = setTimeout(() => setLive(null), 700)
  }

  const commit = (text: string, debounce = 0): void => {
    const si = isInt ? (Number.isFinite(parseInt(text, 10)) ? parseInt(text, 10) : null) : parseQty(sys, q, text)
    if (si === null) { setDraft(null); return }
    let v = si
    if (p.min !== undefined) v = Math.max(p.min, v)
    if (p.max !== undefined) v = Math.min(p.max, v)
    if (Math.abs(v - p.value) < 1e-12) { setDraft(null); return }
    p.onCommit(v, debounce)
  }

  const nudge = (dir: number, big: boolean): void => {
    const step = (isInt ? 1 : stepFor(sys, q)) * (big ? 10 : 1)
    const cur = draft !== null ? (isInt ? parseInt(draft, 10) : parseQty(sys, q, draft)) : null
    const base = cur !== null && Number.isFinite(cur) ? (isInt ? cur : toDisplay(sys, q, cur)) : isInt ? p.value : toDisplay(sys, q, p.value)
    let nextDisp = base + dir * step
    if (!isInt) nextDisp = Number(nextDisp.toFixed((def?.dec ?? 4) + 1))
    setDraft(trim(nextDisp, def?.dec ?? 4))
    const si = isInt ? nextDisp : def ? def.from(nextDisp) : nextDisp
    let v = si
    if (p.min !== undefined) v = Math.max(p.min, v)
    if (p.max !== undefined) v = Math.min(p.max, v)
    p.onCommit(v, 140)
  }

  // drag the label horizontally to scrub (Figma-style)
  const scrub = (e: React.PointerEvent): void => {
    if (p.readOnly || p.disabled) return
    const startX = e.clientX
    const startDisp = isInt ? p.value : toDisplay(sys, q, p.value)
    const step = isInt ? 1 : stepFor(sys, q)
    const target = e.currentTarget as HTMLElement
    target.setPointerCapture(e.pointerId)
    let moved = false
    const move = (ev: PointerEvent): void => {
      const dx = ev.clientX - startX
      if (!moved && Math.abs(dx) < 3) return
      moved = true
      let nd = startDisp + Math.round(dx / 4) * step * (ev.shiftKey ? 0.1 : 1)
      nd = Number(nd.toFixed((def?.dec ?? 3) + 1))
      let v = isInt ? Math.round(nd) : def ? def.from(nd) : nd
      if (p.min !== undefined) v = Math.max(p.min, v)
      if (p.max !== undefined) v = Math.min(p.max, v)
      setDraft(isInt ? String(v) : trim(def ? def.to(v) : v, def?.dec ?? 4))
      p.onCommit(v, 90)
    }
    const up = (): void => { target.removeEventListener('pointermove', move); target.removeEventListener('pointerup', up) }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
  }

  if (p.readOnly) {
    const content = <span className="fread tnum">{shown}{unit ? <i>{unit}</i> : null}</span>
    return p.bare ? content : <Row label={p.label} hint={p.hint} htmlFor={id}>{content}</Row>
  }
  const control = (
    <div className={'numwrap' + (p.disabled ? ' disabled' : '')}>
      <input
        id={id}
        ref={ref}
        className="num tnum"
        inputMode="decimal"
        value={draft ?? shown}
        disabled={p.disabled}
        aria-invalid={p.error ? true : undefined}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={() => { if (draft !== null) commit(draft) }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { commit(draft ?? shown); (e.target as HTMLInputElement).blur() }
          else if (e.key === 'Escape') { setDraft(null); (e.target as HTMLInputElement).blur() }
          else if (e.key === 'ArrowUp') { e.preventDefault(); nudge(1, e.shiftKey) }
          else if (e.key === 'ArrowDown') { e.preventDefault(); nudge(-1, e.shiftKey) }
        }}
      />
      {unit ? <span className="unit" onPointerDown={scrub} title="Drag to adjust">{unit}</span> : null}
    </div>
  )
  const wantSlider = !p.bare && !p.disabled && p.slider !== false && (isInt || !!def) && Number.isFinite(p.value)
  let below: ReactNode = null
  if (wantSlider) {
    const cur = live ?? p.value
    let r = rangeRef.current
    const span = r ? r.max - r.min : 0
    const stale = !r || cur < r.min - 1e-12 || cur > r.max + 1e-12 || (!isInt && q !== 'temperature' && q !== 'pressure' && r.min >= 0 && Math.abs(cur) > 0 && span > Math.abs(cur) * 14)
    if (stale && live === null) { r = sliderRange(p.value, q, isInt); rangeRef.current = r }
    const rr = r ?? sliderRange(p.value, q, isInt)
    const lo = p.min !== undefined ? Math.max(rr.min, p.min) : rr.min
    const hi = p.max !== undefined ? Math.min(rr.max, p.max) : rr.max
    const step = isInt ? 1 : Math.max((hi - lo) / 400, def ? Math.abs(def.from(stepFor(sys, q)) - def.from(0)) / 4 : 0) || (hi - lo) / 400
    below = (
      <input type="range" className="fslider" min={lo} max={hi} step={step} value={Math.min(hi, Math.max(lo, cur))} aria-label={`${p.label} slider`}
        onPointerDown={() => { interacting.current = true; if (liveTimer.current) clearTimeout(liveTimer.current) }}
        onPointerUp={releaseLive} onKeyUp={releaseLive} onBlur={releaseLive}
        onChange={(e) => {
          const v = isInt ? Math.round(Number(e.target.value)) : Number(e.target.value)
          interacting.current = true
          if (liveTimer.current) clearTimeout(liveTimer.current)
          setLive(v)
          setDraft(isInt ? String(v) : trim(def ? def.to(v) : v, def?.dec ?? 4))
          p.onCommit(v, 120)
          if (!(e.nativeEvent as InputEvent & { buttons?: number }).buttons) releaseLive()
        }} />
    )
  }
  return p.bare ? control : <Row label={p.label} error={p.error} hint={p.hint} htmlFor={id} auto={p.auto} below={below}>{control}</Row>
}

export function SelectField(p: { hint?: string; label: string; value: string; options: string[]; labels?: (v: string) => string; onChange: (v: string) => void; readOnly?: boolean; error?: string; disabled?: boolean; bare?: boolean }): ReactNode {
  const id = useId()
  const L = p.labels ?? enumLabel
  const opts = p.options.includes(p.value) ? p.options : [p.value, ...p.options]
  const sel = (
    <div className="selwrap">
      <select id={id} className="fsel" value={p.value} disabled={p.readOnly || p.disabled} onChange={(e) => p.onChange(e.target.value)}>
        {opts.map((o) => <option key={o} value={o}>{L(o)}</option>)}
      </select>
      <Icon name="chevD" size={12} className="selchev" />
    </div>
  )
  return p.bare ? sel : <Row label={p.label} error={p.error} hint={p.hint} htmlFor={id}>{sel}</Row>
}

export function ToggleField(p: { label: string; value: boolean; onChange: (v: boolean) => void; readOnly?: boolean; error?: string; hint?: string; disabled?: boolean }): ReactNode {
  const id = useId()
  return (
    <Row label={p.label} error={p.error} hint={p.hint} htmlFor={id}>
      <button id={id} type="button" role="switch" aria-checked={p.value} className={'switch' + (p.value ? ' on' : '')} disabled={p.readOnly || p.disabled} onClick={() => p.onChange(!p.value)}>
        <span />
      </button>
    </Row>
  )
}

export function TextField(p: { hint?: string; label: string; value: string; onCommit: (v: string) => void; readOnly?: boolean; error?: string; bare?: boolean; placeholder?: string; inputRef?: React.Ref<HTMLInputElement>; autoFocus?: boolean }): ReactNode {
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  useEffect(() => setDraft(null), [p.value])
  const input = (
    <input id={id} ref={p.inputRef} className="txt" value={draft ?? p.value} placeholder={p.placeholder} readOnly={p.readOnly} autoFocus={p.autoFocus}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => { if (draft !== null && draft !== p.value) p.onCommit(draft); setDraft(null) }}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setDraft(null); (e.target as HTMLInputElement).blur() } }} />
  )
  return p.bare ? input : <Row label={p.label} error={p.error} hint={p.hint} htmlFor={id}>{input}</Row>
}

export function Section({ title, children, defaultOpen = true, count }: { title: string; children: ReactNode; defaultOpen?: boolean; count?: number }): ReactNode {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <section className={'section' + (open ? ' open' : '')}>
      <button type="button" className="section-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="chevR" size={12} className="chev" />
        <span>{title}</span>
        {count !== undefined ? <em>{count}</em> : null}
      </button>
      {open ? <div className="section-body">{children}</div> : null}
    </section>
  )
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: ReactNode; title?: string }[]; onChange: (v: T) => void; label: string }): ReactNode {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} title={o.title} className={value === o.id ? 'on' : ''} onClick={() => onChange(o.id)}>{o.label}</button>
      ))}
    </div>
  )
}
