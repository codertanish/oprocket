import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { FlightConfig, TreeNode } from '@shared/types'
import { useStore } from '@/store'
import { buildScene } from '@/lib/scene'
import { motorLabel } from '@/lib/motors'
import { motorDrag } from '@/lib/dnd'

const H = 128

/** A small picture of the rocket whose motor mounts are drop targets for motors dragged from the list. */
export function MiniRocket({ tree, mounts, cfg, mountId, onPick, onDropMotor }: {
  tree: TreeNode; mounts: TreeNode[]; cfg: FlightConfig | undefined; mountId: string | null
  onPick: (id: string) => void; onDropMotor: (mountId: string) => void
}): ReactNode {
  const dragMotors = useStore((s) => s.dragMotors)
  const wrap = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(640)
  const [over, setOver] = useState<string | null>(null)
  const scene = useMemo(() => buildScene(tree), [tree])

  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el); setW(el.clientWidth)
    return () => ro.disconnect()
  }, [])

  const pad = 22
  const L = Math.max(scene.length, 0.05)
  const Hm = Math.max(scene.maxY - scene.minY, scene.maxR * 2, 0.02)
  const s = Math.min((w - pad * 2) / L, (H - pad * 2) / Hm, 5000)
  const tx = (w - L * s) / 2
  const ty = H / 2 + ((scene.maxY + scene.minY) / 2) * s

  const zones = mounts.map((m) => {
    const sh = scene.shapes.find((x) => x.id === m.id && Number.isFinite(x.x0))
    if (!sh) return null
    const h = Math.max((sh.y1 - sh.y0) * s, 16)
    const cy = ty + ((sh.y0 + sh.y1) / 2) * s
    return { m, x: tx + sh.x0 * s, y: cy - h / 2, w: Math.max((sh.x1 - sh.x0) * s, 24), h }
  }).filter((z): z is NonNullable<typeof z> => !!z).sort((a, b) => b.w * b.h - a.w * a.h) // big first, small ones stay on top

  return (
    <div className="mini-rocket" ref={wrap} aria-label="Rocket motor mounts">
      <svg width={w} height={H} className="rocket-svg" role="img" aria-label="Side view with motor mounts">
        <g transform={`translate(${tx} ${ty}) scale(${s})`} style={{ pointerEvents: 'none' }}>
          {scene.shapes.map((sh) => <path key={sh.key} d={sh.d} vectorEffect="non-scaling-stroke" className={`sh sh-${sh.kind} ty-${sh.type}`} />)}
        </g>
        {zones.map(({ m, x, y, w: zw, h }) => {
          const a = cfg?.motors.find((q) => q.mountComponentId === m.id)
          const on = over === m.id
          return (
            <g key={m.id} className={'mzone' + (m.id === mountId ? ' sel' : '') + (on ? ' over' : '') + (dragMotors ? ' droppable' : '')}
              onClick={() => onPick(m.id)}
              onDragOver={(e) => { if (dragMotors && motorDrag.key) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; if (over !== m.id) setOver(m.id) } }}
              onDragLeave={() => setOver((o) => (o === m.id ? null : o))}
              onDrop={(e) => { e.preventDefault(); setOver(null); if (dragMotors && motorDrag.key) { onPick(m.id); onDropMotor(m.id) } }}>
              <title>{m.name}{a ? ` – ${motorLabel(a)}` : ' – empty'}</title>
              <rect x={x} y={y} width={zw} height={h} rx={4} />
              <text x={x + zw / 2} y={y + h / 2} textAnchor="middle" dominantBaseline="central">{a ? motorLabel(a) : dragMotors ? 'drop' : ''}</text>
            </g>
          )
        })}
      </svg>
      <span className="mini-hint">{dragMotors ? 'Drop a motor on a mount' : 'Click a mount to choose it'}</span>
    </div>
  )
}
