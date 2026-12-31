import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './Icon'

export interface MenuItem {
  label?: string
  icon?: string
  shortcut?: string
  danger?: boolean
  disabled?: boolean
  separator?: boolean
  onClick?: () => void
}

let opener: ((x: number, y: number, items: MenuItem[]) => void) | null = null

/** Show a right-click menu at the pointer. Call from an `onContextMenu` handler. */
export function showContextMenu(e: { clientX: number; clientY: number; preventDefault: () => void; stopPropagation?: () => void }, items: MenuItem[]): void {
  e.preventDefault()
  e.stopPropagation?.()
  opener?.(e.clientX, e.clientY, items)
}

export function ContextMenuHost(): ReactNode {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    opener = (x, y, items) => { setPos(null); setMenu({ x, y, items }) }
    return () => { opener = null }
  }, [])

  useLayoutEffect(() => {
    if (!menu || !ref.current) return
    const b = ref.current.getBoundingClientRect()
    setPos({ left: Math.max(6, Math.min(menu.x, window.innerWidth - b.width - 6)), top: Math.max(6, Math.min(menu.y, window.innerHeight - b.height - 6)) })
  }, [menu])

  useEffect(() => {
    if (!menu) return
    const close = (): void => setMenu(null)
    const openedAt = Date.now()
    const onScroll = (): void => { if (Date.now() - openedAt > 400) close() }
    const down = (e: MouseEvent): void => { if (!ref.current?.contains(e.target as Node)) close() }
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.stopPropagation(); close() } }
    document.addEventListener('mousedown', down, true)
    document.addEventListener('keydown', key, true)
    window.addEventListener('blur', close); window.addEventListener('resize', close); window.addEventListener('scroll', onScroll, true)
    document.addEventListener('contextmenu', (e) => { if (!ref.current?.contains(e.target as Node)) close() }, { capture: true, once: true })
    ref.current?.querySelector<HTMLElement>('[role=menuitem]:not(:disabled)')?.focus()
    return () => {
      document.removeEventListener('mousedown', down, true); document.removeEventListener('keydown', key, true)
      window.removeEventListener('blur', close); window.removeEventListener('resize', close); window.removeEventListener('scroll', onScroll, true)
    }
  }, [menu])

  if (!menu) return null
  return createPortal(
    <div ref={ref} className="popover ctxmenu" role="menu" style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999, visibility: pos ? 'visible' : 'hidden' }}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        const items = [...(ref.current?.querySelectorAll<HTMLElement>('[role=menuitem]:not(:disabled)') ?? [])]
        const i = items.indexOf(document.activeElement as HTMLElement)
        if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus() }
        if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus() }
      }}>
      {menu.items.map((it, i) => it.separator
        ? <div key={i} className="menu-sep" role="separator" />
        : (
          <button key={i} role="menuitem" className={'menu-item' + (it.danger ? ' danger' : '')} disabled={it.disabled}
            onClick={() => { setMenu(null); it.onClick?.() }}>
            {it.icon ? <Icon name={it.icon} size={15} /> : <span style={{ width: 15 }} />}
            <span>{it.label}</span>
            {it.shortcut ? <em>{it.shortcut}</em> : null}
          </button>
        ))}
    </div>,
    document.body
  )
}
