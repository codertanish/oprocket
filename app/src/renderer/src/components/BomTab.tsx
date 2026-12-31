import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { MotorDetail, MotorInfo } from '@shared/types'
import { useStore, toast } from '@/store'
import { rpc } from '@/lib/engine'
import {
  CATEGORIES, buyLinks, safeUrl, emptyOverrides, fmtMass, mergeRows, motorRows, toCsv, toJson, toMarkdown, toText, totalMass, treeRows,
  type BomCategory, type BomOverrides, type BomRow
} from '@/lib/bom'
import { Icon } from './Icon'
import { showContextMenu } from './ContextMenu'

function loadOverrides(key: string): BomOverrides {
  try { return { ...emptyOverrides(), ...(JSON.parse(localStorage.getItem(key) ?? 'null') ?? {}) } } catch { return emptyOverrides() }
}

async function copy(text: string, what: string): Promise<void> {
  try { await window.oprocket.clipboard.write({ text }); toast(`Copied ${what} to the clipboard`, 'success') } catch { toast('Could not copy', 'error') }
}
async function save(name: string, ext: string, label: string, text: string): Promise<void> {
  const p = await window.oprocket.files.saveText(name, ext, label, text)
  if (p) toast(`Saved ${p.split(/[\\/]/).pop()}`, 'success')
}

const TIPS: Record<BomCategory, string> = {
  Motors: 'Motors in the selected flight configuration. Motors are consumables and are sold by impulse class; check your local rules for the class you are buying.',
  Airframe: 'Tubes, cones, fins, rings and bulkheads. Quantities already include fin counts and booster/pod copies.',
  Recovery: 'Parachutes, streamers and shock cords.',
  Hardware: 'Launch lugs, rail buttons and mass components (payloads, ballast, electronics).'
}

export function BomTab(): ReactNode {
  const rocket = useStore((s) => s.rocket)
  const configs = useStore((s) => s.configs)
  const units = useStore((s) => s.units)
  const doc = useStore((s) => s.doc)
  const storeKey = `bom:${doc?.path ?? doc?.name ?? 'untitled'}`
  const [ov, setOv] = useState<BomOverrides>(() => loadOverrides(storeKey))
  const [motorInfo, setMotorInfo] = useState<Map<string, MotorInfo>>(new Map())
  const [buyOpen, setBuyOpen] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)

  useEffect(() => { setOv(loadOverrides(storeKey)) }, [storeKey])
  useEffect(() => { localStorage.setItem(storeKey, JSON.stringify(ov)) }, [ov, storeKey])
  useEffect(() => {
    if (!buyOpen) return
    const close = (): void => setBuyOpen(null)
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [buyOpen])

  const cfg = configs.find((c) => c.selected) ?? configs[0]
  useEffect(() => {
    let alive = true
    for (const m of cfg?.motors ?? []) {
      if (!m.digest || motorInfo.has(m.digest)) continue
      const d = m.digest
      rpc<MotorDetail>('motors.get', { digest: d }).then((r) => { if (alive) setMotorInfo((p) => new Map(p).set(d, r)) }).catch(() => undefined)
    }
    return () => { alive = false }
  }, [cfg, motorInfo])

  const rows = useMemo(() => {
    const auto = [...motorRows(cfg, motorInfo, units), ...(rocket ? treeRows(rocket.tree, units) : [])]
    return mergeRows(auto, ov)
  }, [cfg, motorInfo, rocket, ov, units])
  const hidden = ov.excluded.length

  if (!rocket) return <div className="loading-pane">No design open</div>
  const name = rocket.tree.name || doc?.name || 'Rocket'
  const total = totalMass(rows)

  const patch = (f: (o: BomOverrides) => BomOverrides): void => setOv((o) => f(o))
  const setQty = (r: BomRow, q: number): void => patch((o) => r.custom
    ? { ...o, custom: o.custom.map((c) => (c.key === r.key ? { ...c, qty: q } : c)) }
    : { ...o, qty: { ...o.qty, [r.key]: q } })
  const setField = (r: BomRow, k: 'name' | 'dims' | 'material' | 'url' | 'notes', v: string): void => patch((o) => {
    if (r.custom) return { ...o, custom: o.custom.map((c) => (c.key === r.key ? { ...c, [k]: v } : c)) }
    if (k === 'notes') return { ...o, notes: { ...o.notes, [r.key]: v } }
    if (k === 'url') return { ...o, urls: { ...o.urls, [r.key]: v } }
    return o
  })
  const remove = (r: BomRow): void => patch((o) => r.custom ? { ...o, custom: o.custom.filter((c) => c.key !== r.key) } : { ...o, excluded: [...o.excluded, r.key] })

  const menu = (r: BomRow) => (e: React.MouseEvent): void => showContextMenu(e, [
    { label: 'Copy row', icon: 'copy', onClick: () => void copy(toText(name, [r]).split('\n').slice(2).join('\n').trim(), 'row') },
    { label: 'Open first buy link', icon: 'external', onClick: () => window.open(buyLinks(r)[0].href, '_blank') },
    { separator: true },
    { label: r.custom ? 'Delete part' : 'Remove from list', icon: 'trash', danger: true, onClick: () => remove(r) }
  ])

  const exportJson = toJson(name, rows, units)
  const slug = name.replace(/[^\w-]+/g, '_')

  return (
    <div className="bom">
      <header className="bom-head">
        <div>
          <h1>Parts list</h1>
          <p className="bom-sub">{name} · {rows.reduce((s, r) => s + r.qty, 0)} items · about {fmtMass(units, total)} <span data-tip-title="Total mass" data-tip="Sum of each part’s mass × quantity from OpenRocket, plus motor launch mass. Glue, paint and fillets are not included, so your finished rocket will weigh a bit more." className="qmark">?</span></p>
        </div>
        <div className="bom-actions">
          <button className="btn" onClick={() => void copy(toText(name, rows), 'the parts list')} data-tip="Plain text, ready to paste into a message or a note."><Icon name="copy" size={14} />Copy</button>
          <button className="btn" onClick={() => void copy(toMarkdown(name, rows), 'Markdown')} data-tip="A Markdown table per category, with search links.">Copy Markdown</button>
          <button className="btn" onClick={() => void copy(exportJson, 'JSON')} data-tip="Structured data for scripts, or to hand to an agent.">Copy JSON</button>
          <button className="btn" onClick={() => void save(`${slug}-parts`, 'json', 'JSON', exportJson)}><Icon name="download" size={14} />Save JSON</button>
          <button className="btn" onClick={() => void save(`${slug}-parts`, 'csv', 'CSV', toCsv(rows))} data-tip="Opens in Excel, Numbers or Google Sheets.">Save CSV</button>
        </div>
      </header>

      <div className="bom-note"><Icon name="info" size={14} />
        <span>Buy links search the shop for the part by name; they are not product pages, so check the size before ordering. Paste an exact product link into a row to save it.</span>
      </div>

      <div className="bom-body">
        {CATEGORIES.map((cat) => {
          const rs = rows.filter((r) => r.category === cat)
          if (!rs.length) return null
          return (
            <section key={cat} className="bom-sec">
              <h2 data-tip={TIPS[cat]} data-tip-title={cat}>{cat} <span className="bom-count">{rs.reduce((s, r) => s + r.qty, 0)}</span></h2>
              <table className="bom-table">
                <thead><tr><th className="q">Qty</th><th>Part</th><th>Dimensions</th><th>Material / info</th><th>Notes</th><th className="b">Buy</th></tr></thead>
                <tbody>
                  {rs.map((r) => (
                    <tr key={r.key} onContextMenu={menu(r)} className={r.custom ? 'custom' : ''}>
                      <td className="q"><input type="number" min={0} value={r.qty} aria-label={`Quantity of ${r.name}`} onChange={(e) => setQty(r, Math.max(0, Math.round(Number(e.target.value) || 0)))} /></td>
                      <td>
                        {r.custom ? <input className="txt" value={r.name} onChange={(e) => setField(r, 'name', e.target.value)} aria-label="Part name" /> : <b>{r.name}</b>}
                        <div className="bom-type">{r.type}{r.manufacturer ? ` · ${r.manufacturer}${r.partNo ? ' ' + r.partNo : ''}` : ''}{r.custom ? ' · custom' : ''}</div>
                      </td>
                      <td>{r.custom ? <input className="txt" value={r.dims} onChange={(e) => setField(r, 'dims', e.target.value)} placeholder="e.g. 24 mm × 100 mm" aria-label="Dimensions" /> : r.dims}</td>
                      <td>{r.custom ? <input className="txt" value={r.material} onChange={(e) => setField(r, 'material', e.target.value)} aria-label="Material" /> : r.material}</td>
                      <td><input className="txt" value={r.notes} onChange={(e) => setField(r, 'notes', e.target.value)} placeholder="add a note" aria-label="Notes" /></td>
                      <td className="b" onMouseDown={(e) => e.stopPropagation()}>
                        <div className="buy">
                          <a className="btn small" href={buyLinks(r)[0].href} target="_blank" rel="noreferrer">{safeUrl(r.url) ? 'Open link' : 'Find'}<Icon name="external" size={12} /></a>
                          <button className="icon-btn small" aria-label="More shops" aria-expanded={buyOpen === r.key} onClick={() => setBuyOpen(buyOpen === r.key ? null : r.key)}><Icon name="down" size={12} /></button>
                          {buyOpen === r.key ? (
                            <div className="buy-menu" role="menu">
                              {buyLinks(r).map((l) => <a key={l.id} role="menuitem" href={l.href} target="_blank" rel="noreferrer">{l.label}</a>)}
                              <label className="buy-own">Your link<input className="txt" value={r.url} placeholder="https://…" onChange={(e) => setField(r, 'url', e.target.value)} /></label>
                            </div>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )
        })}

        {adding ? <AddPart onCancel={() => setAdding(false)} onAdd={(r) => { patch((o) => ({ ...o, custom: [...o.custom, r] })); setAdding(false) }} /> : (
          <div className="bom-foot">
            <button className="btn primary" onClick={() => setAdding(true)}><Icon name="plus" size={14} />Add custom part</button>
            {hidden ? <button className="btn" onClick={() => patch((o) => ({ ...o, excluded: [] }))}>Restore {hidden} hidden {hidden === 1 ? 'row' : 'rows'}</button> : null}
            <span className="bom-hint">Right-click a row to remove it.</span>
          </div>
        )}
      </div>
    </div>
  )
}

function AddPart({ onAdd, onCancel }: { onAdd: (r: BomRow) => void; onCancel: () => void }): ReactNode {
  const [f, setF] = useState({ name: '', category: 'Hardware' as BomCategory, qty: 1, dims: '', material: '', url: '', notes: '' })
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]): void => setF((p) => ({ ...p, [k]: v }))
  const submit = (): void => {
    if (!f.name.trim()) return
    onAdd({ key: `custom:${Date.now()}`, category: f.category, name: f.name.trim(), type: 'Custom part', qty: f.qty, dims: f.dims.trim(), material: f.material.trim(), manufacturer: '', partNo: '', url: f.url.trim(), notes: f.notes.trim(), custom: true, massEach: null })
  }
  return (
    <form className="bom-add" onSubmit={(e) => { e.preventDefault(); submit() }}>
      <h2>Add a custom part</h2>
      <div className="bom-add-grid">
        <label>Name<input autoFocus className="txt" value={f.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. 18 in Fruity Chutes parachute" /></label>
        <label>Category<select value={f.category} onChange={(e) => set('category', e.target.value as BomCategory)}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label>Quantity<input className="txt" type="number" min={1} value={f.qty} onChange={(e) => set('qty', Math.max(1, Math.round(Number(e.target.value) || 1)))} /></label>
        <label>Dimensions<input className="txt" value={f.dims} onChange={(e) => set('dims', e.target.value)} placeholder="e.g. 24 mm × 100 mm, 3 mm thick" /></label>
        <label>Material<input className="txt" value={f.material} onChange={(e) => set('material', e.target.value)} placeholder="e.g. Fibreglass" /></label>
        <label>Link (optional)<input className="txt" value={f.url} onChange={(e) => set('url', e.target.value)} placeholder="https://…" /></label>
        <label className="wide">Notes<input className="txt" value={f.notes} onChange={(e) => set('notes', e.target.value)} /></label>
      </div>
      <div className="bom-add-actions"><button type="button" className="btn" onClick={onCancel}>Cancel</button><button className="btn primary" disabled={!f.name.trim()}>Add to list</button></div>
    </form>
  )
}
