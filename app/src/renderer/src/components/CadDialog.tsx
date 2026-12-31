import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { analyzeCad, buildDesign, exportCad, EXPORT_FORMATS, NAMING, detectFormat } from '@oprocket/cad'
import type { CadAxis, ExportFormat, ImportPart, ImportPlan, PartStatus, RocketNode } from '@oprocket/cad'
import type { CadFileIn, CadFileOut } from '@shared/types'
import { useStore, toast, adoptDoc, guardDirty } from '@/store'
import { rpc, errMsg } from '@/lib/engine'
import { closeCad, useCadUi } from '@/lib/cadUi'
import { Icon } from './Icon'
import { Modal } from './Modal'
import '@/styles/cad.css'

/** Mounted once in App: shows whichever CAD dialog is open. */
export function CadDialogs(): ReactNode {
  const mode = useCadUi((s) => s.mode)
  const file = useCadUi((s) => s.file)
  if (mode === 'export') return <ExportDialog />
  if (mode === 'import' && file) return <ImportDialog file={file} />
  return null
}

// ------------------------------------------------------------------------------------------------ shared pieces

const AXIS_CHOICES: { id: CadAxis; label: string }[] = [
  { id: '+X', label: '+X  (default: rocket lies along X, nose tip at the origin)' },
  { id: '-Z', label: '−Z  (rocket stands nose-up in a Z-up CAD, nose tip at the origin)' },
  { id: '+Z', label: '+Z  (nose down)' },
  { id: '-X', label: '−X' },
  { id: '+Y', label: '+Y' },
  { id: '-Y', label: '−Y  (nose-up in a Y-up CAD)' }
]

const FORMATS: { id: ExportFormat; title: string; text: string }[] = [
  { id: 'step', title: 'STEP: solid parts (recommended for Onshape)', text: 'One named solid per component: hollow tubes with their walls, real nose cone and transition profiles, fins with thickness, rings and bulkheads. Opens in Onshape, Fusion, SolidWorks, FreeCAD…' },
  { id: 'stl', title: 'STL: one file, every part', text: 'A triangle mesh with one named solid per part (for slicers and viewers).' },
  { id: 'stl-parts', title: 'STL: one file per part', text: 'A folder of binary STL files, one per component (for printing parts separately).' },
  { id: 'dxf', title: 'DXF: flat profiles', text: 'Fins, centering rings, bulkheads and engine blocks laid out flat, in millimetres (for laser cutting or a CAD sketch).' },
  { id: 'svg', title: 'SVG: flat profiles', text: 'The same flat profiles as a vector drawing.' },
  { id: 'csv', title: 'CSV: parts table', text: 'Name, type, position and dimensions of every part (a spreadsheet or a BOM).' }
]

function Chip({ tone, children }: { tone?: 'good' | 'warn' | 'bad'; children: ReactNode }): ReactNode {
  return <span className={'cad-chip' + (tone ? ' ' + tone : '')}>{children}</span>
}

function RulesTable(): ReactNode {
  const copy = async (): Promise<void> => {
    try { await window.oprocket.clipboard.write({ text: NAMING.markdown() }); toast('Copied the naming rules', 'success') } catch { toast('Could not copy', 'error') }
  }
  return (
    <details className="cad-rules">
      <summary>How to name parts in your CAD model</summary>
      <p className="cad-lead">Name each part <code>PREFIX_Label</code>, for example <code>BT_Airframe</code>, <code>NC_Nose cone</code> or <code>FIN_Main[count=3]</code>. The prefix picks the OpenRocket component, the label becomes its name, and optional <code>[key=value]</code> hints at the end override what is measured. Prefixes are not case sensitive.</p>
      <div className="cad-table-wrap">
        <table className="cad-table">
          <thead><tr><th>Prefix</th><th>Component</th><th>Meaning</th></tr></thead>
          <tbody>
            {NAMING.PREFIXES.map((p) => <tr key={p.prefix}><td><code>{p.prefix}_</code></td><td>{p.type ?? 'not imported'}</td><td className="sum">{p.what}</td></tr>)}
          </tbody>
        </table>
      </div>
      <div className="cad-table-wrap">
        <table className="cad-table">
          <thead><tr><th>Hint</th><th>Used by</th><th>Meaning</th></tr></thead>
          <tbody>
            {NAMING.HINTS.map((h) => <tr key={h.key}><td><code>{h.key}=</code></td><td>{h.applies.join(', ')}</td><td className="sum">{h.what}</td></tr>)}
          </tbody>
        </table>
      </div>
      <div className="cad-rules-actions"><button className="btn small" onClick={() => void copy()}><Icon name="copy" size={13} /> Copy rules as text</button></div>
    </details>
  )
}

// ------------------------------------------------------------------------------------------------ export

function ExportDialog(): ReactNode {
  const rocket = useStore((s) => s.rocket)
  const [format, setFormat] = useState<ExportFormat>('step')
  const [axis, setAxis] = useState<CadAxis>('+X')
  const [smooth, setSmooth] = useState(true)
  const [internals, setInternals] = useState(true)
  const [busy, setBusy] = useState(false)
  const tree = rocket?.tree as unknown as RocketNode | undefined

  // what would be written (names, skipped components): a cheap pass, no geometry files
  const preview = useMemo(() => {
    if (!tree) return null
    try { return { ok: exportCad(tree, { format: 'csv', internals }) } } catch (e) { return { error: errMsg(e) } }
  }, [tree, internals])
  const okPreview = preview && 'ok' in preview ? preview.ok : null

  const run = async (): Promise<void> => {
    if (!tree) return
    setBusy(true)
    try {
      // let the dialog repaint before the (synchronous) geometry work
      await new Promise((r) => setTimeout(r, 30))
      const out = exportCad(tree, { format, axis, smooth, internals })
      const files: CadFileOut[] = out.files.map((f) => (f.bytes ? { name: f.name, bytes: f.bytes } : { name: f.name, text: f.text }))
      const paths = await window.oprocket.cad.saveFiles(files)
      if (!paths) return
      toast(paths.length === 1 ? `Exported ${paths[0].split(/[\\/]/).pop()}` : `Exported ${paths.length} files`, 'success')
      for (const w of out.warnings.slice(0, 2)) toast(w, 'info', 7000)
      closeCad()
    } catch (e) { toast(`Export failed: ${errMsg(e)}`, 'error') } finally { setBusy(false) }
  }

  const stepLike = format === 'step' || format === 'stl' || format === 'stl-parts'
  return (
    <Modal
      title="Export to CAD" onClose={closeCad} width={680}
      footer={<><button className="btn" onClick={closeCad}>Cancel</button><button className="btn primary" disabled={busy || !okPreview?.parts.length} onClick={() => void run()}>{busy ? 'Exporting…' : 'Export…'}</button></>}
    >
      <div className="cad-b">
        <div className="cad-sec">
          <h3>Format</h3>
          <div className="cad-opts" role="radiogroup" aria-label="Export format">
            {FORMATS.map((f) => (
              <label key={f.id} className={'cad-opt' + (format === f.id ? ' on' : '')}>
                <input type="radio" name="cad-format" checked={format === f.id} onChange={() => setFormat(f.id)} />
                <b>{f.title}</b><span>{f.text}</span>
              </label>
            ))}
          </div>
        </div>
        {stepLike ? (
          <div className="cad-sec">
            <h3>Orientation</h3>
            <div className="cad-row">
              <label htmlFor="cad-axis">Nose to tail</label>
              <select id="cad-axis" value={axis} onChange={(e) => setAxis(e.target.value as CadAxis)}>
                {AXIS_CHOICES.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
              </select>
            </div>
            {format === 'step' ? (
              <>
                <label className="cad-check"><input type="checkbox" checked={smooth} onChange={(e) => setSmooth(e.target.checked)} /><span>Smooth nose cone and transition surfaces<small>A true curved (B-spline) profile. Turn off for straight-sided facets.</small></span></label>
              </>
            ) : null}
            <label className="cad-check"><input type="checkbox" checked={internals} onChange={(e) => setInternals(e.target.checked)} /><span>Include parachutes, shock cords and mass components<small>Written as simple solids of their packed size, so they can be found and moved in CAD.</small></span></label>
          </div>
        ) : null}
        <div className="cad-note"><Icon name="info" size={14} /><span>Units are millimetres. The nose tip is at the origin{stepLike ? <> and the rocket runs along <b>{axis.replace('-', '−')}</b></> : null}. Part names follow the naming rules below, so the file can come back into OPRocket.</span></div>
        {preview && 'error' in preview ? <div className="cad-bad" role="alert">{preview.error}</div> : null}
        {okPreview ? (
          <details className="cad-rules">
            <summary>{okPreview.parts.length} part{okPreview.parts.length === 1 ? '' : 's'} will be written{okPreview.skipped.length ? `, ${okPreview.skipped.length} skipped` : ''}</summary>
            <div className="cad-table-wrap">
              <table className="cad-table">
                <thead><tr><th>Name in the file</th><th>OpenRocket component</th></tr></thead>
                <tbody>{okPreview.parts.map((p, i) => <tr key={i}><td className="nm">{p.name}</td><td className="sum">{p.type}</td></tr>)}</tbody>
              </table>
            </div>
            {okPreview.skipped.length ? <div className="cad-warn" style={{ marginTop: 8 }}>{okPreview.skipped.map((s, i) => <div key={i}>{s.name} ({s.type}): {s.reason}</div>)}</div> : null}
          </details>
        ) : null}
        <RulesTable />
        <p className="cad-lead">{EXPORT_FORMATS[format].label}. Step-by-step instructions for Onshape are in <code>docs/CAD.md</code>.</p>
      </div>
    </Modal>
  )
}

// ------------------------------------------------------------------------------------------------ import

const STATUS: Record<PartStatus, { label: string; tone?: 'good' | 'warn' | 'bad' }> = {
  matched: { label: 'Recognised', tone: 'good' },
  guessed: { label: 'Guessed', tone: 'warn' },
  unmatched: { label: 'Not recognised', tone: 'warn' },
  ignored: { label: 'Ignored' },
  merged: { label: 'Part of a set', tone: 'good' },
  error: { label: 'Problem', tone: 'bad' }
}

const UNIT_CHOICES = [['auto', 'From the file'], ['mm', 'Millimetres'], ['cm', 'Centimetres'], ['m', 'Metres'], ['in', 'Inches'], ['ft', 'Feet']] as const

function ImportDialog({ file }: { file: CadFileIn }): ReactNode {
  const catalog = useStore((s) => s.catalog)
  const format = useMemo(() => detectFormat(file.name, file.text), [file])
  const isStep = format === 'step'
  const baseName = file.name.replace(/\.[A-Za-z0-9]+$/, '')
  const [axis, setAxis] = useState<'auto' | CadAxis>('auto')
  const [units, setUnits] = useState<string>(isStep ? 'auto' : 'mm')
  const [unmatched, setUnmatched] = useState<'skip' | 'mass' | 'guess'>('skip')
  const [overrides, setOverrides] = useState<Record<string, string>>({})
  const [name, setName] = useState('')
  const [phase, setPhase] = useState<'review' | 'busy' | 'done'>('review')
  const [done, setDone] = useState<{ created: number; failed: { name: string; reason: string }[]; warnings: string[] } | null>(null)

  const analysis = useMemo(() => {
    try {
      const options = {
        axis, origin: 'auto' as const, units: (isStep ? units : 'auto') as 'auto', unmatched: unmatched === 'mass' ? ('mass' as const) : ('skip' as const), useGuesses: unmatched === 'guess',
        lengthUnit: (isStep ? 'mm' : units) as 'mm', typeOverrides: overrides
      }
      return { plan: analyzeCad({ text: file.text, fileName: file.name, format: format ?? undefined }, options) as ImportPlan }
    } catch (e) { return { error: errMsg(e) } }
  }, [file, format, isStep, axis, units, unmatched, overrides])
  const plan = 'plan' in analysis ? analysis.plan : null
  useEffect(() => { if (plan && !name) setName(plan.name || baseName) }, [plan, name, baseName])

  const typeLabel = (t?: string): string => (t ? catalog.find((c) => c.type === t)?.label ?? t : '')
  const included = plan?.parts.filter((p) => p.include).length ?? 0

  const create = async (): Promise<void> => {
    if (!plan) return
    if (!(await guardDirty())) return
    setPhase('busy')
    try {
      await new Promise((r) => setTimeout(r, 30))
      const title = name.trim() || plan.name
      const built = await buildDesign(plan, (m, p) => rpc(m, p), { name: title })
      await adoptDoc(built.docId, title, built.warnings)
      setDone({ created: built.created.length, failed: built.failed.map((f) => ({ name: f.name, reason: f.reason })), warnings: [...plan.warnings, ...built.warnings] })
      setPhase('done')
      toast(`Created “${title}” from ${file.name}`, 'success')
    } catch (e) {
      toast(`Import failed: ${errMsg(e)}`, 'error')
      setPhase('review')
    }
  }

  if (phase === 'done' && done) {
    return (
      <Modal title="Design created" onClose={closeCad} width={560} footer={<button className="btn primary" onClick={closeCad}>Done</button>}>
        <div className="cad-done">
          <p>{done.created} component{done.created === 1 ? '' : 's'} created from <b>{file.name}</b>. The design is open and not saved yet.</p>
          {done.failed.length ? <div className="cad-bad" role="alert">{done.failed.map((f, i) => <div key={i}><b>{f.name}</b>: {f.reason}</div>)}</div> : null}
          {done.warnings.length ? <div className="cad-warn">{done.warnings.map((w, i) => <div key={i}>{w}</div>)}</div> : null}
          <p className="cad-lead">Check the stack order, positions and masses in the Design tab. Parts that were not recognised were not imported; rename them in CAD (see the naming rules) and import again.</p>
        </div>
      </Modal>
    )
  }

  return (
    <Modal
      title="Import from CAD" onClose={closeCad} width={920}
      footer={<><button className="btn" onClick={closeCad} disabled={phase === 'busy'}>Cancel</button><button className="btn primary" disabled={phase === 'busy' || !included} onClick={() => void create()}>{phase === 'busy' ? 'Creating…' : `Create design from ${included} part${included === 1 ? '' : 's'}`}</button></>}
    >
      <div className="cad-b">
        <div className="cad-facts">
          <span>File <b>{file.name}</b></span>
          {plan ? <>
            <span>{isStep ? `STEP, ${plan.source.unit}` : 'Parts table'}</span>
            {isStep ? <span>Nose to tail <b>{plan.source.axis.replace('-', '−')}</b>{plan.source.axisDetected ? ' (detected)' : ''}</span> : null}
            <span><b>{plan.counts.imported}</b> of {plan.counts.total} parts will be imported</span>
            {plan.counts.unmatched ? <span><b>{plan.counts.unmatched}</b> not recognised</span> : null}
            {plan.counts.errors ? <span><b>{plan.counts.errors}</b> with problems</span> : null}
          </> : null}
        </div>

        {'error' in analysis ? <div className="cad-bad" role="alert">{analysis.error}</div> : null}
        {plan?.warnings.length ? <div className="cad-warn">{plan.warnings.map((w, i) => <div key={i}>{w}</div>)}</div> : null}

        <div className="cad-sec">
          <div className="cad-row">
            <label htmlFor="cad-name">Design name</label>
            <input id="cad-name" type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder={baseName} />
          </div>
          <div className="cad-row">
            {isStep ? (
              <>
                <label htmlFor="cad-iaxis">Nose to tail</label>
                <select id="cad-iaxis" value={axis} onChange={(e) => setAxis(e.target.value as 'auto' | CadAxis)}>
                  <option value="auto">Detect from the parts</option>
                  {AXIS_CHOICES.map((a) => <option key={a.id} value={a.id}>{a.id.replace('-', '−')}</option>)}
                </select>
              </>
            ) : null}
            <label htmlFor="cad-units">{isStep ? 'Units' : 'Lengths are in'}</label>
            <select id="cad-units" value={units} onChange={(e) => setUnits(e.target.value)}>
              {UNIT_CHOICES.filter(([id]) => isStep || id !== 'auto').map(([id, l]) => <option key={id} value={id}>{l}</option>)}
            </select>
            <label htmlFor="cad-unm">Parts without a prefix</label>
            <select id="cad-unm" value={unmatched} onChange={(e) => setUnmatched(e.target.value as 'skip' | 'mass' | 'guess')}>
              <option value="skip">Leave out (listed below)</option>
              <option value="mass">Import as mass components</option>
              {isStep ? <option value="guess">Guess the type from the shape</option> : null}
            </select>
          </div>
        </div>

        {plan ? (
          <div className="cad-table-wrap">
            <table className="cad-table">
              <thead><tr><th>Status</th><th>Part in the file</th><th>Becomes</th><th>Component type</th></tr></thead>
              <tbody>
                {plan.parts.map((p) => <PartRow key={p.key} p={p} typeLabel={typeLabel} override={overrides[p.key] ?? ''} onOverride={(v) => setOverrides((o) => { const n = { ...o }; if (v) n[p.key] = v; else delete n[p.key]; return n })} />)}
              </tbody>
            </table>
          </div>
        ) : null}
        <RulesTable />
      </div>
    </Modal>
  )
}

function PartRow({ p, typeLabel, override, onOverride }: { p: ImportPart; typeLabel: (t?: string) => string; override: string; onOverride: (v: string) => void }): ReactNode {
  const st = STATUS[p.status]
  const off = !p.include
  return (
    <tr className={off ? 'off' : ''}>
      <td><Chip tone={st.tone}>{st.label}</Chip></td>
      <td className="nm">{p.name}{p.prefix && p.label && p.label !== p.name ? <small>{p.prefix}_ · {p.label}</small> : null}</td>
      <td className="sum">
        {p.include ? <><b style={{ color: 'var(--ink)' }}>{typeLabel(p.type)}</b>{p.summary ? ` · ${p.summary}` : ''}</> : null}
        {p.messages.map((m, i) => <i key={i}>{m}</i>)}
      </td>
      <td>
        <select value={override} onChange={(e) => onOverride(e.target.value)} aria-label={`Component type for ${p.name}`}>
          <option value="">By name</option>
          {NAMING.PREFIXES.map((x) => <option key={x.prefix} value={x.prefix}>{x.prefix === 'IGNORE' ? 'Ignore this part' : `${x.prefix}_ ${typeLabel(x.type ?? undefined)}`}</option>)}
        </select>
      </td>
    </tr>
  )
}
