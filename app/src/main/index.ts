import { app, BrowserWindow, ipcMain, dialog, nativeTheme, shell, session, clipboard, ClipboardItem } from 'electron'
import { join, extname } from 'node:path'
import { writeFileSync } from 'node:fs'
import { EngineManager } from './engine'
import { addRecent, approve, isApproved, listExamples, pickOpen, pickSave, readRecent, removeRecent, revealFile } from './files'
import { pickCadImport, saveCadFiles } from './cad'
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
  approve(p)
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

/** Only plain https links leave the app (no credentials in the URL, no other schemes). */
function openExternalSafe(url: string): void {
  try {
    const u = new URL(url)
    if (u.protocol === 'https:' && !u.username && !u.password) void shell.openExternal(u.href)
  } catch { /* not a URL */ }
}

/** True for messages from our own window's own page (not a child frame, not some other page). */
function trusted(e: { sender: Electron.WebContents; senderFrame?: Electron.WebFrameMain | null }): boolean {
  if (!win || win.isDestroyed() || e.sender !== win.webContents) return false
  const f = e.senderFrame
  if (!f || f !== win.webContents.mainFrame) return false
  const url = f.url
  if (app.isPackaged || !process.env.ELECTRON_RENDERER_URL) return url.startsWith('file://')
  return url.startsWith(process.env.ELECTRON_RENDERER_URL)
}

const str = (v: unknown, max = 1024): string => { if (typeof v !== 'string' || v.length > max) throw new Error('Bad argument'); return v }
const BIG = 64 * 1024 * 1024
/** Methods that take a file path may only touch files the user chose (see files.ts). */
const PATH_METHODS = new Set(['doc.open', 'doc.save', 'sim.exportCsv'])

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
    openExternalSafe(url)
    return { action: 'deny' }
  })
  const lockNavigation = (e: { preventDefault(): void }, url: string): void => { if (url !== win?.webContents.getURL()) e.preventDefault() }
  win.webContents.on('will-navigate', lockNavigation)
  win.webContents.on('will-redirect', lockNavigation)
  win.webContents.on('will-attach-webview', (e) => e.preventDefault())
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
  const handle = (channel: string, fn: (...a: any[]) => unknown): void => {
    ipcMain.handle(channel, (e, ...a) => {
      if (!trusted(e)) throw new Error('Blocked: untrusted sender')
      return fn(...a)
    })
  }
  const on = (channel: string, fn: (...a: any[]) => void): void => {
    ipcMain.on(channel, (e, ...a) => { if (trusted(e)) fn(...a) })
  }

  handle(IPC.engineCall, (method: unknown, params: unknown) => {
    const m = str(method, 80)
    if (!/^[a-z]+\.[A-Za-z]+$/.test(m)) throw new Error('Bad method')
    const p = params && typeof params === 'object' && !Array.isArray(params) ? (params as Record<string, unknown>) : {}
    if (PATH_METHODS.has(m) && p.path !== undefined && !isApproved(p.path)) {
      return { ok: false, error: { code: -3, message: 'That file was not chosen through the app (use Open or Save As).' } }
    }
    return engine.call(m, p)
  })
  handle(IPC.engineStatus, () => engine.getStatus())
  handle(IPC.engineRestart, () => engine.restart())
  engine.onStatus((s) => send(IPC.engineStatusEvent, s))

  handle(IPC.pickOpen, () => pickOpen(win))
  handle(IPC.pickSaveAs, (name: unknown) => pickSave(win, str(name, 200), 'ork', 'OpenRocket design'))
  handle(IPC.pickSaveCsv, (name: unknown) => pickSave(win, str(name, 200), 'csv', 'CSV'))
  handle(IPC.savePng, async (name: unknown, dataUrl: unknown) => {
    const d = str(dataUrl, BIG)
    if (!d.startsWith('data:image/png;base64,')) throw new Error('Bad image')
    const p = await pickSave(win, str(name, 200), 'png', 'PNG image')
    if (!p) return null
    writeFileSync(p, Buffer.from(d.slice('data:image/png;base64,'.length), 'base64'))
    return p
  })
  handle(IPC.saveText, async (name: unknown, ext: unknown, label: unknown, text: unknown) => {
    const t = str(text, BIG)
    const e = str(ext, 12).replace(/[^a-z0-9]/gi, '') || 'txt'
    if (/^(exe|bat|cmd|com|ps1|vbs|js|jse|wsf|msi|scr|lnk|reg|dll|sh|command)$/i.test(e)) throw new Error('That file type is not allowed')
    const p = await pickSave(win, str(name, 200), e, str(label, 80))
    if (!p) return null
    writeFileSync(p, t, 'utf8')
    return p
  })
  handle(IPC.cadPickImport, () => pickCadImport(win))
  handle(IPC.cadSaveFiles, (files: unknown) => saveCadFiles(win, files))
  handle(IPC.clipboardWrite, async (c: unknown) => {
    const o = (c && typeof c === 'object' ? c : {}) as { text?: unknown; imageDataUrl?: unknown }
    const item: Record<string, string | Blob> = {}
    if (o.text !== undefined) item['text/plain'] = str(o.text, BIG)
    if (o.imageDataUrl) {
      const d = str(o.imageDataUrl, BIG)
      if (!d.startsWith('data:image/png;base64,')) throw new Error('Bad image')
      item['image/png'] = new Blob([Buffer.from(d.slice('data:image/png;base64,'.length), 'base64')], { type: 'image/png' })
    }
    if (Object.keys(item).length) await clipboard.write([new ClipboardItem(item)])
  })
  handle(IPC.recent, () => readRecent())
  handle(IPC.addRecent, (p: unknown) => { if (!isApproved(p)) return readRecent(); const r = addRecent(p as string); refreshMenu(); return r })
  handle(IPC.removeRecent, (p: unknown) => { const r = removeRecent(str(p, 4096)); refreshMenu(); return r })
  handle(IPC.examples, () => listExamples())
  handle(IPC.reveal, (p: unknown) => revealFile(str(p, 4096)))

  on(IPC.docReport, (s: DocStateReport) => {
    if (!s || typeof s !== 'object') return
    docState = { docId: typeof s.docId === 'string' ? s.docId : null, name: String(s.name ?? 'OPRocket').slice(0, 200), path: typeof s.path === 'string' ? s.path : null, dirty: !!s.dirty }
    if (win && !win.isDestroyed()) {
      win.setTitle(`${docState.dirty ? '● ' : ''}${docState.name} — OPRocket`)
      win.setDocumentEdited(docState.dirty)
    }
  })
  handle(IPC.docConfirmDiscard, (name: unknown) => confirmDiscard(str(name, 200)))
  handle(IPC.pendingOpen, () => { const p = pendingOpen; pendingOpen = null; return p })
  on(IPC.setTheme, (t: unknown) => { if (t === 'system' || t === 'light' || t === 'dark') nativeTheme.themeSource = t })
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
  app.on('open-file', (e, p) => { e.preventDefault(); if (['.ork', '.rkt'].includes(extname(p).toLowerCase())) openPathInRenderer(p) })

  void app.whenReady().then(() => {
    app.setAppUserModelId('app.oprocket.desktop')
    // the app needs no camera, microphone, geolocation, notifications, etc.
    session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false))
    session.defaultSession.setPermissionCheckHandler(() => false)
    session.defaultSession.webRequest.onHeadersReceived((details, cb) => {
      const dev = !app.isPackaged
      cb({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [
            dev
              ? "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws: http:; object-src 'none'; base-uri 'none'; form-action 'none'"
              : "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'"
          ]
        }
      })
    })
    pendingOpen = orkFromArgv(process.argv)
    if (pendingOpen) approve(pendingOpen)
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
