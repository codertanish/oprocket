import { useMemo, type ReactNode } from 'react'
import { useStore, newDoc, openDialog, openPath } from '@/store'
import { useThumbs, type Thumb } from '@/lib/thumbs'
import { formatQty } from '@/lib/units'
import { Icon, Logo } from './Icon'
import { openCadImport } from '@/lib/cadUi'

function Silhouette({ t }: { t: Thumb }): ReactNode {
  const pad = Math.max(t.length * 0.04, 0.01)
  const h = Math.max(t.maxY - t.minY, t.maxR * 2, 0.02)
  return (
    <svg viewBox={`${-pad} ${-t.maxY - h * 0.15} ${t.length + pad * 2} ${h * 1.3}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true" className="silhouette">
      {t.shapes.map((s, i) => <path key={i} d={s.d} className={'sil sil-' + s.kind} vectorEffect="non-scaling-stroke" />)}
    </svg>
  )
}

export function StartScreen(): ReactNode {
  const recent = useStore((s) => s.recent)
  const examples = useStore((s) => s.examples)
  const opening = useStore((s) => s.opening)
  const engine = useStore((s) => s.engine)
  const units = useStore((s) => s.units)
  const paths = useMemo(() => examples.map((e) => e.path), [examples])
  const thumbs = useThumbs(paths, true)
  const ready = engine?.state === 'ready'

  return (
    <div className="start">
      <aside className="start-side">
        <div className="brand"><Logo size={30} /><div><h1>OPRocket</h1><p>Design and fly model rockets.</p></div></div>
        <div className="start-actions">
          <button className="btn primary big" onClick={() => void newDoc()}><Icon name="plus" size={16} /> New rocket</button>
          <button className="btn big" onClick={() => void openDialog()}><Icon name="open" size={16} /> Open design…</button>
          <button className="btn big" onClick={() => void openCadImport()} disabled={!ready} title="Build a design from a STEP file or parts table made in Onshape or another CAD program"><Icon name="download" size={16} /> Import from CAD…</button>
        </div>
        <h2 className="side-h">Recent</h2>
        {recent.length === 0 ? (
          <p className="muted small">Designs you open or save show up here.</p>
        ) : (
          <ul className="recent">
            {recent.slice(0, 8).map((r) => (
              <li key={r.path}>
                <button onClick={() => void openPath(r.path)} title={r.path}>
                  <Icon name="file" size={15} /><span className="rn">{r.name}</span><span className="rp">{r.path.split(/[\\/]/).slice(-2, -1)[0]}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="engine-chip" data-state={engine?.state ?? 'starting'}>
          <i />{ready ? `OpenRocket ${(engine as { info: { openrocketVersion: string } }).info.openrocketVersion} engine ready` : 'Starting simulation engine…'}
        </div>
      </aside>
      <main className="start-main">
        <header className="start-head">
          <h2>Examples</h2>
          <p>Real designs from the OpenRocket library. Open one, change it, fly it.</p>
        </header>
        {examples.length === 0 ? <p className="muted pad">No example designs were found next to the app.</p> : null}
        <div className="gallery">
          {examples.map((e) => {
            const t = thumbs[e.path]
            return (
              <button key={e.path} className="card" onClick={() => void openPath(e.path)} disabled={opening === e.path} aria-label={`Open ${e.name}`}>
                <div className={'thumb' + (t ? '' : ' loading')}>{t ? <Silhouette t={t} /> : null}</div>
                <div className="card-meta">
                  <b>{e.name}</b>
                  <span className="tnum">{t ? `${t.stages} stage${t.stages === 1 ? '' : 's'} · ${formatQty(units, 'length-m', t.length, { dec: 2 })}` : ' '}</span>
                </div>
                {opening === e.path ? <span className="card-busy">Opening…</span> : null}
              </button>
            )
          })}
        </div>
      </main>
    </div>
  )
}
