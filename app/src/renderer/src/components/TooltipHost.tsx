import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

interface Tip { title?: string; body: string; rect: DOMRect }

/**
 * One tooltip for the whole app. Put `data-tip="explanation"` (and optionally `data-tip-title="Heading"`) on any element;
 * "\n" in the text becomes a line break. Appears after a short hover or on keyboard focus, never covers the pointer.
 */
export function TooltipHost(): ReactNode {
  const [tip, setTip] = useState<Tip | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const current = useRef<Element | null>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const clear = (): void => { if (timer.current) clearTimeout(timer.current); timer.current = null; current.current = null; setTip(null); setPos(null) }
    const show = (el: Element, delay: number): void => {
      if (current.current === el) return
      clear()
      current.current = el
      timer.current = setTimeout(() => {
        const body = el.getAttribute('data-tip')
        if (!body || !el.isConnected) return
        setTip({ title: el.getAttribute('data-tip-title') ?? undefined, body, rect: el.getBoundingClientRect() })
      }, delay)
    }
    const over = (e: MouseEvent): void => {
      const el = (e.target as Element | null)?.closest?.('[data-tip]')
      if (el) show(el, 380); else if (current.current) clear()
    }
    const focus = (e: FocusEvent): void => { const el = (e.target as Element | null)?.closest?.('[data-tip]'); if (el) show(el, 150) }
    document.addEventListener('mouseover', over)
    document.addEventListener('focusin', focus)
    document.addEventListener('mousedown', clear, true)
    document.addEventListener('keydown', clear, true)
    document.addEventListener('dragstart', clear, true)
    window.addEventListener('scroll', clear, true)
    window.addEventListener('blur', clear)
    return () => {
      document.removeEventListener('mouseover', over); document.removeEventListener('focusin', focus)
      document.removeEventListener('mousedown', clear, true); document.removeEventListener('keydown', clear, true)
      document.removeEventListener('dragstart', clear, true); window.removeEventListener('scroll', clear, true); window.removeEventListener('blur', clear)
      if (timer.current) clearTimeout(timer.current)
    }
  }, [])

  useEffect(() => {
    if (!tip || !box.current) return
    const b = box.current.getBoundingClientRect()
    const r = tip.rect
    let top = r.bottom + 8
    if (top + b.height > window.innerHeight - 8) top = Math.max(8, r.top - b.height - 8)
    let left = r.left + r.width / 2 - b.width / 2
    left = Math.min(Math.max(8, left), window.innerWidth - b.width - 8)
    setPos({ left, top })
  }, [tip])

  if (!tip) return null
  return createPortal(
    <div ref={box} className="tooltip" role="tooltip" style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, visibility: pos ? 'visible' : 'hidden' }}>
      {tip.title ? <b>{tip.title}</b> : null}
      <span>{tip.body}</span>
    </div>,
    document.body
  )
}
