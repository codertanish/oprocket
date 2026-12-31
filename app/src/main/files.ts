import { app, dialog, shell, BrowserWindow } from 'electron'
import { existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import type { ExampleFile, RecentFile } from '@shared/types'

const recentFile = (): string => join(app.getPath('userData'), 'recent.json')

/**
 * Paths the user (or the OS) has handed to the app: file dialogs, the recent list, bundled examples, a file double-clicked or
 * dropped on the exe. The page may only ask the engine to read or write these, so a compromised renderer cannot make it touch
 * arbitrary files.
 */
const approved = new Set<string>()
const norm = (p: string): string => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p))
export function approve(p: string): string { approved.add(norm(p)); return p }
export function isApproved(p: unknown): boolean { return typeof p === 'string' && p.length > 0 && approved.has(norm(p)) }

export function readRecent(): RecentFile[] {
  try {
    const list = JSON.parse(readFileSync(recentFile(), 'utf8')) as RecentFile[]
    return list.filter((r) => typeof r?.path === 'string' && existsSync(r.path)).map((r) => { approve(r.path); return r })
  } catch { return [] }
}

function writeRecent(list: RecentFile[]): RecentFile[] {
  try { writeFileSync(recentFile(), JSON.stringify(list.slice(0, 12))) } catch { /* ignore */ }
  return list.slice(0, 12)
}

export function addRecent(path: string): RecentFile[] {
  const name = basename(path, extname(path))
  const list = readRecent().filter((r) => r.path.toLowerCase() !== path.toLowerCase())
  approve(path)
  list.unshift({ path, name, openedAt: Date.now() })
  if (process.platform === 'win32' || process.platform === 'darwin') app.addRecentDocument(path)
  return writeRecent(list)
}

export function removeRecent(path: string): RecentFile[] {
  return writeRecent(readRecent().filter((r) => r.path !== path))
}

/** examples/ lives in the repo in development and in resources/ when packaged. */
export function examplesDir(): string | null {
  const candidates = app.isPackaged
    ? [join(process.resourcesPath, 'examples')]
    : [resolve(app.getAppPath(), '..', 'examples'), resolve(process.cwd(), '..', 'examples'), resolve(process.cwd(), 'examples')]
  return candidates.find((d) => existsSync(d)) ?? null
}

export function listExamples(): ExampleFile[] {
  const dir = examplesDir()
  if (!dir) return []
  return readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith('.ork'))
    .sort((a, b) => a.localeCompare(b))
    .map((f) => ({ name: basename(f, '.ork'), path: approve(join(dir, f)) }))
}

export async function pickOpen(win: BrowserWindow | null): Promise<string | null> {
  const opts = {
    title: 'Open rocket design',
    properties: ['openFile' as const],
    filters: [{ name: 'Rocket designs', extensions: ['ork', 'rkt'] }, { name: 'All files', extensions: ['*'] }]
  }
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
  return r.canceled || !r.filePaths[0] ? null : approve(r.filePaths[0])
}

export async function pickSave(win: BrowserWindow | null, name: string, ext: string, label: string): Promise<string | null> {
  const opts = {
    defaultPath: join(app.getPath('documents'), `${String(name).replace(/[\\/:*?"<>|]/g, '_')}.${ext}`),
    filters: [{ name: label, extensions: [ext] }]
  }
  const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
  return r.canceled || !r.filePath ? null : approve(r.filePath)
}

export function revealFile(p: string): void { if (isApproved(p)) shell.showItemInFolder(p) }
