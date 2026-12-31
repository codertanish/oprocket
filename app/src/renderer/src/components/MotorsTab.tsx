import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { MotorSet, TreeNode } from '@shared/types'
import { useStore, assignMotor, toast, select } from '@/store'
import { flatten } from '@/lib/scene'
import { rpc, errMsg } from '@/lib/engine'
import { trim } from '@/lib/units'
import { CLASSES, DIAMETERS, innerDiameterMm, suggestDiameter } from '@/lib/motors'
import { motorDrag } from '@/lib/dnd'
import { powerClassTip, POWER_OVERVIEW } from '@/lib/motors'
import { Icon } from './Icon'
import { ConfigPane } from './ConfigPane'
import { MotorPanel } from './MotorPanel'
import { Modal } from './Modal'
import { MiniRocket } from './MiniRocket'
import { showContextMenu } from './ContextMenu'

const keyOf = (s: MotorSet): string => `${s.manufacturer}|${s.designation}|${s.diameter}`

function Select({ label, value, onChange, children, tip }: { tip?: string; label: string; value: string; onChange: (v: string) => void; children: ReactNode }): ReactNode {
  return (
    <label className="filter"><span data-tip={tip} data-tip-title={tip ? label : undefined}>{label}{tip ? <i className="qmark">?</i> : null}</span>
      <div className="selwrap"><select className="fsel" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>{children}</select><Icon name="chevD" size={12} className="selchev" /></div>
    </label>
  )
}

export function MotorsTab(): ReactNode {
  const tree = useStore((s) => s.rocket?.tree)
  const summary = useStore((s) => s.rocket?.summary)
  const configs = useStore((s) => s.configs)
  const selectedId = useStore((s) => s.selectedId)
  const dragMotors = useStore((s) => s.dragMotors)

  const mounts = useMemo(() => {
    if (!tree) return []
    return flatten(tree).filter((n) => n.properties.some((p) => p.name === 'motorMount' && !p.readOnly))
      .sort((a, b) => Number(!!b.motorMount) - Number(!!a.motorMount))
  }, [tree])
  const cfg = configs.find((c) => c.id === summary?.configId) ?? configs.find((c) => c.selected)
  const [mountId, setMountId] = useState<string | null>(null)
  const mount: TreeNode | null = mounts.find((m) => m.id === mountId) ?? mounts.find((m) => m.id === selectedId) ?? mounts.find((m) => m.motorMount) ?? mounts[0] ?? null

  const [query, setQuery] = useState('')
  const [diam, setDiam] = useState<number | null>(null)
  const [cls, setCls] = useState<string | null>(null)
  const [sets, setSets] = useState<MotorSet[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [setKey, setSetKey] = useState<string | null>(null)
  const [dropped, setDropped] = useState<{ set: MotorSet; mountId: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const seq = useRef(0)
  const lastMount = useRef<string | null>(null)

  // preselect the size filter that fits the mount
  useEffect(() => {
    if (!mount || lastMount.current === mount.id) return
    lastMount.current = mount.id
    setDiam(suggestDiameter(innerDiameterMm(mount)))
  }, [mount])

  useEffect(() => {
    const my = ++seq.current
    setLoading(true)
    const t = setTimeout(async () => {
      try {
        const r = await rpc<{ results: MotorSet[]; totalMatches: number }>('motors.search', {
          ...(query.trim() ? { query: query.trim() } : {}), ...(diam ? { diameterMm: diam } : {}), ...(cls ? { impulseClass: cls } : {}), limit: 80
        })
        if (my !== seq.current) return
        setSets(r.results); setTotal(r.totalMatches)
      } catch (e) { if (my === seq.current) toast(errMsg(e), 'error') } finally { if (my === seq.current) setLoading(false) }
    }, 180)
    return () => clearTimeout(t)
  }, [query, diam, cls])

  if (!tree || !summary) return null
  const curSet = sets.find((s) => keyOf(s) === setKey) ?? null
  const mountName = mount?.name ?? 'a motor mount'
  const hasHere = (id: string): boolean => !!cfg?.motors.some((x) => x.mountComponentId === id)
  const filtersOn = !!(query.trim() || diam || cls)

  const add = async (mountIdTo: string, digest: string, delay: number, name: string, toName: string): Promise<boolean> => {
    setBusy(true)
    try {
      const ok = await assignMotor(mountIdTo, digest, delay, cfg?.id ?? null)
      if (ok) toast(`${name} added to ${toName}`, 'success', 2200)
      return ok
    } finally { setBusy(false) }
  }

  const dropMount = dropped ? mounts.find((m) => m.id === dropped.mountId) ?? null : null

  return (
    <div className="split motors">
      <ConfigPane mounts={mounts} cfg={cfg} mountId={mount?.id ?? null} onPickMount={setMountId}
        onDropMotor={(id) => { const s = sets.find((x) => keyOf(x) === motorDrag.key); motorDrag.key = null; if (s) setDropped({ set: s, mountId: id }) }} />

      <section className="pane surface browser" aria-label="Motor browser">
        <MiniRocket tree={tree} mounts={mounts} cfg={cfg} mountId={mount?.id ?? null} onPick={(id) => { setMountId(id); select(id) }}
          onDropMotor={(id) => { const s = sets.find((x) => keyOf(x) === motorDrag.key); motorDrag.key = null; if (s) setDropped({ set: s, mountId: id }) }} />
        <div className="search-bar">
          <div className="search-input">
            <Icon name="search" size={15} />
            <input className="txt" placeholder="Search motors, e.g. C6, Estes, G79" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search motors" />
          </div>
          <div className="filters">
            <Select label="Size" value={diam === null ? '' : String(diam)} onChange={(v) => setDiam(v ? Number(v) : null)}>
              <option value="">Any size</option>
              {DIAMETERS.map((d) => <option key={d} value={d}>{d} mm{mount && suggestDiameter(innerDiameterMm(mount)) === d ? ` – fits ${mount.name}` : ''}</option>)}
            </Select>
            <Select tip={POWER_OVERVIEW} label="Power" value={cls ?? ''} onChange={(v) => setCls(v || null)}>
              <option value="">Any power</option>
              {CLASSES.map((c) => <option key={c} value={c}>Class {c}</option>)}
            </Select>
            {filtersOn ? <button className="btn small ghost" onClick={() => { setQuery(''); setDiam(null); setCls(null) }}>Clear</button> : null}
          </div>
          {dragMotors ? <div className="drag-hint"><Icon name="grip" size={14} /> Drag mode is on – drag a motor onto a mount (on the rocket above or in the list at the left), then choose its details.</div> : null}
        </div>
        <div className="mcount">{loading ? 'Searching…' : `${total} motor${total === 1 ? '' : 's'}${total > sets.length ? ` · showing the first ${sets.length}` : ''}`}</div>
        <div className="pane-scroll" role="listbox" aria-label="Motor results">
          {sets.map((s) => {
            const k = keyOf(s)
            return (
              <button key={k} role="option" aria-selected={k === setKey} className={'mrow' + (k === setKey ? ' sel' : '') + (dragMotors ? ' draggable' : '')}
                draggable={dragMotors}
                onDragStart={(e) => { motorDrag.key = k; e.dataTransfer.effectAllowed = 'copy'; e.dataTransfer.setData('text/plain', s.commonName || s.designation); setSetKey(k) }}
                onDragEnd={() => { motorDrag.key = null }}
                onContextMenu={(e) => { setSetKey(k); showContextMenu(e, [
                  ...mounts.map((m) => ({ label: `Add to ${m.name}…`, icon: 'motor', onClick: () => setDropped({ set: s, mountId: m.id }) })),
                  ...(mounts.length ? [] : [{ label: 'No motor mount in this rocket', disabled: true }])
                ]) }}
                onClick={() => setSetKey(k)}
                onDoubleClick={() => { if (mount && !dragMotors) setDropped({ set: s, mountId: mount.id }) }}>
                {dragMotors ? <Icon name="grip" size={14} className="grip" /> : null}
                <span className="mn"><b>{s.commonName || s.designation}</b><span>{s.manufacturer} · {trim(s.diameter * 1000, 0)} mm</span></span>
                <span className="mimp tnum">{trim(s.totalImpulse, 1)} Ns</span>
                <span className="cls-badge" data-tip-title={powerClassTip(s.impulseClass).title} data-tip={powerClassTip(s.impulseClass).text}>{s.impulseClass}</span>
              </button>
            )
          })}
          {!loading && sets.length === 0 ? <div className="empty-state"><h3>No motors match</h3><p>Try a different size or power class, or clear the search.</p></div> : null}
        </div>
      </section>

      <aside className="pane" aria-label="Motor details">
        {!curSet ? (
          <div className="empty-state"><Icon name="motor" size={28} />
            <h3>Pick a motor</h3>
            <p>{dragMotors ? <>Drag a motor from the list onto “{mountName}”, or click one to preview its thrust curve.</> : <>Click a motor to see its thrust curve, then add it to “{mountName}”. Double-click a motor to add it right away.</>}</p>
          </div>
        ) : (
          <div className="pane-scroll">
            <MotorPanel key={setKey} set={curSet} mount={mount} busy={busy}
              confirmLabel={mount ? `${hasHere(mount.id) ? 'Replace motor in' : 'Add to'} ${mount.name}` : 'Choose a motor mount first'}
              onConfirm={(digest, delay) => { if (mount) void add(mount.id, digest, delay, curSet.commonName || curSet.designation, mount.name) }} />
          </div>
        )}
      </aside>

      {dropped ? (
        <Modal title={`Add to ${dropMount?.name ?? 'mount'}`} width={420} onClose={() => setDropped(null)}>
          <p className="muted small" style={{ margin: '-4px 0 6px' }}>Choose the exact motor details, then confirm.</p>
          <MotorPanel key={keyOf(dropped.set)} set={dropped.set} mount={dropMount} compact busy={busy}
            confirmLabel={dropMount && hasHere(dropMount.id) ? `Replace motor in ${dropMount.name}` : `Add to ${dropMount?.name ?? 'mount'}`}
            onConfirm={(digest, delay) => { if (dropMount) void add(dropMount.id, digest, delay, dropped.set.commonName || dropped.set.designation, dropMount.name).then((ok) => { if (ok) setDropped(null) }) }} />
          <div className="modal-cancel"><button className="btn ghost small" onClick={() => setDropped(null)}>Cancel</button></div>
        </Modal>
      ) : null}
    </div>
  )
}
