import { useState, type ReactNode } from 'react'
import { useStore, addComponent, toast } from '@/store'
import { findNode } from '@/lib/scene'
import { ACCEPTS, resolveTarget } from '@/lib/compat'
import { paletteDrag } from '@/lib/dnd'
import { Icon } from './Icon'
import { PART_INFO } from '@/lib/partInfo'

const GROUPS: { title: string; cat: string; items: [type: string, label: string][] }[] = [
  { title: 'Stages & pods', cat: 'stage', items: [['AxialStage', 'Stage'], ['ParallelStage', 'Booster'], ['PodSet', 'Pods']] },
  { title: 'Body', cat: 'body', items: [['NoseCone', 'Nose cone'], ['BodyTube', 'Body tube'], ['Transition', 'Transition']] },
  { title: 'Fins & outside', cat: 'fins', items: [['TrapezoidFinSet', 'Trapezoid'], ['EllipticalFinSet', 'Elliptical'], ['FreeformFinSet', 'Freeform'], ['TubeFinSet', 'Tube fins'], ['LaunchLug', 'Launch lug'], ['RailButton', 'Rail button'], ['Sleeve', 'Sleeve']] },
  { title: 'Inside', cat: 'inside', items: [['InnerTube', 'Motor tube'], ['TubeCoupler', 'Coupler'], ['CenteringRing', 'Centering ring'], ['Bulkhead', 'Bulkhead'], ['EngineBlock', 'Engine block']] },
  { title: 'Recovery & mass', cat: 'recovery', items: [['Parachute', 'Parachute'], ['Streamer', 'Streamer'], ['ShockCord', 'Shock cord'], ['MassComponent', 'Mass']] }
]

const PARENT_WORDS: Record<string, string> = {
  Rocket: 'the rocket', AxialStage: 'a stage', ParallelStage: 'a booster', PodSet: 'a pod set', BodyTube: 'a body tube', Transition: 'a transition',
  NoseCone: 'a nose cone', InnerTube: 'an inner tube', TubeCoupler: 'a coupler'
}

/** Where a part can go, in words ("a body tube or a transition"). */
function whereItGoes(type: string): string {
  const parents = Object.entries(ACCEPTS).filter(([, kids]) => kids.includes(type)).map(([p]) => p)
    .filter((p) => !['ParallelStage', 'PodSet', 'InnerTube', 'TubeCoupler'].includes(p) || type === 'InnerTube' || type === 'TubeCoupler')
  const words = parents.map((p) => PARENT_WORDS[p] ?? p)
  return words.length ? words.slice(0, 3).join(' or ') : 'a suitable part'
}

/** Every OpenRocket part, always visible. Click to add next to the selection, or drag onto the component tree. */
export function PartsPalette(): ReactNode {
  const tree = useStore((s) => s.rocket?.tree)
  const selectedId = useStore((s) => s.selectedId)
  const [open, setOpen] = useState<boolean>(() => localStorage.getItem('paletteOpen') !== 'false')
  if (!tree) return null
  const sel = selectedId ? findNode(tree, selectedId) : null

  const add = (type: string, label: string): void => {
    const t = resolveTarget(tree, sel, type)
    if (!t) { toast(`${label} goes in ${whereItGoes(type)}. Select one first.`, 'info', 3500); return }
    void addComponent(type, t.parentId, t.index)
  }

  return (
    <section className={'palette' + (open ? ' open' : '')} aria-label="Parts palette">
      <button className="palette-toggle" aria-expanded={open} onClick={() => { localStorage.setItem('paletteOpen', String(!open)); setOpen(!open) }}>
        <Icon name={open ? 'chevD' : 'chevR'} size={11} /> Add parts <span className="muted small">click or drag</span>
      </button>
      {open ? (
        <div className="palette-body">
          {GROUPS.map((g) => (
            <div key={g.title} className={`pal-group cat-${g.cat}`}>
              <div className="pal-title">{g.title}</div>
              <div className="pal-grid">
                {g.items.map(([type, label]) => {
                  const ok = !!resolveTarget(tree, sel, type)
                  return (
                    <button key={type} className={'pal-item' + (ok ? '' : ' off')} aria-disabled={!ok} draggable
                      data-tip-title={PART_INFO[type]?.title ?? label}
                      data-tip={`${PART_INFO[type]?.text ?? ''}\n${ok ? 'Click to add, or drag it onto the rocket.' : `Goes in ${whereItGoes(type)} – select one first.`}`}
                      onClick={() => add(type, label)}
                      onDragStart={(e) => { paletteDrag.type = type; e.dataTransfer.effectAllowed = 'copy'; e.dataTransfer.setData('text/plain', label) }}
                      onDragEnd={() => { paletteDrag.type = null }}>
                      <i className="pal-ico"><Icon name={type} size={26} /></i><span>{label}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  )
}
