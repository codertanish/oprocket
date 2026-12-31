import { lazy, Suspense, useEffect, type ReactNode } from 'react'
import {
  useStore, initApp, newDoc, openDialog, openPath, saveDoc, saveDocAs, closeDoc, undo, redo, setTab, requestFit,
  setUnits, cycleTheme, removeSelected, duplicateSelected, requestRename, toast,
  copySelection, cutSelection, pasteClipboard, selectAll, select
} from './store'
import { TopBar } from './components/TopBar'
import { StartScreen } from './components/StartScreen'
import { DesignTab } from './components/DesignTab'
import { Toasts } from './components/Toasts'
import { EngineError } from './components/EngineGate'
import { ErrorBoundary } from './components/ErrorBoundary'
import { TooltipHost } from './components/TooltipHost'
import { ContextMenuHost } from './components/ContextMenu'
import { openCadExport, openCadImport, useCadUi } from './lib/cadUi'

const MotorsTab = lazy(() => import('./components/MotorsTab').then((m) => ({ default: m.MotorsTab })))
const BomTab = lazy(() => import('./components/BomTab').then((m) => ({ default: m.BomTab })))
const CadDialogs = lazy(() => import('./components/CadDialog').then((m) => ({ default: m.CadDialogs })))
const SimulateTab = lazy(() => import('./components/SimulateTab').then((m) => ({ default: m.SimulateTab })))

function isTyping(el: EventTarget | null): boolean {
  const t = el as HTMLElement | null
  if (!t) return false
  return t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable
}

export function App(): ReactNode {
  const doc = useStore((s) => s.doc)
  const tab = useStore((s) => s.tab)
  const opening = useStore((s) => s.opening)
  const cadOpen = useCadUi((s) => !!s.mode)

  useEffect(() => {
    void initApp().then(async () => {
      const p = await window.oprocket.takePendingOpen()
      if (p) void openPath(p)
    })
    const api = window.oprocket
    const offOpen = api.onOpenPath((p) => void openPath(p))
    const offMenu = api.onMenu((a) => {
      const st = useStore.getState()
      const hasDoc = !!st.doc
      switch (a) {
        case 'new': void newDoc(); break
        case 'open': void openDialog(); break
        case 'save': void saveDoc(); break
        case 'saveAs': void saveDocAs(); break
        case 'close': void closeDoc(); break
        case 'undo': if (hasDoc) { if (isTyping(document.activeElement)) document.execCommand('undo'); else void undo() } break
        case 'redo': if (hasDoc) { if (isTyping(document.activeElement)) document.execCommand('redo'); else void redo() } break
        case 'tab:design': if (hasDoc) setTab('design'); break
        case 'tab:motors': if (hasDoc) setTab('motors'); break
        case 'tab:simulate': if (hasDoc) setTab('simulate'); break
        case 'tab:parts': if (hasDoc) setTab('parts'); break
        case 'fit': requestFit(); break
        case 'units': setUnits(st.units === 'metric' ? 'imperial' : 'metric'); break
        case 'theme': cycleTheme(); break
        case 'delete': if (hasDoc && !isTyping(document.activeElement)) void removeSelected(); break
        case 'duplicate': if (hasDoc && !isTyping(document.activeElement)) void duplicateSelected(); break
        case 'cut': if (isTyping(document.activeElement)) document.execCommand('cut'); else if (hasDoc && st.tab === 'design') void cutSelection(); break
        case 'copy': if (isTyping(document.activeElement)) document.execCommand('copy'); else if (hasDoc && st.tab === 'design') copySelection(); break
        case 'paste': if (isTyping(document.activeElement)) document.execCommand('paste'); else if (hasDoc && st.tab === 'design') void pasteClipboard(); break
        case 'selectAll': if (isTyping(document.activeElement)) document.execCommand('selectAll'); else if (hasDoc && st.tab === 'design') selectAll(); break
        case 'rename': if (hasDoc) { setTab('design'); requestRename() } break
        case 'cad:import': void openCadImport(); break
        case 'cad:export': void openCadExport(); break
        case 'about': toast('OPRocket – physics by the OpenRocket 24.12 core (GPL-3.0).', 'info', 6000); break
      }
    })
    return () => { offOpen(); offMenu() }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const st = useStore.getState()
      const mod = e.ctrlKey || e.metaKey
      const typing = isTyping(e.target)
      const k = e.key.toLowerCase()
      if (mod && !e.altKey) {
        if (k === 'n' && !e.shiftKey) { e.preventDefault(); void newDoc(); return }
        if (k === 'o') { e.preventDefault(); void openDialog(); return }
        if (k === 'u') { e.preventDefault(); setUnits(st.units === 'metric' ? 'imperial' : 'metric'); return }
        if (k === 'l' && e.shiftKey) { e.preventDefault(); cycleTheme(); return }
      }
      if (!st.doc) return
      if (mod && !e.altKey) {
        if (k === 's') { e.preventDefault(); void (e.shiftKey ? saveDocAs() : saveDoc()); return }
        if (k === 'w') { e.preventDefault(); void closeDoc(); return }
        if (k === '1') { e.preventDefault(); setTab('design'); return }
        if (k === '2') { e.preventDefault(); setTab('motors'); return }
        if (k === '3') { e.preventDefault(); setTab('simulate'); return }
        if (k === '4') { e.preventDefault(); setTab('parts'); return }
        if (k === '0') { e.preventDefault(); requestFit(); return }
      }
      if (mod && !e.altKey && (e.key === 'z' || e.key === 'Z') && !typing) { e.preventDefault(); void (e.shiftKey ? redo() : undo()) }
      else if (mod && (e.key === 'y' || e.key === 'Y') && !typing) { e.preventDefault(); void redo() }
      else if (mod && k === 'd' && !typing && st.tab === 'design') { e.preventDefault(); void duplicateSelected() }
      else if (mod && k === 'a' && !typing && st.tab === 'design') { e.preventDefault(); selectAll() }
      else if (mod && k === 'c' && !typing && st.tab === 'design') { e.preventDefault(); copySelection() }
      else if (mod && k === 'x' && !typing && st.tab === 'design') { e.preventDefault(); void cutSelection() }
      else if (mod && k === 'v' && !typing && st.tab === 'design') { e.preventDefault(); void pasteClipboard() }
      else if (e.key === 'F2' && !typing && st.tab === 'design') { e.preventDefault(); requestRename() }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && !typing && st.tab === 'design') { e.preventDefault(); void removeSelected() }
      else if (e.key === 'Escape' && !typing && st.tab === 'design' && !document.querySelector('[role=dialog],.popover')) select(st.rocket?.tree.id ?? null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="app">
      <TopBar />
      <div className="stage">
        <ErrorBoundary resetKey={`${doc?.docId ?? ''}:${tab}`}>
          {!doc ? <StartScreen /> : tab === 'design' ? <DesignTab /> : (
            <Suspense fallback={<div className="loading-pane">Loading…</div>}>{tab === 'motors' ? <MotorsTab /> : tab === 'parts' ? <BomTab /> : <SimulateTab />}</Suspense>
          )}
        </ErrorBoundary>
        {opening && !doc ? <div className="opening-bar" role="status" aria-live="polite">Opening…</div> : null}
      </div>
      <Toasts />
      <TooltipHost />
      <ContextMenuHost />
      {cadOpen ? <Suspense fallback={null}><CadDialogs /></Suspense> : null}
      <EngineError />
    </div>
  )
}
