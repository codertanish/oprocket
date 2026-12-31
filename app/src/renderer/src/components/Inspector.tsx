import { memo, type ReactNode } from 'react'
import type { Prop, TreeNode } from '@shared/types'
import { useStore, editProp, removeComponent, duplicateComponent, removeSelected, duplicateSelected, copySelection, select } from '@/store'
import { findNode, findParent } from '@/lib/scene'
import { GROUP_TITLES, groupOf, hiddenForType, isHidden, labelFor, orderIndex, showsDiameter, type GroupId } from '@/lib/labels'
import { formatQty, quantityFor } from '@/lib/units'
import { NumberField, Section, SelectField, TextField, ToggleField } from './fields'
import { Icon } from './Icon'
import { propTip } from '@/lib/partInfo'
import { CatalogueSection } from './CatalogueSection'
import { ColorField, Swatches } from './ColorField'

const GROUP_ORDER: GroupId[] = ['shape', 'position', 'foreShoulder', 'aftShoulder', 'surface', 'mass', 'advanced']

function PropEditor({ node, prop, byName, slider = true }: { node: TreeNode; prop: Prop; byName: Map<string, Prop>; slider?: boolean }): ReactNode {
  const err = useStore((s) => s.fieldErrors[`${node.id}:${prop.name}`])
  const label = labelFor(node.type, prop.name)
  const dia = showsDiameter(node.type, prop.name) ? 2 : 1 // OpenRocket edits diameters where the model stores radii
  const hint = propTip(prop.name)
  const set = (v: unknown, d = 0): void => editProp(node.id, prop.name, v, d)
  const auto = byName.get(prop.name + 'Automatic')
  const autoToggle = auto && !auto.readOnly ? (
    <button type="button" className={'autochip' + (auto.value ? ' on' : '')} title={auto.value ? 'Automatic – click to set manually' : 'Manual – click to make automatic'} onClick={() => editProp(node.id, auto.name, !auto.value)}>
      auto
    </button>
  ) : null

  if (prop.name === 'color') return <ColorField value={String(prop.value ?? '')} hint={hint} onChange={(v) => editProp(node.id, 'color', v)} />
  switch (prop.kind) {
    case 'number':
    case 'int':
      return (
        <NumberField label={label} kind={prop.kind} value={Number(prop.value ?? 0) * dia} quantity={quantityFor(prop.name, prop.quantity)} readOnly={prop.readOnly}
          error={err} hint={hint} auto={autoToggle} slider={slider} disabled={!!auto?.value && !auto.readOnly} onCommit={(v, d) => set(v / dia, d)}
          min={prop.kind === 'int' && /count/i.test(prop.name) ? 1 : undefined} />
      )
    case 'boolean':
      return <ToggleField label={label} hint={hint} value={!!prop.value} readOnly={prop.readOnly} error={err} onChange={(v) => set(v)} />
    case 'enum':
      return <SelectField label={label} hint={hint} value={String(prop.value)} options={prop.options ?? []} readOnly={prop.readOnly} error={err} onChange={(v) => set(v)} />
    default:
      return <TextField label={label} hint={hint} value={String(prop.value ?? '')} readOnly={prop.readOnly} error={err} onCommit={(v) => set(v)} />
  }
}

export const Inspector = memo(function Inspector(): ReactNode {
  const tree = useStore((s) => s.rocket?.tree)
  const selectedId = useStore((s) => s.selectedId)
  const units = useStore((s) => s.units)
  const summary = useStore((s) => s.rocket?.summary)
  const selectedIds = useStore((s) => s.selectedIds)
  const node = tree && selectedId ? findNode(tree, selectedId) : null
  if (tree && selectedIds.filter((i) => i !== tree.id).length > 1) {
    const nodes = selectedIds.map((i) => findNode(tree, i)).filter((n): n is TreeNode => !!n && n.id !== tree.id)
    return (
      <aside className="inspector" aria-label="Inspector">
        <header className="insp-head">
          <span className="insp-icon"><Icon name="design" size={18} /></span>
          <div className="insp-title"><b className="multi-title">{nodes.length} components selected</b><span className="insp-type">Ctrl/Shift-click to add or remove</span></div>
        </header>
        <div className="insp-scroll">
          <div className="multi-actions">
            <button className="btn small" onClick={() => copySelection()}><Icon name="copy" size={13} /> Copy</button>
            <button className="btn small" onClick={() => void duplicateSelected()}><Icon name="dup" size={13} /> Duplicate</button>
            <button className="btn small danger-btn" onClick={() => void removeSelected()}><Icon name="trash" size={13} /> Delete</button>
          </div>
          <div className="multi-paint"><span className="flabel">Colour all</span><Swatches value="" label="Colour all selected parts" onPick={(hex) => nodes.forEach((n) => editProp(n.id, 'color', hex))} /></div>
          <ul className="multi-list">
            {nodes.map((n) => (
              <li key={n.id}><button onClick={() => select(n.id)} title="Select only this part"><Icon name={n.type} size={15} /><span>{n.name}</span><em>{n.typeLabel}</em></button></li>
            ))}
          </ul>
          <p className="muted pad small">Click a name to edit just that part. Ctrl+C / Ctrl+V copies and pastes the whole selection.</p>
        </div>
      </aside>
    )
  }
  if (!tree || !node) return <aside className="inspector empty"><p className="muted">Select a component to edit it.</p></aside>
  const parent = findParent(tree, node.id)

  const byName = new Map(node.properties.map((p) => [p.name, p]))
  const autoNames = new Set(node.properties.filter((p) => p.name.endsWith('Automatic')).map((p) => p.name))
  const groups = new Map<GroupId, Prop[]>()
  for (const p of node.properties) {
    if (p.name === 'name') continue
    if (node.type === 'Rocket' && (p.name === 'axialMethod' || p.name === 'axialOffset' || p.name === 'customReferenceLength' && byName.get('referenceType')?.value !== 'CUSTOM')) continue
    if (isHidden(p.name, p.readOnly) || hiddenForType(node.type, p.name)) continue
    if (autoNames.has(p.name) && byName.has(p.name.slice(0, -9))) continue // shown as an "auto" chip on its number
    // overrides are shown as toggle+value pairs; keep both but hide read-only mass duplicates
    if (p.readOnly && (p.name === 'componentMass' || p.name === 'mass')) continue
    const g = groupOf(p.name)
    if (!groups.has(g)) groups.set(g, [])
    groups.get(g)!.push(p)
  }
  for (const list of groups.values()) list.sort((a, b) => orderIndex(a.name) - orderIndex(b.name) || a.label.localeCompare(b.label))
  const nameErr = useStore.getState().fieldErrors[`${node.id}:name`]
  const isRoot = node.id === tree.id

  return (
    <aside className="inspector" aria-label="Inspector">
      <header className="insp-head">
        <span className="insp-icon"><Icon name={node.type === 'Rocket' ? 'Rocket' : node.type} size={18} /></span>
        <div className="insp-title">
          <TextField bare label="Name" value={node.name} onCommit={(v) => editProp(node.id, 'name', v)} error={nameErr} />
          <span className="insp-type">{node.typeLabel}</span>
        </div>
        {!isRoot ? (
          <div className="insp-actions">
            <button className="icon-btn" title="Duplicate (Ctrl+D)" onClick={() => void duplicateComponent(node.id)}><Icon name="dup" /></button>
          </div>
        ) : null}
      </header>

      <div className="insp-scroll">
        <div className="vitals">
          {isRoot ? (
            <>
              <div><span>Length</span><b className="tnum">{formatQty(units, 'length', summary?.length ?? 0)}</b></div>
              <div data-tip="The widest outside diameter of the rocket." data-tip-title="Max diameter"><span>Max diameter</span><b className="tnum">{formatQty(units, 'length', summary?.maxDiameter ?? 0)}</b></div>
              <div data-tip="Total mass on the pad: structure plus the motors of the selected configuration." data-tip-title="Launch mass"><span>Launch mass</span><b className="tnum">{formatQty(units, 'mass', summary?.launchMass ?? 0, { dec: 1 })}</b></div>
              <div><span>Stages</span><b className="tnum">{summary?.stageCount ?? 1}</b></div>
            </>
          ) : (
            <>
              <div data-tip="Distance from the nose tip to the front of this part." data-tip-title="Position"><span>Position</span><b className="tnum">{formatQty(units, 'length', node.absX)}</b></div>
              <div><span>Length</span><b className="tnum">{formatQty(units, 'length', node.length)}</b></div>
              <div data-tip="Mass of this part including anything inside it. Calculated from size and material unless overridden." data-tip-title="Mass"><span>Mass</span><b className="tnum">{formatQty(units, 'mass', node.mass)}{node.massOverridden ? <i title="Mass is overridden"> •</i> : null}</b></div>
              {node.cg && node.mass > 0 ? <div data-tip="Centre of gravity of this part, measured from the nose tip." data-tip-title="CG"><span>CG</span><b className="tnum">{formatQty(units, 'length', node.absX + node.cg.x)}</b></div> : <div><span>Parent</span><b>{parent?.name ?? '—'}</b></div>}
            </>
          )}
        </div>
        <CatalogueSection key={'cat' + node.id} node={node} />
        {GROUP_ORDER.filter((g) => groups.has(g)).map((g) => (
          <Section key={g + node.id} title={GROUP_TITLES[g]} defaultOpen={g === 'shape' || g === 'position'} count={g === 'advanced' || g === 'mass' ? groups.get(g)!.length : undefined}>
            {groups.get(g)!.map((p) => <PropEditor key={p.name} node={node} prop={p} byName={byName} slider={g === 'shape' || g === 'position'} />)}
            {g === 'shape' && parent === null ? null : null}
          </Section>
        ))}
        {node.children.length === 0 && groups.size === 0 ? <p className="muted pad">No editable properties.</p> : null}
      </div>
    </aside>
  )
})
