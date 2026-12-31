import type { ReactNode } from 'react'
import { useStore, setTab, undo, redo, saveDoc, closeDoc, setUnits, cycleTheme, setDragMotors, type Tab } from '@/store'
import { Icon, Logo } from './Icon'
import { Segmented } from './fields'
import { openCadExport } from '@/lib/cadUi'

const TABS: { id: Tab; label: string; icon: string; key: string }[] = [
  { id: 'design', label: 'Design', icon: 'design', key: '1' },
  { id: 'motors', label: 'Motors', icon: 'motor', key: '2' },
  { id: 'simulate', label: 'Simulate', icon: 'chart', key: '3' },
  { id: 'parts', label: 'Parts list', icon: 'table', key: '4' }
]

export function TopBar(): ReactNode {
  const doc = useStore((s) => s.doc)
  const tab = useStore((s) => s.tab)
  const units = useStore((s) => s.units)
  const theme = useStore((s) => s.theme)
  const canUndo = useStore((s) => s.undoStack.length > 0)
  const canRedo = useStore((s) => s.redoStack.length > 0)
  const dragMotors = useStore((s) => s.dragMotors)
  const themeIcon = theme === 'light' ? 'sun' : theme === 'dark' ? 'moon' : 'monitor'
  return (
    <header className="topbar">
      <div className="tb-left">
        <button className="home-btn" title="Close design and return to start" onClick={() => void closeDoc()} aria-label="Back to start"><Logo size={22} /></button>
        {doc ? (
          <div className="docname" title={doc.path ?? 'Not saved yet'}>
            <b>{doc.name}</b>
            {doc.dirty ? <i className="dirty" title="Unsaved changes" aria-label="Unsaved changes" /> : null}
          </div>
        ) : <b className="appname">OPRocket</b>}
      </div>
      {doc ? (
        <nav className="tabs" role="tablist" aria-label="Workspace">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)} title={`${t.label} (Ctrl+${t.key})`}>
              <Icon name={t.icon} size={15} />{t.label}
            </button>
          ))}
        </nav>
      ) : <span />}
      <div className="tb-right">
        {doc && tab === 'motors' ? (
          <button type="button" role="switch" aria-checked={dragMotors} className={'dnd-toggle' + (dragMotors ? ' on' : '')} onClick={() => setDragMotors(!dragMotors)}
            title="When on, drag a motor from the list onto a motor mount, then choose its exact details">
            <Icon name="grip" size={14} /> Drag &amp; drop motors <span className={'switch' + (dragMotors ? ' on' : '')} aria-hidden="true"><span /></span>
          </button>
        ) : null}
        {doc ? (
          <>
            <button className="icon-btn" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!canUndo} onClick={() => void undo()}><Icon name="undo" /></button>
            <button className="icon-btn" title="Redo (Ctrl+Y)" aria-label="Redo" disabled={!canRedo} onClick={() => void redo()}><Icon name="redo" /></button>
            <button className="icon-btn" title="Export to CAD (STEP, STL, DXF…)" aria-label="Export to CAD" onClick={() => void openCadExport()}><Icon name="download" /></button>
            <span className="vsep" />
          </>
        ) : null}
        <Segmented label="Units" value={units} onChange={setUnits} options={[{ id: 'metric', label: 'mm · g', title: 'Metric' }, { id: 'imperial', label: 'in · oz', title: 'Imperial' }]} />
        <button className="icon-btn" title={`Theme: ${theme} (click to change)`} aria-label={`Theme: ${theme}`} onClick={cycleTheme}><Icon name={themeIcon} /></button>
        {doc ? <button className="btn small primary save" onClick={() => void saveDoc()} disabled={!doc.dirty && !!doc.path}><Icon name="save" size={14} /> Save</button> : null}
      </div>
    </header>
  )
}
