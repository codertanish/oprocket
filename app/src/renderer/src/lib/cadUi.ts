// State of the CAD export / import dialogs (kept apart from the main store: it is only UI).
import { create } from 'zustand'
import type { CadFileIn } from '@shared/types'
import { flushEdits, toast, useStore } from '@/store'
import { errMsg } from '@/lib/engine'

interface CadUi { mode: 'export' | 'import' | null; file: CadFileIn | null }
export const useCadUi = create<CadUi>(() => ({ mode: null, file: null }))

export function closeCad(): void { useCadUi.setState({ mode: null, file: null }) }

export async function openCadExport(): Promise<void> {
  const s = useStore.getState()
  if (!s.doc || !s.rocket) { toast('Open or create a rocket first, then export it to CAD.', 'info'); return }
  try { await flushEdits() } catch { /* export what is shown */ }
  useCadUi.setState({ mode: 'export', file: null })
}

/** Ask for the file first (native dialog), then show what was recognised in it. */
export async function openCadImport(file?: CadFileIn): Promise<void> {
  if (useStore.getState().engine?.state !== 'ready') { toast('The simulation engine is still starting.', 'info'); return }
  try {
    const f = file ?? (await window.oprocket.cad.pickImport())
    if (f) useCadUi.setState({ mode: 'import', file: f })
  } catch (e) { toast(`Could not read the file: ${errMsg(e)}`, 'error') }
}
