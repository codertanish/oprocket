import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { FlightConfig, TreeNode } from '@shared/types'
import { useStore, setSeparation, setIgnition, selectConfig, createConfig, renameConfig, deleteConfig, duplicateConfig, clearMotor, select } from '@/store'
import { formatQty, trim, unitDef } from '@/lib/units'
import { innerDiameterMm, delayText, motorLabel } from '@/lib/motors'
import { motorDrag } from '@/lib/dnd'
import { Icon } from './Icon'
import { Popover } from './Popover'
import { showContextMenu } from './ContextMenu'

function summaryOf(c: FlightConfig): string {
  if (!c.motors.length) return 'No motors yet'
  // an automatic name already lists the motors, so describe the mounts instead
  if (!c.nameOverridden) return c.motors.length === 1 ? `1 motor in ${c.motors[0].mountName}` : `${c.motors.length} motors`
  return c.motors.map(motorLabel).join(' + ')
}

function ConfigRow({ c, active, canDelete }: { c: FlightConfig; active: boolean; canDelete: boolean }): ReactNode {
  const [menu, setMenu] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  return (
    <div className={'cfg' + (active ? ' sel' : '')} onDoubleClick={() => setRenaming(true)}
      onContextMenu={(e) => showContextMenu(e, [
        { label: 'Use this configuration', icon: 'check', disabled: active, onClick: () => void selectConfig(c.id) },
        { label: 'Rename…', icon: 'file', shortcut: 'F2', onClick: () => setRenaming(true) },
        { label: 'Duplicate', icon: 'dup', onClick: () => void duplicateConfig(c.id) },
        { separator: true },
        { label: 'Delete', icon: 'trash', shortcut: 'Del', danger: true, disabled: !canDelete, onClick: () => void deleteConfig(c.id) }
      ])}
      onKeyDown={(e) => { if (e.key === 'Delete' && canDelete && !renaming) { e.preventDefault(); void deleteConfig(c.id) } if (e.key === 'F2') setRenaming(true) }}>
      <button className="cfg-main" onClick={() => void selectConfig(c.id)} aria-pressed={active} title="Select this configuration">
        <span className={'status-dot ' + (c.hasMotors ? 'ok' : 'none')} />
        <span className="cfg-text">
          {renaming ? (
            <input className="rename" autoFocus defaultValue={c.nameOverridden ? c.name : ''} placeholder="Name this configuration"
              onClick={(e) => e.stopPropagation()} onFocus={(e) => e.currentTarget.select()}
              onBlur={(e) => { setRenaming(false); const v = e.currentTarget.value.trim(); if (v !== (c.nameOverridden ? c.name : '')) void renameConfig(c.id, v) }}
              onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setRenaming(false) } }} />
          ) : <b>{c.name || 'Configuration'}</b>}
          <small>{summaryOf(c)}</small>
        </span>
      </button>
      <button ref={btn} className="icon-btn cfg-more" aria-label={`Actions for ${c.name}`} aria-haspopup="menu" aria-expanded={menu} title="Rename, duplicate or delete" onClick={() => setMenu((m) => !m)}>
        <Icon name="more" size={15} />
      </button>
      {menu ? (
        <Popover anchor={btn.current} onClose={() => setMenu(false)} align="right" width={190} label="Configuration actions">
          <button role="menuitem" className="menu-item" onClick={() => { setMenu(false); setRenaming(true) }}><Icon name="file" size={15} /><span>Rename</span><em>F2</em></button>
          <button role="menuitem" className="menu-item" onClick={() => { setMenu(false); void duplicateConfig(c.id) }}><Icon name="dup" size={15} /><span>Duplicate</span></button>
          <button role="menuitem" className="menu-item danger" disabled={!canDelete} title={canDelete ? undefined : 'Can’t delete the only configuration'} onClick={() => { setMenu(false); void deleteConfig(c.id) }}>
            <Icon name="trash" size={15} /><span>Delete</span><em>Del</em>
          </button>
        </Popover>
      ) : null}
    </div>
  )
}

const IGN_LABELS: Record<string, string> = {
  AUTOMATIC: 'Automatically', LAUNCH: 'At launch', EJECTION_CHARGE: 'At ejection of the stage below', BURNOUT: 'At burnout of the stage below', NEVER: 'Never'
}
const SEP_LABELS: Record<string, string> = {
  LAUNCH: 'At launch', IGNITION: 'At motor ignition', BURNOUT: 'At burnout of this stage', EJECTION: 'At ejection charge', UPPER_IGNITION: 'When the next stage lights',
  ALTITUDE_ASCENDING: 'Reaching an altitude (going up)', APOGEE: 'At apogee', ALTITUDE_DESCENDING: 'Reaching an altitude (coming down)', NEVER: 'Never (stay attached)'
}
const nice = (s: string): string => { const t = s.replace(/_/g, ' ').toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1) }

function DelayInput({ value, onCommit, label }: { value: number; onCommit: (v: number) => void; label: string }): ReactNode {
  const [t, setT] = useState(trim(value, 2))
  useEffect(() => setT(trim(value, 2)), [value])
  const commit = (): void => { const v = Number(t); if (Number.isFinite(v) && v >= 0 && v !== value) onCommit(v); else setT(trim(value, 2)) }
  return (
    <label className="delay-in">+<input type="number" min={0} step={0.1} value={t} aria-label={label} onChange={(e) => setT(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />s</label>
  )
}

function StagingPanel({ cfg }: { cfg: FlightConfig }): ReactNode {
  const units = useStore((s) => s.units)
  const seps = cfg.separations ?? []
  if (!seps.length) return null
  const alt = unitDef(units, 'length-m')
  return (
    <div className="staging">
      <div className="pane-h sub-h"><h2>Staging</h2><span className="grow" />
        <span className="muted small" data-tip-title="Stage separation" data-tip="When each stage drops away from the stages above it. Separation normally happens when the lower stage’s motor burns out or its ejection charge fires; you can also choose an altitude or a delay.">?</span>
      </div>
      {seps.map((sp) => (
        <div className="sep-row" key={sp.stageId}>
          <b>{sp.stageName}</b><span className="muted small">{sp.parallel ? 'booster drops away' : 'separates'}</span>
          <select aria-label={`Separation of ${sp.stageName}`} value={sp.event} onChange={(e) => void setSeparation(cfg.id, sp.stageId, { event: e.target.value })}>
            {sp.eventOptions.map((o) => <option key={o} value={o}>{SEP_LABELS[o] ?? nice(o)}</option>)}
          </select>
          {sp.event.startsWith('ALTITUDE') && alt ? (
            <label className="delay-in">at <input type="number" step="any" aria-label={`Separation altitude of ${sp.stageName}`} defaultValue={trim(alt.to(sp.altitude ?? 0), alt.dec)} key={String(sp.altitude)}
              onBlur={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v >= 0) void setSeparation(cfg.id, sp.stageId, { altitude: alt.from(v) }) }} />{alt.unit}</label>
          ) : null}
          {sp.event !== 'NEVER' ? <DelayInput value={sp.delay} label={`Separation delay of ${sp.stageName}`} onCommit={(v) => void setSeparation(cfg.id, sp.stageId, { delay: v })} /> : null}
        </div>
      ))}
    </div>
  )
}

export function MountCard({ m, cfg, selected, onPick, onDropMotor }: {
  m: TreeNode; cfg: FlightConfig | undefined; selected: boolean; onPick: () => void; onDropMotor: (mountId: string) => void
}): ReactNode {
  const units = useStore((s) => s.units)
  const dragMotors = useStore((s) => s.dragMotors)
  const [over, setOver] = useState(false)
  const a = cfg?.motors.find((x) => x.mountComponentId === m.id)
  const inner = innerDiameterMm(m)
  return (
    <div className={'mount' + (selected ? ' sel' : '') + (over ? ' over' : '') + (dragMotors ? ' droppable' : '')}
      role="button" tabIndex={0} onClick={onPick} aria-pressed={selected}
      onContextMenu={(e) => showContextMenu(e, [
        { label: 'Choose this mount', icon: 'check', disabled: selected, onClick: onPick },
        { label: a ? `Remove ${a.motor}` : 'No motor to remove', icon: 'trash', danger: true, disabled: !a || !cfg, onClick: () => { if (cfg) void clearMotor(m.id, cfg.id) } }
      ])}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick() } }}
      onDragOver={(e) => { if (dragMotors && motorDrag.key) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; if (!over) setOver(true) } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); if (dragMotors && motorDrag.key) { onPick(); onDropMotor(m.id) } }}>
      <div className="mount-top">
        <Icon name={m.type} size={15} />
        <b>{m.name}</b>
        <span className="muted tnum small">Ø{formatQty(units, 'length', (inner ?? 0) / 1000, { dec: units === 'metric' ? 0 : 2, unit: false })} · {formatQty(units, 'length', m.length, { dec: units === 'metric' ? 0 : 2 })}</span>
      </div>
      {a ? (
        <div className="mount-motor">
          <span className="mm-name">{a.motor}</span><span className="muted small">{delayText(a)}</span>
          {cfg ? <button className="icon-btn danger" title="Remove this motor" aria-label={`Remove ${a.motor} from ${m.name}`} onClick={(e) => { e.stopPropagation(); void clearMotor(m.id, cfg.id) }}><Icon name="x" size={13} /></button> : null}
        </div>
      ) : null}
      {a && cfg && a.ignitionOptions?.length ? (
        <div className="mount-ign" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          <span data-tip-title="Motor ignition" data-tip={'When this motor lights.\nAutomatic: stage 1 at launch, upper stages when the stage below finishes.\nYou can also light it at launch, at burnout or ejection of the stage below, or never.'}>Ignites</span>
          <select aria-label={`Ignition of ${m.name}`} value={a.ignitionEvent} onChange={(e) => void setIgnition(m.id, cfg.id, { event: e.target.value })}>
            {a.ignitionOptions.map((o) => <option key={o} value={o}>{IGN_LABELS[o] ?? nice(o)}</option>)}
          </select>
          {a.ignitionEvent !== 'NEVER' ? <DelayInput value={a.ignitionDelay ?? 0} label={`Ignition delay of ${m.name}`} onCommit={(v) => void setIgnition(m.id, cfg.id, { delay: v })} /> : null}
        </div>
      ) : null}
      {!a ? (
        <div className={'mount-empty'}>{dragMotors ? 'Drop a motor here' : 'Empty – pick a motor on the right'}</div>
      ) : null}
    </div>
  )
}

export function ConfigPane({ mounts, cfg, mountId, onPickMount, onDropMotor }: {
  mounts: TreeNode[]; cfg: FlightConfig | undefined; mountId: string | null; onPickMount: (id: string) => void; onDropMotor: (mountId: string) => void
}): ReactNode {
  const configs = useStore((s) => s.configs)
  const listRef = useRef<HTMLDivElement>(null)
  const prevCount = useRef(configs.length)
  useEffect(() => {
    if (configs.length > prevCount.current) listRef.current?.querySelector('.cfg.sel')?.scrollIntoView({ block: 'nearest' })
    prevCount.current = configs.length
  }, [configs.length])
  return (
    <aside className="pane cfg-pane" aria-label="Flight configurations and motor mounts">
      <div className="pane-h"><h2>Configurations</h2><span className="grow" />
        <button className="btn small" onClick={() => void createConfig()} title="Create another set of motors to compare"><Icon name="plus" size={13} /> New</button>
      </div>
      <div className="cfg-list" ref={listRef}>
        {configs.map((c) => <ConfigRow key={c.id} c={c} active={c.id === cfg?.id} canDelete={configs.length > 1} />)}
        {configs.length === 0 ? <p className="muted pad">No configurations yet – add a motor and one is created for you.</p> : null}
      </div>
      <div className="pane-h sub-h"><h2>Motor mounts</h2><span className="grow" /><span className="muted small">{cfg?.name ? `in “${cfg.name}”` : ''}</span></div>
      <div className="pane-scroll mounts">
        {mounts.length === 0 ? <p className="muted pad">No motor mount yet. In the Design tab, add an <b>Inner tube</b> (or tick “motor mount” on a body tube).</p> : null}
        {mounts.map((m) => <MountCard key={m.id} m={m} cfg={cfg} selected={m.id === mountId} onPick={() => { onPickMount(m.id); select(m.id) }} onDropMotor={onDropMotor} />)}
        {cfg ? <StagingPanel cfg={cfg} /> : null}
      </div>
    </aside>
  )
}
