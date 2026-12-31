import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { TreeNode } from '@shared/types'
import { useStore, select, addComponent, removeComponent, moveComponent, duplicateComponent, renameComponent, loadCatalog, toast, selectMany, removeSelected } from '@/store'
import { findNode, findParent } from '@/lib/scene'
import { canContain, resolveTarget } from '@/lib/compat'
import { formatQty } from '@/lib/units'
import { Icon } from './Icon'
import { Popover } from './Popover'
import { PartsPalette } from './PartsPalette'
import { showContextMenu } from './ContextMenu'
import { PART_INFO } from '@/lib/partInfo'
import { partMenu } from '@/lib/menus'
import { paletteDrag } from '@/lib/dnd'

interface Row { node: TreeNode; depth: number; parent: TreeNode | null }

const CATEGORY_ORDER = ['Body', 'Fins', 'Internal', 'Recovery', 'External', 'Mass', 'Stage']
const CONTAINERS = new Set(['AxialStage', 'ParallelStage', 'PodSet', 'BodyTube', 'Transition', 'NoseCone', 'InnerTube', 'Rocket'])

function AddMenu(): ReactNode {
  const catalog = useStore((s) => s.catalog)
  const tree = useStore((s) => s.rocket?.tree)
  const selectedId = useStore((s) => s.selectedId)
  const [open, setOpen] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (open && !catalog.length) void loadCatalog() }, [open, catalog.length])
  const sel = tree && selectedId ? findNode(tree, selectedId) : null

  const groups = useMemo(() => {
    if (!tree) return []
    const m = new Map<string, { type: string; label: string; parentName: string; parentId: string; index?: number }[]>()
    for (const c of catalog) {
      const t = resolveTarget(tree, sel, c.type)
      if (!t) continue
      if (!m.has(c.category)) m.set(c.category, [])
      m.get(c.category)!.push({ type: c.type, label: c.label, parentName: t.parentName, parentId: t.parentId, index: t.index })
    }
    return CATEGORY_ORDER.filter((k) => m.has(k)).map((k) => ({ category: k, items: m.get(k)! }))
  }, [catalog, tree, sel])

  return (
    <>
      <button ref={btn} className="btn small primary" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}>
        <Icon name="plus" size={14} /> Add
      </button>
      {open ? (
        <Popover anchor={btn.current} onClose={() => setOpen(false)} align="left" className="addmenu" label="Add component">
          {groups.length === 0 ? <p className="muted pad">Nothing can be added to “{sel?.name}”.</p> : null}
          {groups.map((g) => (
            <div key={g.category} className="menu-group">
              <div className="menu-title">{g.category}</div>
              {g.items.map((it) => (
                <button key={it.type} role="menuitem" className="menu-item" onClick={() => { setOpen(false); void addComponent(it.type, it.parentId, it.index) }}>
                  <Icon name={it.type} size={16} />
                  <span>{it.label}</span>
                  {it.parentId !== sel?.id ? <em>in {it.parentName}</em> : null}
                </button>
              ))}
            </div>
          ))}
        </Popover>
      ) : null}
    </>
  )
}

export function TreePanel(): ReactNode {
  const tree = useStore((s) => s.rocket?.tree)
  const selectedId = useStore((s) => s.selectedId)
  const selectedIds = useStore((s) => s.selectedIds)
  const units = useStore((s) => s.units)
  const renameReq = useStore((s) => s.renameRequest)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [renaming, setRenaming] = useState<string | null>(null)
  const [drop, setDrop] = useState<{ id: string; pos: 'before' | 'after' | 'inside' } | null>(null)
  const dragId = useRef<string | null>(null)
  const anchor = useRef<string | null>(null)
  const selSet = useMemo(() => new Set(selectedIds), [selectedIds])

  useEffect(() => { if (renameReq > 0 && selectedId && selectedId !== tree?.id) setRenaming(selectedId) }, [renameReq]) // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = []
    if (!tree) return out
    const walk = (n: TreeNode, depth: number, parent: TreeNode | null): void => {
      out.push({ node: n, depth, parent })
      if (!collapsed.has(n.id)) n.children.forEach((c) => walk(c, depth + 1, n))
    }
    walk(tree, 0, null)
    return out
  }, [tree, collapsed])

  if (!tree) return <aside className="tree" />
  const sel = selectedId ? findNode(tree, selectedId) : null
  const selParent = sel ? findParent(tree, sel.id) : null
  const selIndex = sel && selParent ? selParent.children.findIndex((c) => c.id === sel.id) : -1

  const toggle = (id: string): void => setCollapsed((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n })

  const onKey = (e: React.KeyboardEvent): void => {
    if ((e.target as HTMLElement).tagName === 'INPUT') return
    const i = rows.findIndex((r) => r.node.id === selectedId)
    if (e.key === 'ArrowDown') { e.preventDefault(); if (rows[i + 1]) select(rows[i + 1].node.id, e.shiftKey ? 'add' : 'replace') }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (i > 0) select(rows[i - 1].node.id, e.shiftKey ? 'add' : 'replace') }
    else if (e.key === 'ArrowRight' && sel && collapsed.has(sel.id)) toggle(sel.id)
    else if (e.key === 'ArrowLeft' && sel) { if (!collapsed.has(sel.id) && sel.children.length) toggle(sel.id); else if (selParent) select(selParent.id) }
    else if (e.key === 'F2' && sel && sel.id !== tree.id) setRenaming(sel.id)
    else if ((e.key === 'Delete' || e.key === 'Backspace') && sel && sel.id !== tree.id) { e.preventDefault(); e.stopPropagation(); void removeSelected() }
    else if (e.altKey && e.key === 'ArrowUp') { /* handled above */ }
  }

  const onDragOver = (e: React.DragEvent, r: Row): void => {
    if (paletteDrag.type) {
      e.preventDefault()
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
      const y = (e.clientY - rect.top) / rect.height
      setDrop({ id: r.node.id, pos: y > 0.3 && y < 0.7 ? 'inside' : y < 0.5 ? 'before' : 'after' })
      return
    }
    if (!dragId.current || dragId.current === r.node.id) return
    // no dropping a node into its own subtree
    const dragged = findNode(tree, dragId.current)
    if (dragged && findNode(dragged, r.node.id)) return
    e.preventDefault()
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const y = (e.clientY - rect.top) / rect.height
    const container = CONTAINERS.has(r.node.type)
    const pos = container && y > 0.3 && y < 0.7 ? 'inside' : y < 0.5 ? 'before' : 'after'
    setDrop({ id: r.node.id, pos })
  }
  const onDrop = (r: Row): void => {
    if (paletteDrag.type) {
      const type = paletteDrag.type
      const d0 = drop
      paletteDrag.type = null
      setDrop(null)
      let parent: TreeNode | null = null
      let index: number | undefined
      if (d0?.pos === 'inside' && canContain(r.node, type)) { parent = r.node; index = r.node.children.length }
      else if (r.parent && canContain(r.parent, type)) { parent = r.parent; index = r.parent.children.findIndex((c) => c.id === r.node.id) + (d0?.pos === 'before' ? 0 : 1) }
      else { const t = resolveTarget(tree, r.node, type); if (t) { parent = findNode(tree, t.parentId); index = t.index } }
      if (parent) void addComponent(type, parent.id, index)
      else toast('That part can’t go there.', 'error')
      return
    }
    const id = dragId.current
    const d = drop
    dragId.current = null
    setDrop(null)
    if (!id || !d) return
    const dragged = findNode(tree, id)
    const from = findParent(tree, id)
    if (!dragged || !from) return
    let parent: TreeNode | null
    let index: number
    if (d.pos === 'inside') { parent = r.node; index = r.node.children.length }
    else { parent = r.parent; index = (parent?.children.findIndex((c) => c.id === r.node.id) ?? 0) + (d.pos === 'after' ? 1 : 0) }
    if (!parent) return
    if (!canContain(parent, dragged.type)) { void moveComponent(id, parent.id, index) ; return }
    if (parent.id === from.id && from.children.findIndex((c) => c.id === id) < index) index -= 1
    void moveComponent(id, parent.id, index)
  }

  return (
    <aside className="tree" aria-label="Components">
      <header className="panel-head">
        <h2>Components</h2>
        <div className="head-actions">
          <button className="icon-btn" title="Move up" disabled={!sel || selIndex <= 0} onClick={() => sel && selParent && void moveComponent(sel.id, selParent.id, selIndex - 1)}><Icon name="up" size={14} /></button>
          <button className="icon-btn" title="Move down" disabled={!sel || !selParent || selIndex < 0 || selIndex >= selParent.children.length - 1} onClick={() => sel && selParent && void moveComponent(sel.id, selParent.id, selIndex + 1)}><Icon name="down" size={14} /></button>
          <AddMenu />
        </div>
      </header>
      <div className="tree-list" role="tree" tabIndex={0} onKeyDown={onKey} aria-label="Rocket components">
        {rows.map((r) => {
          const n = r.node
          const isSel = selSet.has(n.id)
          const hasKids = n.children.length > 0
          return (
            <div
              key={n.id}
              role="treeitem"
              aria-selected={isSel}
              aria-expanded={hasKids ? !collapsed.has(n.id) : undefined}
              className={'trow' + (isSel ? ' sel' : '') + (isSel && n.id !== selectedId ? ' multi' : '') + (drop?.id === n.id ? ' drop-' + drop.pos : '')}
              style={{ paddingLeft: 8 + r.depth * 14 }}
              draggable={n.id !== tree.id}
              onDragStart={(e) => { dragId.current = n.id; e.dataTransfer.effectAllowed = 'move' }}
              onDragOver={(e) => onDragOver(e, r)}
              onDragLeave={() => setDrop((d) => (d?.id === n.id ? null : d))}
              onDragEnd={() => { dragId.current = null; setDrop(null) }}
              onDrop={(e) => { e.preventDefault(); onDrop(r) }}
              onContextMenu={(e) => showContextMenu(e, partMenu(n.id))}
              data-tip-title={PART_INFO[n.type]?.title}
              data-tip={PART_INFO[n.type]?.text}
              onClick={(e) => {
                if (e.shiftKey && anchor.current) {
                  const a = rows.findIndex((x) => x.node.id === anchor.current), b = rows.findIndex((x) => x.node.id === n.id)
                  if (a >= 0 && b >= 0) { selectMany(rows.slice(Math.min(a, b), Math.max(a, b) + 1).map((x) => x.node.id).filter((id) => id !== tree.id), n.id); return }
                }
                if (e.ctrlKey || e.metaKey) { select(n.id, 'toggle'); anchor.current = n.id; return }
                anchor.current = n.id
                select(n.id)
              }}
              onDoubleClick={() => n.id !== tree.id && setRenaming(n.id)}
            >
              <button className={'twisty' + (hasKids ? '' : ' none')} tabIndex={-1} aria-label={collapsed.has(n.id) ? 'Expand' : 'Collapse'} onClick={(e) => { e.stopPropagation(); toggle(n.id) }}>
                <Icon name={collapsed.has(n.id) ? 'chevR' : 'chevD'} size={11} />
              </button>
              <span className={'ticon t-' + n.type}><Icon name={n.type === 'Rocket' ? 'Rocket' : n.type} size={15} /></span>
              {renaming === n.id ? (
                <input className="rename" autoFocus defaultValue={n.name} onClick={(e) => e.stopPropagation()}
                  onFocus={(e) => e.currentTarget.select()}
                  onBlur={(e) => { const v = e.currentTarget.value.trim(); setRenaming(null); if (v && v !== n.name) void renameComponent(n.id, v) }}
                  onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setRenaming(null) } }} />
              ) : (
                <span className="tname">{n.name}</span>
              )}
              {n.type !== 'Rocket' && n.type !== 'AxialStage' && n.length > 0 ? <span className="tdim tnum">{formatQty(units, 'length', n.length, { dec: units === 'metric' ? 0 : 2 })}</span> : null}
            </div>
          )
        })}
      </div>
      <PartsPalette />
    </aside>
  )
}
