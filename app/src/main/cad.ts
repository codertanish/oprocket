// File access for CAD export / import. The CAD translation itself (@oprocket/cad) runs in the renderer; main only shows the
// dialogs and moves bytes, so the page never gets to pick a path on its own.
import { app, dialog, type BrowserWindow } from 'electron'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import type { CadFileIn, CadFileOut } from '../shared/types'
import { approve } from './files'

const MAX_IMPORT = 300 * 1024 * 1024
const MAX_EXPORT = 600 * 1024 * 1024
const ALLOWED_OUT = new Set(['.step', '.stp', '.stl', '.dxf', '.svg', '.csv', '.json'])

export async function pickCadImport(win: BrowserWindow | null): Promise<CadFileIn | null> {
  const opts = {
    title: 'Import a design from CAD',
    properties: ['openFile' as const],
    filters: [
      { name: 'CAD files and parts tables', extensions: ['step', 'stp', 'csv', 'json'] },
      { name: 'STEP', extensions: ['step', 'stp'] },
      { name: 'Parts table', extensions: ['csv', 'json'] },
      { name: 'All files', extensions: ['*'] }
    ]
  }
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
  const p = r.canceled ? null : r.filePaths[0]
  if (!p) return null
  approve(p)
  const size = statSync(p).size
  if (size > MAX_IMPORT) throw new Error(`That file is ${(size / 1048576).toFixed(0)} MB; the importer reads files up to ${MAX_IMPORT / 1048576} MB. Export only the rocket parts from CAD.`)
  return { path: p, name: basename(p), text: readFileSync(p, 'utf8') }
}

function cleanName(n: unknown): string {
  const b = basename(String(n ?? '')).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim()
  if (!b || b.startsWith('.')) throw new Error('Bad file name')
  if (!ALLOWED_OUT.has(extname(b).toLowerCase())) throw new Error(`Files of type “${extname(b)}” cannot be written from here`)
  return b.slice(0, 160)
}

function bytesOf(f: CadFileOut): Buffer {
  if (typeof f.text === 'string') return Buffer.from(f.text, 'utf8')
  if (f.bytes instanceof Uint8Array) return Buffer.from(f.bytes.buffer, f.bytes.byteOffset, f.bytes.byteLength)
  throw new Error('A file has no content')
}

/** One file: a save dialog. Several files: pick a folder (existing files are only replaced after asking). Returns the written paths, or null when cancelled. */
export async function saveCadFiles(win: BrowserWindow | null, files: unknown): Promise<string[] | null> {
  if (!Array.isArray(files) || !files.length || files.length > 500) throw new Error('Nothing to save')
  const list = (files as CadFileOut[]).map((f) => ({ name: cleanName(f?.name), data: bytesOf(f) }))
  if (list.reduce((s, f) => s + f.data.length, 0) > MAX_EXPORT) throw new Error('The export is too large to write')
  if (list.length === 1) {
    const f = list[0]
    const ext = extname(f.name).slice(1)
    const opts = { defaultPath: join(app.getPath('documents'), f.name), filters: [{ name: ext.toUpperCase(), extensions: [ext] }] }
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (r.canceled || !r.filePath) return null
    writeFileSync(approve(r.filePath), f.data)
    return [r.filePath]
  }
  const opts = { title: `Choose a folder for ${list.length} files`, properties: ['openDirectory' as const, 'createDirectory' as const] }
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
  const dir = r.canceled ? null : r.filePaths[0]
  if (!dir) return null
  const clash = list.filter((f) => existsSync(join(dir, f.name)))
  if (clash.length) {
    const box = {
      type: 'question' as const, buttons: ['Replace', 'Cancel'], defaultId: 1, cancelId: 1,
      message: `${clash.length} file${clash.length === 1 ? '' : 's'} in this folder will be replaced.`, detail: clash.slice(0, 6).map((f) => f.name).join('\n') + (clash.length > 6 ? '\n…' : '')
    }
    const c = win ? await dialog.showMessageBox(win, box) : await dialog.showMessageBox(box)
    if (c.response !== 0) return null
  }
  return list.map((f) => { const p = join(dir, f.name); writeFileSync(approve(p), f.data); return p })
}
