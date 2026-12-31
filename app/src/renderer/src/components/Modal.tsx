import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/** Centered dialog with a dimmed backdrop. Esc / backdrop click closes it; focus is moved inside. */
export function Modal({ title, onClose, children, footer, width = 460 }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: number }): ReactNode {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    ref.current?.querySelector<HTMLElement>('[data-autofocus],button.primary,button,input,select')?.focus()
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    document.addEventListener('keydown', key, true)
    return () => { document.removeEventListener('keydown', key, true); prev?.focus?.() }
  }, [onClose])
  return createPortal(
    <div className="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal" ref={ref} role="dialog" aria-modal="true" aria-label={title} style={{ width }}>
        <header className="modal-h"><h2>{title}</h2></header>
        <div className="modal-b">{children}</div>
        {footer ? <footer className="modal-f">{footer}</footer> : null}
      </div>
    </div>,
    document.body
  )
}
