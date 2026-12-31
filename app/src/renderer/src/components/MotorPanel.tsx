import { useEffect, useState, type ReactNode } from 'react'
import type { MotorDetail, MotorSet, TreeNode } from '@shared/types'
import { useStore } from '@/store'
import { rpc } from '@/lib/engine'
import { formatQty, trim } from '@/lib/units'
import { convVar } from '@/lib/vars'
import { defaultDelay, delayChoices, innerDiameterMm } from '@/lib/motors'
import { Icon } from './Icon'
import { ThrustCurve } from './charts'

const detailCache = new Map<string, MotorDetail>()

/** Everything needed to pick one specific motor: curve, key numbers, data source, ejection delay and a confirm button. */
export function MotorPanel({ set, mount, confirmLabel, busy, onConfirm, compact }: {
  set: MotorSet
  mount: TreeNode | null
  confirmLabel: string
  busy?: boolean
  compact?: boolean
  onConfirm: (digest: string, delay: number) => void
}): ReactNode {
  const units = useStore((s) => s.units)
  const [digest, setDigest] = useState(set.motors[0].digest)
  const info = set.motors.find((m) => m.digest === digest) ?? set.motors[0]
  const [delay, setDelay] = useState<number>(defaultDelay(info))
  const [detail, setDetail] = useState<MotorDetail | null>(null)

  useEffect(() => { setDelay(defaultDelay(info)) }, [info.digest]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setDetail(null)
    const c = detailCache.get(info.digest)
    if (c) { setDetail(c); return }
    let alive = true
    rpc<MotorDetail>('motors.get', { digest: info.digest }).then((d) => { detailCache.set(info.digest, d); if (alive) setDetail(d) }).catch(() => undefined)
    return () => { alive = false }
  }, [info.digest])

  const mountInner = mount ? innerDiameterMm(mount) : null
  const tooBig = mountInner !== null && info.diameter * 1000 > mountInner + 0.3
  const N = convVar('N', units)
  const { timed, plugged } = delayChoices(info)

  return (
    <div className={'motor-detail' + (compact ? ' compact' : '')}>
      <div>
        <h3>{info.commonName || info.designation}</h3>
        <p className="sub">{info.manufacturer}{info.type && info.type !== 'Unknown' ? ` · ${info.type}` : ''}</p>
      </div>
      {detail ? <ThrustCurve time={detail.time} thrust={detail.thrust} units={units} /> : <div className="curve thumb loading" style={{ height: compact ? 150 : 190 }} />}
      <div className="stats tnum">
        <div><span>Total impulse</span><b>{trim(info.totalImpulse, 1)} Ns</b></div>
        <div><span>Average thrust</span><b>{trim(N.f(info.averageThrust), 1)} {N.unit}</b></div>
        <div><span>Burn time</span><b>{trim(info.burnTime, 2)} s</b></div>
        <div><span>Weight</span><b>{formatQty(units, 'mass', info.launchMass, { dec: 1 })}</b></div>
      </div>
      <details className="more">
        <summary>More details</summary>
        <div className="stats tnum">
          <div><span>Peak thrust</span><b>{trim(N.f(info.maxThrust), 1)} {N.unit}</b></div>
          <div><span>Size</span><b>Ø{formatQty(units, 'length', info.diameter, { dec: 1, unit: false })} × {formatQty(units, 'length', info.length, { dec: units === 'metric' ? 0 : 2 })}</b></div>
          <div><span>Propellant</span><b>{formatQty(units, 'mass', info.propellantMass, { dec: 1 })}</b></div>
        </div>
      </details>
      {set.motors.length > 1 ? (
        <div className="frow"><span className="flabel">Data source</span>
          <div className="selwrap"><select className="fsel" value={digest} onChange={(e) => setDigest(e.target.value)} aria-label="Thrust curve data source">
            {set.motors.map((m, i) => <option key={m.digest} value={m.digest}>Curve {i + 1} · {trim(m.totalImpulse, 1)} Ns</option>)}
          </select><Icon name="chevD" size={12} className="selchev" /></div>
        </div>
      ) : null}
      <div className="frow"><span className="flabel">Ejection delay</span>
        <div className="chips">
          {timed.map((d) => <button key={d} className={'chip tnum' + (delay === d ? ' on' : '')} onClick={() => setDelay(d)}>{d === 0 ? 'None (booster)' : `${trim(d, 0)} s`}</button>)}
          {plugged ? <button className={'chip' + (delay >= 900 ? ' on' : '')} onClick={() => setDelay(999)}>Plugged</button> : null}
          {info.delays.length === 0 ? <span className="muted small">No standard delays listed</span> : null}
        </div>
      </div>
      {tooBig ? <div className="warn-box"><Icon name="warn" size={14} /><span>Wider than the mount’s inside diameter ({trim(info.diameter * 1000, 0)} mm vs {trim(mountInner ?? 0, 1)} mm).</span></div> : null}
      <button className="btn primary big cta" disabled={!mount || busy} onClick={() => onConfirm(info.digest, delay)}>
        <Icon name="motor" size={16} /> {confirmLabel}
      </button>
    </div>
  )
}
