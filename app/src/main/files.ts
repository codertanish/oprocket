import { app, dialog, shell, BrowserWindow } from 'electron'
import { existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import type { ExampleFile, RecentFile } from '@shared/types'

const recentFile = (): string => join(app.getPath('userData'), 'recent.json')

export function readRecent(): RecentFile[] {
  try {
    const list = JSON.parse(readFileSync(recentFile(), 'utf8')) as RecentFile[]
    return list.filter((r) => existsSync(r.path))
  } catch { return [] }
}

function writeRecent(list: RecentFile[]): RecentFile[] {
  try { writeFileSync(recentFile(), JSON.stringify(list.slice(0, 12))) } catch { /* ignore */ }
  return list.slice(0, 12)
}

export function addRecent(path: string): RecentFile[] {
  const name = basename(path, extname(path))
  const list = readRecent().filter((r) => r.path.toLowerCase() !== path.toLowerCase())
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
    .map((f) => ({ name: basename(f, '.ork'), path: join(dir, f) }))
}

export async function pickOpen(win: BrowserWindow | null): Promise<string | null> {
  const opts = {
    title: 'Open rocket design',
    properties: ['openFile' as const],
    filters: [{ name: 'Rocket designs', extensions: ['ork', 'rkt'] }, { name: 'All files', extensions: ['*'] }]
  }
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0]
}

export async function pickSave(win: BrowserWindow | null, name: string, ext: string, label: string): Promise<string | null> {
  const opts = {
    defaultPath: join(app.getPath('documents'), `${name.replace(/[\\/:*?"<>|]/g, '_')}.${ext}`),
    filters: [{ name: label, extensions: [ext] }]
  }
  const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
  return r.canceled || !r.filePath ? null : r.filePath
}

export function revealFile(p: string): void { shell.showItemInFolder(p) }
