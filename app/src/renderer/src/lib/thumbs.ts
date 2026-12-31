import { useEffect, useState } from 'react'
import { buildScene, flatten } from './scene'
import { rpc } from './engine'
import { useStore } from '@/store'

export interface Thumb { shapes: { d: string; kind: string }[]; length: number; minY: number; maxY: number; stages: number; maxR: number }
const KEY = 'thumbs.v2'
let cache: Record<string, Thumb> = {}
try { cache = JSON.parse(localStorage.getItem(KEY) ?? '{}') } catch { cache = {} }

async function make(path: string): Promise<Thumb | null> {
  let docId: string | null = null
  try {
    const d = await rpc('doc.open', { path })
    docId = d.docId
    const r = await rpc('rocket.get', { docId })
    const sc = buildScene(r.tree)
    return {
      shapes: sc.shapes.filter((s) => s.kind !== 'internal').map((s) => ({ d: s.d, kind: s.kind })),
      length: sc.length, minY: sc.minY, maxY: sc.maxY, maxR: sc.maxR,
      stages: flatten(r.tree).filter((n) => n.type === 'AxialStage' || n.type === 'ParallelStage').length
    }
  } catch { return null } finally {
    if (docId) { try { await rpc('doc.close', { docId }) } catch { /* ignore */ } }
  }
}

/** Generates silhouettes for the example gallery in the background, one at a time, cached in localStorage. */
export function useThumbs(paths: string[], enabled: boolean): Record<string, Thumb> {
  const [thumbs, setThumbs] = useState<Record<string, Thumb>>(() => ({ ...cache }))
  const engineReady = useStore((s) => s.engine?.state === 'ready')
  useEffect(() => {
    if (!enabled || !engineReady) return
    let alive = true
    void (async () => {
      for (const p of paths) {
        if (!alive) return
        if (cache[p]) continue
        const t = await make(p)
        if (!alive) return
        if (t) {
          cache[p] = t
          try { localStorage.setItem(KEY, JSON.stringify(cache)) } catch { /* quota */ }
          setThumbs({ ...cache })
        }
      }
    })()
    return () => { alive = false }
  }, [paths.join('|'), enabled, engineReady]) // eslint-disable-line react-hooks/exhaustive-deps
  return thumbs
}
