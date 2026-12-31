import { app, BrowserWindow, ipcMain, dialog, nativeTheme, shell, session, clipboard, ClipboardItem } from 'electron'
import { join, extname } from 'node:path'
import { writeFileSync } from 'node:fs'
import { EngineManager } from './engine'
import { addRecent, listExamples, pickOpen, pickSave, readRecent, removeRecent, revealFile } from './files'
import { buildMenu } from './menu'
import { IPC, type DocStateReport, type MenuAction } from '../shared/types'

const engine = new EngineManager()
let win: BrowserWindow | null = null
let docState: DocStateReport = { docId: null, name: 'OPRocket', path: null, dirty: false }
let pendingOpen: string | null = null
let forceClose = false

function orkFromArgv(argv: string[]): string | null {
  const start = app.isPackaged ? 1 : 2
  for (const a of argv.slice(start)) {
    if (!a.startsWith('-') && ['.ork', '.rkt'].includes(extname(a).toLowerCase())) return a
  }
  return null
}

function send(channel: string, ...args: unknown[]): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args)
}

function refreshMenu(): void {
  buildMenu({
    send: (a: MenuAction) => send(IPC.menu, a),
    openPath: (p) => send(IPC.openPath, p),
    recent: readRecent(),
    zoom: (a) => { zoomBias = a === 'auto' ? 1 : Math.min(1.5, Math.max(0.7, zoomBias * (a === 'in' ? 1.1 : 1 / 1.1))); applyZoom() }
  })
}

function openPathInRenderer(p: string): void {
  if (win && !win.isDestroyed() && !win.webContents.isLoading()) {
    if (win.isMinimized()) win.restore()
    win.focus()
    send(IPC.openPath, p)
  } else pendingOpen = p
}

/** The interface scales with the window: 1.0 at 1440x860 and up or down from there, so panels keep their proportions. */
let zoomBias = 1
function applyZoom(): void {
  if (!win || win.isDestroyed()) return
  const [w, h] = win.getContentSize()
  const auto = Math.min(w / 1440, h / 860)
  const f = Math.round(Math.min(1.75, Math.max(0.8, auto * zoomBias)) * 20) / 20
  if (Math.abs(win.webContents.getZoomFactor() - f) > 0.001) win.webContents.setZoomFactor(f)
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1040,
    minHeight: 640,
    show: false,
    title: 'OPRocket',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#14151a' : '#f4f3f0',
    autoHideMenuBar: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  })
  win.once('ready-to-show', () => { applyZoom(); win?.show() })
  win.on('resize', applyZoom)
  win.webContents.on('did-finish-load', applyZoom)
  win.on('page-title-updated', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win?.webContents.getURL()) e.preventDefault()
  })
  win.on('close', (e) => {
    if (forceClose || !docState.dirty) return
    e.preventDefault()
    void (async () => {
      const choice = await confirmDiscard(docState.name)
      if (choice === 'cancel') return
      if (choice === 'save') {
        const ok = await saveActive()
        if (!ok) return
      }
      forceClose = true
      win?.close()
    })()
  })
  win.on('closed', () => { win = null })

  if (process.env.ELECTRON_RENDERER_URL && !app.isPackaged) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

async function confirmDiscard(name: string): Promise<'save' | 'discard' | 'cancel'> {
  const opts = {
    type: 'warning' as const,
    buttons: ['Save', "Don't save", 'Cancel'],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
    title: 'Unsaved changes',
    message: `Save changes to “${name}”?`,
    detail: 'Your changes will be lost if you don’t save them.'
  }
  const r = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
  return (['save', 'discard', 'cancel'] as const)[r.response]
}

async function saveActive(): Promise<boolean> {
  if (!docState.docId) return true
  let path = docState.path
  if (!path) {
    path = await pickSave(win, docState.name, 'ork', 'OpenRocket design')
    if (!path) return false
  }
  const r = await engine.call('doc.save', { docId: docState.docId, path })
  if (!r.ok) {
    await dialog.showErrorBox('Could not save', r.error.message)
    return false
  }
  addRecent(path)
  send(IPC.docSaved)
  refreshMenu()
  docState = { ...docState, path, dirty: false }
  return true
}

function registerIpc(): void {
  ipcMain.handle(IPC.engineCall, (_e, method: string, params: Record<string, unknown>) => engine.call(method, params))
  ipcMain.handle(IPC.engineStatus, () => engine.getStatus())
  ipcMain.handle(IPC.engineRestart, () => engine.restart())
  engine.onStatus((s) => send(IPC.engineStatusEvent, s))

  ipcMain.handle(IPC.pickOpen, () => pickOpen(win))
  ipcMain.handle(IPC.pickSaveAs, (_e, name: string) => pickSave(win, name, 'ork', 'OpenRocket design'))
  ipcMain.handle(IPC.pickSaveCsv, (_e, name: string) => pickSave(win, name, 'csv', 'CSV'))
  ipcMain.handle(IPC.savePng, async (_e, name: string, dataUrl: string) => {
    const p = await pickSave(win, name, 'png', 'PNG image')
    if (!p) return null
    writeFileSync(p, Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ''), 'base64'))
    return p
  })
  ipcMain.handle(IPC.saveText, async (_e, name: string, ext: string, label: string, text: string) => {
    const p = await pickSave(win, name, ext.replace(/[^a-z0-9]/gi, '') || 'txt', label)
    if (!p) return null
    writeFileSync(p, text, 'utf8')
    return p
  })
  ipcMain.handle(IPC.clipboardWrite, async (_e, c: { text?: string; imageDataUrl?: string }) => {
    const item: Record<string, string | Blob> = {}
    if (c.text !== undefined) item['text/plain'] = c.text
    if (c.imageDataUrl) item['image/png'] = new Blob([Buffer.from(c.imageDataUrl.replace(/^data:image\/png;base64,/, ''), 'base64')], { type: 'image/png' })
    if (Object.keys(item).length) await clipboard.write([new ClipboardItem(item)])
  })
  ipcMain.handle(IPC.recent, () => readRecent())
  ipcMain.handle(IPC.addRecent, (_e, p: string) => { const r = addRecent(p); refreshMenu(); return r })
  ipcMain.handle(IPC.removeRecent, (_e, p: string) => { const r = removeRecent(p); refreshMenu(); return r })
  ipcMain.handle(IPC.examples, () => listExamples())
  ipcMain.handle(IPC.reveal, (_e, p: string) => revealFile(p))

  ipcMain.on(IPC.docReport, (_e, s: DocStateReport) => {
    docState = s
    if (win && !win.isDestroyed()) {
      win.setTitle(`${s.dirty ? '● ' : ''}${s.name} — OPRocket`)
      win.setDocumentEdited(s.dirty)
    }
  })
  ipcMain.handle(IPC.docConfirmDiscard, (_e, name: string) => confirmDiscard(name))
  ipcMain.handle(IPC.pendingOpen, () => { const p = pendingOpen; pendingOpen = null; return p })
  ipcMain.on(IPC.setTheme, (_e, t: 'system' | 'light' | 'dark') => { nativeTheme.themeSource = t })
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', (_e, argv) => {
    const p = orkFromArgv(argv)
    if (p) openPathInRenderer(p)
    else if (win) { if (win.isMinimized()) win.restore(); win.focus() }
  })
  app.on('open-file', (e, p) => { e.preventDefault(); openPathInRenderer(p) })

  void app.whenReady().then(() => {
    app.setAppUserModelId('app.oprocket.desktop')
    session.defaultSession.webRequest.onHeadersReceived((details, cb) => {
      const dev = !app.isPackaged
      cb({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [
            dev
              ? "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws: http:"
              : "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:"
          ]
        }
      })
    })
    pendingOpen = orkFromArgv(process.argv)
    registerIpc()
    refreshMenu()
    createWindow()
    void engine.start()
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
  })

  app.on('window-all-closed', () => { app.quit() })
  let quitting = false
  app.on('before-quit', (e) => {
    if (quitting) return
    e.preventDefault()
    quitting = true
    void engine.shutdown().finally(() => app.exit(0))
  })
}
