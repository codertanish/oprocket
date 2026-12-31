import { useRef, type ReactNode } from 'react'
import { Row } from './fields'

export const PAINTS: { hex: string; name: string }[] = [
  { hex: '#f3f3f0', name: 'White' }, { hex: '#1b1f26', name: 'Black' }, { hex: '#a9b0b9', name: 'Silver' },
  { hex: '#c8352b', name: 'Red' }, { hex: '#e8742a', name: 'Orange' }, { hex: '#e8b92b', name: 'Yellow' },
  { hex: '#3a9a5b', name: 'Green' }, { hex: '#1f8f8f', name: 'Teal' }, { hex: '#2f6fdd', name: 'Blue' },
  { hex: '#24407a', name: 'Navy' }, { hex: '#7b4fc4', name: 'Purple' }, { hex: '#b98a57', name: 'Wood' }
]

/** Swatches + a custom picker. An empty value means "no colour of its own" (the default drawing colour). */
export function Swatches({ value, onPick, label = 'Colour' }: { value: string; onPick: (hex: string) => void; label?: string }): ReactNode {
  const custom = useRef<HTMLInputElement>(null)
  const isCustom = !!value && !PAINTS.some((p) => p.hex.toLowerCase() === value.toLowerCase())
  return (
    <div className="swatches" role="group" aria-label={label}>
      <button type="button" className={'sw none' + (!value ? ' on' : '')} aria-label="No colour (default)" aria-pressed={!value} data-tip="Default look" onClick={() => onPick('')} />
      {PAINTS.map((p) => (
        <button key={p.hex} type="button" className={'sw' + (value.toLowerCase() === p.hex ? ' on' : '')} style={{ background: p.hex }}
          aria-label={p.name} aria-pressed={value.toLowerCase() === p.hex} data-tip={p.name} onClick={() => onPick(p.hex)} />
      ))}
      <button type="button" className={'sw more' + (isCustom ? ' on' : '')} style={isCustom ? { background: value } : undefined} aria-label="Pick another colour" data-tip="Any colour…" onClick={() => custom.current?.click()}>
        {isCustom ? null : '+'}
      </button>
      <input ref={custom} type="color" className="sw-input" tabIndex={-1} aria-hidden="true" value={isCustom || value ? value : '#2f6fdd'} onChange={(e) => onPick(e.target.value)} />
    </div>
  )
}

export function ColorField({ value, hint, onChange }: { value: string; hint?: string; onChange: (hex: string) => void }): ReactNode {
  return (
    <Row label="Colour" hint={hint}>
      <Swatches value={value} onPick={onChange} />
    </Row>
  )
}
