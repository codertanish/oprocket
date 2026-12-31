import type { MenuItem } from '@/components/ContextMenu'
import {
  useStore, select, copySelection, cutSelection, pasteClipboard, duplicateSelected, removeSelected, moveComponent, requestRename, selectAll, requestFit
} from '@/store'
import { findNode, findParent } from '@/lib/scene'

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
const mod = isMac ? '⌘' : 'Ctrl+'

/** Right-click menu for one or more parts of the rocket. Right-clicking a part that is not selected selects it first. */
export function partMenu(id: string | null): MenuItem[] {
  const st = useStore.getState()
  const tree = st.rocket?.tree
  if (!tree) return []
  if (id && !st.selectedIds.includes(id)) select(id)
  const ids = useStore.getState().selectedIds.filter((i) => i !== tree.id)
  const many = ids.length > 1
  const node = id ? findNode(tree, id) : null
  const parent = node ? findParent(tree, node.id) : null
  const idx = node && parent ? parent.children.findIndex((c) => c.id === node.id) : -1
  const isRoot = !!node && node.id === tree.id
  const none = ids.length === 0
  const out: MenuItem[] = []
  if (!isRoot || many) {
    out.push(
      { label: 'Cut', icon: 'copy', shortcut: `${mod}X`, disabled: none, onClick: () => void cutSelection() },
      { label: many ? `Copy ${ids.length} parts` : 'Copy', icon: 'copy', shortcut: `${mod}C`, disabled: none, onClick: () => copySelection() }
    )
  }
  out.push({ label: 'Paste', icon: 'plus', shortcut: `${mod}V`, disabled: st.clipboard.length === 0, onClick: () => void pasteClipboard() })
  if (!isRoot || many) {
    out.push(
      { label: many ? `Duplicate ${ids.length} parts` : 'Duplicate', icon: 'dup', shortcut: `${mod}D`, disabled: none, onClick: () => void duplicateSelected() },
      { separator: true }
    )
    if (!many && node) {
      out.push(
        { label: 'Rename…', icon: 'file', shortcut: 'F2', onClick: () => requestRename() },
        { label: 'Move up', icon: 'up', disabled: idx <= 0, onClick: () => parent && void moveComponent(node.id, parent.id, idx - 1) },
        { label: 'Move down', icon: 'down', disabled: !parent || idx < 0 || idx >= parent.children.length - 1, onClick: () => parent && void moveComponent(node.id, parent.id, idx + 1) },
        { separator: true }
      )
    }
    out.push({ label: many ? `Delete ${ids.length} parts` : 'Delete', icon: 'trash', shortcut: 'Del', danger: true, disabled: none, onClick: () => void removeSelected() })
  } else {
    out.push({ separator: true }, { label: 'Select all parts', shortcut: `${mod}A`, onClick: () => selectAll() })
  }
  return out
}

/** Right-click on empty space in the rocket view. */
export function canvasMenu(): MenuItem[] {
  const st = useStore.getState()
  return [
    { label: 'Paste', icon: 'plus', shortcut: `${mod}V`, disabled: st.clipboard.length === 0, onClick: () => void pasteClipboard() },
    { label: 'Select all parts', shortcut: `${mod}A`, onClick: () => selectAll() },
    { separator: true },
    { label: 'Fit to view', icon: 'fit', shortcut: `${mod}0`, onClick: () => requestFit() }
  ]
}
