import { contextBridge, ipcRenderer } from 'electron'
import { IPC, type OprocketApi, type EngineStatus, type MenuAction, type DocStateReport } from '../shared/types'

class EngineCallError extends Error {
  code?: number
  constructor(message: string, code?: number) { super(message); this.name = 'EngineError'; this.code = code }
}

function listen<T>(channel: string, cb: (v: T) => void): () => void {
  const h = (_e: unknown, v: T): void => cb(v)
  ipcRenderer.on(channel, h)
  return () => ipcRenderer.removeListener(channel, h)
}

const api: OprocketApi = {
  platform: process.platform,
  engine: {
    async call(method, params = {}) {
      const r = await ipcRenderer.invoke(IPC.engineCall, method, params)
      if (r.ok) return r.result
      throw new EngineCallError(r.error.message, r.error.code)
    },
    status: () => ipcRenderer.invoke(IPC.engineStatus),
    restart: () => ipcRenderer.invoke(IPC.engineRestart),
    onStatus: (cb) => listen<EngineStatus>(IPC.engineStatusEvent, cb)
  },
  files: {
    pickOpen: () => ipcRenderer.invoke(IPC.pickOpen),
    pickSaveAs: (n) => ipcRenderer.invoke(IPC.pickSaveAs, n),
    pickSaveCsv: (n) => ipcRenderer.invoke(IPC.pickSaveCsv, n),
    savePng: (n, d) => ipcRenderer.invoke(IPC.savePng, n, d),
    saveText: (n, e, l, t) => ipcRenderer.invoke(IPC.saveText, n, e, l, t),
    recent: () => ipcRenderer.invoke(IPC.recent),
    addRecent: (p) => ipcRenderer.invoke(IPC.addRecent, p),
    removeRecent: (p) => ipcRenderer.invoke(IPC.removeRecent, p),
    examples: () => ipcRenderer.invoke(IPC.examples),
    reveal: (p) => ipcRenderer.invoke(IPC.reveal, p)
  },
  cad: {
    pickImport: () => ipcRenderer.invoke(IPC.cadPickImport),
    saveFiles: (files) => ipcRenderer.invoke(IPC.cadSaveFiles, files)
  },
  clipboard: { write: (c) => ipcRenderer.invoke(IPC.clipboardWrite, c) },
  doc: {
    report: (s: DocStateReport) => ipcRenderer.send(IPC.docReport, s),
    confirmDiscard: (n) => ipcRenderer.invoke(IPC.docConfirmDiscard, n),
    onSaved: (cb) => listen<void>(IPC.docSaved, cb)
  },
  onMenu: (cb) => listen<MenuAction>(IPC.menu, cb),
  onOpenPath: (cb) => listen<string>(IPC.openPath, cb),
  takePendingOpen: () => ipcRenderer.invoke(IPC.pendingOpen),
  setTheme: (t) => ipcRenderer.send(IPC.setTheme, t)
}

contextBridge.exposeInMainWorld('oprocket', api)
