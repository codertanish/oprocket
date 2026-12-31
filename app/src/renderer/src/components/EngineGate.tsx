import type { ReactNode } from 'react'
import { useStore } from '@/store'
import { Icon, Logo } from './Icon'

/** Full-screen state for an engine that is missing / crashed. (While starting, the UI stays usable and calls queue.) */
export function EngineError(): ReactNode {
  const engine = useStore((s) => s.engine)
  if (!engine || engine.state !== 'error') return null
  const help =
    engine.kind === 'missing-java'
      ? 'OPRocket needs Java to run the simulation engine. The installed app ships its own runtime; in a development checkout, install JDK 17+ or set OPROCKET_JAVA to a java executable.'
      : engine.kind === 'missing-jar'
        ? 'The engine file oprocket-engine.jar was not found. In a development checkout, build it first with scripts/build-engine.sh; a packaged app should include it in resources/engine.'
        : engine.kind === 'crashed'
          ? 'The engine process keeps stopping. Try again – if it persists, send the details below.'
          : 'The simulation engine could not be started.'
  return (
    <div className="engine-error" role="alertdialog" aria-labelledby="ee-t" aria-describedby="ee-d">
      <div className="ee-card">
        <Logo size={34} />
        <h1 id="ee-t">The simulation engine isn’t running</h1>
        <p id="ee-d">{help}</p>
        <pre className="ee-detail">{engine.message}</pre>
        <div className="row">
          <button className="btn primary" onClick={() => void window.oprocket.engine.restart()}><Icon name="redo" size={14} /> Try again</button>
          <button className="btn" onClick={() => void navigator.clipboard.writeText(engine.message)}><Icon name="copy" size={14} /> Copy details</button>
        </div>
      </div>
    </div>
  )
}
