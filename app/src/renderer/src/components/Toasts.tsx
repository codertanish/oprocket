import type { ReactNode } from 'react'
import { useStore, dismissToast } from '@/store'
import { Icon } from './Icon'

export function Toasts(): ReactNode {
  const toasts = useStore((s) => s.toasts)
  return (
    <div className="toasts" role="region" aria-label="Notifications" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={'toast ' + t.kind} role={t.kind === 'error' ? 'alert' : 'status'}>
          <Icon name={t.kind === 'error' ? 'warn' : t.kind === 'success' ? 'check' : 'info'} size={15} />
          <span>{t.text}</span>
          <button className="icon-btn" aria-label="Dismiss" onClick={() => dismissToast(t.id)}><Icon name="x" size={12} /></button>
        </div>
      ))}
    </div>
  )
}
