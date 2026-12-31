import { Menu, MenuItemConstructorOptions, BrowserWindow, app, shell } from 'electron'
import type { MenuAction, RecentFile } from '@shared/types'

export function buildMenu(opts: {
  send: (a: MenuAction) => void
  openPath: (p: string) => void
  recent: RecentFile[]
  zoom: (a: 'in' | 'out' | 'auto') => void
}): void {
  const { send } = opts
  const mac = process.platform === 'darwin'
  // shortcuts are handled in the renderer (identical everywhere); the menu only displays them
  const item = (label: string, action: MenuAction, accelerator?: string, _soft = false): MenuItemConstructorOptions => ({ label, accelerator, registerAccelerator: false, click: () => send(action) })

  const recentItems: MenuItemConstructorOptions[] = opts.recent.length
    ? opts.recent.slice(0, 8).map((r) => ({ label: r.name, click: () => opts.openPath(r.path) }))
    : [{ label: 'No recent files', enabled: false }]

  const template: MenuItemConstructorOptions[] = [
    ...(mac ? [{ role: 'appMenu' as const }] : []),
    {
      label: '&File',
      submenu: [
        item('&New rocket', 'new', 'CmdOrCtrl+N'),
        item('&Open…', 'open', 'CmdOrCtrl+O'),
        { label: 'Open &recent', submenu: recentItems },
        { type: 'separator' },
        item('&Save', 'save', 'CmdOrCtrl+S'),
        item('Save &as…', 'saveAs', 'CmdOrCtrl+Shift+S'),
        { type: 'separator' },
        item('&Import from CAD (STEP, parts table)…', 'cad:import'),
        item('Export to CA&D (STEP, STL, DXF, SVG, CSV)…', 'cad:export'),
        { type: 'separator' },
        item('&Close design', 'close', 'CmdOrCtrl+W'),
        ...(mac ? [] : [{ type: 'separator' as const }, { role: 'quit' as const, label: 'E&xit' }])
      ]
    },
    {
      label: '&Edit',
      submenu: [
        item('&Undo', 'undo', 'CmdOrCtrl+Z', true),
        item('&Redo', 'redo', process.platform === 'win32' ? 'Ctrl+Y' : 'CmdOrCtrl+Shift+Z', true),
        { type: 'separator' },
        item('Cu&t', 'cut', 'CmdOrCtrl+X', true), item('&Copy', 'copy', 'CmdOrCtrl+C', true), item('&Paste', 'paste', 'CmdOrCtrl+V', true), item('Select &all', 'selectAll', 'CmdOrCtrl+A', true),
        { type: 'separator' },
        item('Re&name component', 'rename', 'F2', true),
        item('&Duplicate selected', 'duplicate', 'CmdOrCtrl+D', true),
        item('&Delete selected', 'delete', 'Delete', true)
      ]
    },
    {
      label: '&View',
      submenu: [
        item('&Design', 'tab:design', 'CmdOrCtrl+1'),
        item('&Motors', 'tab:motors', 'CmdOrCtrl+2'),
        item('&Simulate', 'tab:simulate', 'CmdOrCtrl+3'),
        item('&Parts list', 'tab:parts', 'CmdOrCtrl+4'),
        { type: 'separator' },
        item('&Fit rocket to view', 'fit', 'CmdOrCtrl+0'),
        item('Switch &units (metric / imperial)', 'units', 'CmdOrCtrl+U'),
        item('Switch &theme', 'theme', 'CmdOrCtrl+Shift+L'),
        { type: 'separator' },
        { label: 'Make interface &larger', accelerator: 'CmdOrCtrl+Plus', registerAccelerator: true, click: () => opts.zoom('in') },
        { label: 'Make interface &smaller', accelerator: 'CmdOrCtrl+-', registerAccelerator: true, click: () => opts.zoom('out') },
        { label: 'Interface size: &automatic', click: () => opts.zoom('auto') },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' },
        { role: 'reload', visible: !app.isPackaged }
      ]
    },
    {
      label: '&Help',
      submenu: [
        { label: 'OpenRocket documentation', click: () => void shell.openExternal('https://wiki.openrocket.info/') },
        item('About OPRocket', 'about')
      ]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
  void BrowserWindow
}
