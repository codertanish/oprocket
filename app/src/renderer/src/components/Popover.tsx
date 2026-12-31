import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/** Fixed-position popover that escapes overflow-clipped panels. Closes on outside click / Escape. */
export function Popover(p: { anchor: HTMLElement | null; onClose: () => void; children: ReactNode; align?: 'left' | 'right'; className?: string; label?: string; width?: number }): ReactNode {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number; maxH: number } | null>(null)
  useLayoutEffect(() => {
    if (!p.anchor) return
    const r = p.anchor.getBoundingClientRect()
    const w = p.width ?? 260
    const left = p.align === 'right' ? Math.max(8, r.right - w) : Math.min(r.left, window.innerWidth - w - 8)
    setPos({ top: r.bottom + 6, left, maxH: window.innerHeight - r.bottom - 16 })
  }, [p.anchor, p.align, p.width])
  useEffect(() => {
    const down = (e: MouseEvent): void => { if (!ref.current?.contains(e.target as Node) && !p.anchor?.contains(e.target as Node)) p.onClose() }
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.stopPropagation(); p.onClose(); p.anchor?.focus() } }
    document.addEventListener('mousedown', down)
    document.addEventListener('keydown', key, true)
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key, true) }
  }, [p])
  useEffect(() => { ref.current?.querySelector<HTMLElement>('[role=menuitem],button,input')?.focus() }, [pos])
  if (!pos) return null
  return createPortal(
    <div ref={ref} className={'popover ' + (p.className ?? '')} role="menu" aria-label={p.label} style={{ top: pos.top, left: pos.left, maxHeight: pos.maxH, width: p.width }}
      onKeyDown={(e) => {
        const items = [...(ref.current?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])]
        const i = items.indexOf(document.activeElement as HTMLElement)
        if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus() }
        if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus() }
      }}>
      {p.children}
    </div>,
    document.body
  )
}
