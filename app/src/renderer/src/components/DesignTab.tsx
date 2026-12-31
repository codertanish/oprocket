import { lazy, Suspense, useState, type ReactNode } from 'react'
import { useStore, select } from '@/store'
import { TreePanel } from './TreePanel'
import { RocketView, StabilityCard } from './RocketView'
import { Inspector } from './Inspector'
import { Segmented } from './fields'
import { useDropOnRocket } from '@/lib/dropOnRocket'

const Rocket3D = lazy(() => import('./Rocket3D').then((m) => ({ default: m.Rocket3D })))
type Mode = '2d' | '3d'

export function DesignTab(): ReactNode {
  const rocket = useStore((s) => s.rocket)
  const selectedIds = useStore((s) => s.selectedIds)
  const [mode, setMode] = useState<Mode>(() => (localStorage.getItem('viewMode') === '3d' ? '3d' : '2d'))
  const dropOn = useDropOnRocket()
  if (!rocket) return null
  const change = (m: Mode): void => { localStorage.setItem('viewMode', m); setMode(m) }
  return (
    <div className="design">
      <TreePanel />
      <section className="center" aria-label={mode === '3d' ? 'Rocket 3D view' : 'Rocket side view'}>
        {mode === '2d'
          ? <RocketView tree={rocket.tree} summary={rocket.summary} />
          : <Suspense fallback={<div className="loading-pane">Loading 3D…</div>}>
              <Rocket3D tree={rocket.tree} summary={rocket.summary} selectedIds={selectedIds} onPick={(id, m) => select(id, m)} onDropOn={dropOn} />
            </Suspense>}
        <div className="viewmode">
          <Segmented label="View" value={mode} onChange={change} options={[{ id: '2d', label: '2D side', title: 'Side view (2D)' }, { id: '3d', label: '3D', title: 'Rotate in 3D' }]} />
        </div>
        <StabilityCard summary={rocket.summary} />
      </section>
      <Inspector />
    </div>
  )
}
