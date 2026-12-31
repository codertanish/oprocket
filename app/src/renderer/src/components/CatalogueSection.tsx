import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { TreeNode } from '@shared/types'
import { applyPreset, clearPreset, convertToFreeform, setFinPoints, useStore, toast } from '@/store'
import { rpc, errMsg } from '@/lib/engine'
import { formatQty } from '@/lib/units'
import { Icon } from './Icon'
import { Modal } from './Modal'

const PRESET_TYPES = new Set(['BodyTube', 'NoseCone', 'Transition', 'InnerTube', 'TubeCoupler', 'CenteringRing', 'Bulkhead', 'EngineBlock', 'Parachute', 'Streamer', 'ShockCord', 'LaunchLug', 'RailButton', 'Sleeve'])
const FIN_TYPES = new Set(['TrapezoidFinSet', 'EllipticalFinSet', 'FreeformFinSet'])

interface Preset { presetId: string; manufacturer: string; partNo: string; description: string; type: string; legacy?: boolean; [k: string]: unknown }
interface PresetList { presets: Preset[]; totalMatches: number; manufacturers: string[]; current: Preset | null }

/** "Catalogue part" row (for parts that have manufacturer presets) and fin-outline tools (for fins). */
export function CatalogueSection({ node }: { node: TreeNode }): ReactNode {
  const [pick, setPick] = useState(false)
  const [outline, setOutline] = useState(false)
  if (PRESET_TYPES.has(node.type)) {
    return (
      <div className="cat-row">
        <div className="cat-info">
          <span className="cat-label" data-tip-title="Catalogue part" data-tip="Pick a real part from a manufacturer (Estes, Apogee, LOC…) and every size and the material fill in for you. Edit a size afterwards and it becomes custom.">Catalogue part</span>
          {node.preset ? <b>{node.preset.manufacturer} {node.preset.partNo}</b> : <span className="muted">Custom dimensions</span>}
        </div>
        <div className="cat-actions">
          <button className="btn small" onClick={() => setPick(true)}>{node.preset ? 'Change…' : 'Choose…'}</button>
          {node.preset ? <button className="btn small" onClick={() => void clearPreset(node.id)} data-tip="Keep the current sizes but forget the link to the catalogue.">Unlink</button> : null}
        </div>
        {pick ? <PresetPicker node={node} onClose={() => setPick(false)} /> : null}
      </div>
    )
  }
  if (FIN_TYPES.has(node.type)) {
    const free = node.type === 'FreeformFinSet'
    return (
      <div className="cat-row">
        <div className="cat-info">
          <span className="cat-label" data-tip-title="Fin outline" data-tip="Freeform fins are drawn point by point, so any planform is possible. Trapezoidal and elliptical fins can be converted to freeform to fine-tune the outline.">Fin outline</span>
          <span className="muted">{free ? 'Freeform – edit the points' : node.type === 'EllipticalFinSet' ? 'Elliptical' : 'Trapezoidal'}</span>
        </div>
        <div className="cat-actions">
          {free
            ? <button className="btn small" onClick={() => setOutline(true)}>Edit outline…</button>
            : <button className="btn small" onClick={() => { if (window.confirm('Convert these fins to freeform so you can edit each point?\nThis cannot be undone with Ctrl+Z.')) void convertToFreeform(node.id).then((ok) => ok && setOutline(true)) }}>Convert to freeform…</button>}
        </div>
        {outline ? <FinOutlineEditor id={node.id} onClose={() => setOutline(false)} /> : null}
      </div>
    )
  }
  return null
}

function dimsText(p: Preset, units: 'metric' | 'imperial'): string {
  const f = (k: string, label: string): string => (typeof p[k] === 'number' ? `${label} ${formatQty(units, 'length', p[k] as number)}` : '')
  return [f('outerDiameter', 'Ø'), f('innerDiameter', 'inner Ø'), f('diameter', 'Ø'), f('length', 'length'), f('thickness', 'wall')].filter(Boolean).join(' · ')
}

function PresetPicker({ node, onClose }: { node: TreeNode; onClose: () => void }): ReactNode {
  const units = useStore((s) => s.units)
  const [q, setQ] = useState('')
  const [man, setMan] = useState('')
  const [data, setData] = useState<PresetList | null>(null)
  const [busy, setBusy] = useState(true)
  const docId = useStore((s) => s.doc?.docId)
  const seq = useRef(0)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const n = ++seq.current
    setBusy(true)
    const t = setTimeout(() => {
      rpc<PresetList>('component.presets', { docId, id: node.id, query: q || undefined, manufacturer: man || undefined, limit: 200 })
        .then((r) => { if (n === seq.current) { setData(r); setBusy(false) } })
        .catch((e) => { if (n === seq.current) { toast(errMsg(e), 'error'); closeRef.current() } })
    }, q ? 200 : 0)
    return () => clearTimeout(t)
  }, [q, man, docId, node.id])
  return (
    <Modal title={`Catalogue parts for “${node.name}”`} onClose={onClose} width={720}>
      <div className="cat-filters">
        <input autoFocus className="txt" placeholder="Search by name or part number…" aria-label="Search catalogue" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={man} aria-label="Manufacturer" onChange={(e) => setMan(e.target.value)}>
          <option value="">All manufacturers</option>
          {data?.manufacturers.map((m) => <option key={m}>{m}</option>)}
        </select>
      </div>
      <div className="cat-list" aria-busy={busy}>
        {data?.presets.map((p) => (
          <button key={p.presetId} className={'cat-item' + (data.current?.presetId === p.presetId ? ' cur' : '')} onClick={() => { void applyPreset(node.id, p.presetId).then((ok) => ok && onClose()) }}>
            <span><b>{p.manufacturer}</b> {p.partNo}</span>
            <em>{p.description}</em>
            <small>{dimsText(p, units)}{typeof p.material === 'string' && p.material ? ` · ${p.material}` : ''}</small>
          </button>
        ))}
        {data && data.presets.length === 0 ? <p className="muted pad">No catalogue parts match.</p> : null}
        {data && data.totalMatches > data.presets.length ? <p className="muted pad small">Showing {data.presets.length} of {data.totalMatches}. Refine the search to narrow it down.</p> : null}
      </div>
    </Modal>
  )
}

type Pt = { x: number; y: number }
function FinOutlineEditor({ id, onClose }: { id: string; onClose: () => void }): ReactNode {
  const units = useStore((s) => s.units)
  const docId = useStore((s) => s.doc?.docId)
  const [orig, setOrig] = useState<Pt[] | null>(null)
  const [pts, setPts] = useState<Pt[]>([])
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<number | null>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    rpc<{ points: Pt[] }>('component.finPoints', { docId, id }).then((r) => { setOrig(r.points); setPts(r.points) }).catch((e) => { toast(errMsg(e), 'error'); closeRef.current() })
  }, [docId, id])
  if (!orig) return null
  const maxX = Math.max(...pts.map((p) => p.x), 0.02), maxY = Math.max(...pts.map((p) => p.y), 0.02)
  const W = 520, H = 300, pad = 28
  const sc = Math.min((W - 2 * pad) / maxX, (H - 2 * pad) / maxY)
  const px = (x: number): number => pad + x * sc
  const py = (y: number): number => H - pad - y * sc
  const move = (e: React.PointerEvent): void => {
    if (drag.current === null || !svg.current) return
    const r = svg.current.getBoundingClientRect()
    const x = ((e.clientX - r.left) / r.width * W - pad) / sc
    const y = ((H - (e.clientY - r.top) / r.height * H) - pad) / sc
    const i = drag.current
    setPts((p) => p.map((q, k) => (k === i ? { x: i === 0 ? 0 : Math.max(0, x), y: i === 0 || i === p.length - 1 ? 0 : Math.max(0, y) } : q)))
  }
  const edit = (i: number, k: 'x' | 'y', v: number): void => setPts((p) => p.map((q, j) => (j === i ? { ...q, [k]: v } : q)))
  const toMm = (m: number): string => String(Number((m * (units === 'metric' ? 1000 : 39.37007874)).toFixed(units === 'metric' ? 1 : 3)))
  const fromMm = (v: number): number => v / (units === 'metric' ? 1000 : 39.37007874)
  const u = units === 'metric' ? 'mm' : 'in'
  const insert = (i: number): void => setPts((p) => [...p.slice(0, i + 1), { x: (p[i].x + p[i + 1].x) / 2, y: Math.max(p[i].y, p[i + 1].y) / 2 + 0.005 }, ...p.slice(i + 1)])
  return (
    <Modal title="Edit fin outline" onClose={onClose} width={760}>
      <p className="muted small pad">Drag the dots, or type exact numbers. Distances are measured from the root-chord leading edge (x along the body, y outward). The first and last points sit on the body.</p>
      <div className="fin-edit">
        <svg ref={svg} viewBox={`0 0 ${W} ${H}`} className="fin-svg" onPointerMove={move} onPointerUp={() => { drag.current = null }} onPointerLeave={() => { drag.current = null }}>
          <line x1={pad - 8} x2={W - pad + 8} y1={py(0)} y2={py(0)} className="fin-body" />
          <polygon points={pts.map((p) => `${px(p.x)},${py(p.y)}`).join(' ')} className="fin-shape" />
          {pts.map((p, i) => (
            <circle key={i} cx={px(p.x)} cy={py(p.y)} r={7} className="fin-pt" tabIndex={0}
              onPointerDown={(e) => { (e.target as Element).setPointerCapture(e.pointerId); drag.current = i }} />
          ))}
        </svg>
        <table className="fin-table">
          <thead><tr><th>#</th><th>x ({u})</th><th>y ({u})</th><th /></tr></thead>
          <tbody>
            {pts.map((p, i) => (
              <tr key={i}>
                <td>{i + 1}</td>
                <td><input type="number" step="any" value={toMm(p.x)} disabled={i === 0} aria-label={`Point ${i + 1} x`} onChange={(e) => edit(i, 'x', fromMm(Number(e.target.value)))} /></td>
                <td><input type="number" step="any" value={toMm(p.y)} disabled={i === 0 || i === pts.length - 1} aria-label={`Point ${i + 1} y`} onChange={(e) => edit(i, 'y', fromMm(Number(e.target.value)))} /></td>
                <td className="fin-row-actions">
                  {i < pts.length - 1 ? <button className="icon-btn small" aria-label={`Add a point after ${i + 1}`} data-tip="Add a point after this one" onClick={() => insert(i)}><Icon name="plus" size={12} /></button> : null}
                  {i > 0 && i < pts.length - 1 && pts.length > 3 ? <button className="icon-btn small" aria-label={`Delete point ${i + 1}`} onClick={() => setPts((a) => a.filter((_, j) => j !== i))}><Icon name="x" size={12} /></button> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="bom-add-actions">
        <button className="btn" onClick={() => setPts(orig)}>Reset</button>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={() => { void setFinPoints(id, orig, pts).then((ok) => ok && onClose()) }}>Apply outline</button>
      </div>
    </Modal>
  )
}
