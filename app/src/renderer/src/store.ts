import { create } from 'zustand'
import type {
  CatalogType, EngineStatus, ExampleFile, FlightConfig, RecentFile, RocketState, SimBrief, SimResults, TreeNode
} from '@shared/types'
import type { UnitSystem } from '@/lib/units'
import { findNode, findParent, flatten } from '@/lib/scene'
import { resolveTarget } from '@/lib/compat'
import { errCode, errMsg, rpc } from '@/lib/engine'

export type Tab = 'design' | 'motors' | 'simulate' | 'parts'
export type ThemePref = 'system' | 'light' | 'dark'

export interface Toast { id: number; kind: 'info' | 'error' | 'success'; text: string }
export interface DocInfo { docId: string; name: string; path: string | null; dirty: boolean; loadWarnings: string[] }

type Undo =
  | { kind: 'props'; id: string; before: Record<string, unknown>; after: Record<string, unknown>; t: number; label: string }
  | { kind: 'add'; id: string; parentId: string; index: number; snapshot: TreeNode; label: string }
  | { kind: 'remove'; snapshot: TreeNode; parentId: string; index: number; motors: SavedMotor[]; label: string }
  | { kind: 'move'; id: string; fromParent: string; fromIndex: number; toParent: string; toIndex: number; label: string }
  | { kind: 'motor'; mountId: string; configId: string; before: SavedMotor | null; after: SavedMotor | null; label: string }
  | { kind: 'group'; items: Undo[]; label: string }
  | { kind: 'custom'; label: string; undo: () => Promise<void>; redo: () => Promise<void> }
  | { kind: 'config'; configId: string; name: string | null; motors: SavedMotor[]; sims: string[]; label: string }

export interface SavedMotor { mountId: string; configId: string; digest: string; delay: number }

export interface PinnedRun {
  id: string
  label: string
  summary: SimResults['summary']
  time: number[]
  data: Record<string, number[]>
}

interface State {
  engine: EngineStatus | null
  doc: DocInfo | null
  rocket: RocketState | null
  catalog: CatalogType[]
  configs: FlightConfig[]
  sims: SimBrief[]
  selectedId: string | null
  selectedIds: string[]
  clipboard: TreeNode[]
  tab: Tab
  units: UnitSystem
  theme: ThemePref
  toasts: Toast[]
  fieldErrors: Record<string, string>
  undoStack: Undo[]
  redoStack: Undo[]
  fitNonce: number
  recent: RecentFile[]
  examples: ExampleFile[]
  results: Record<string, SimResults>
  running: Record<string, boolean>
  selectedSimId: string | null
  fixedSeed: Record<string, boolean>
  pinned: PinnedRun[]
  opening: string | null
  renameRequest: number
  dragMotors: boolean
}

const load = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d } catch { return d } }

export const useStore = create<State>(() => ({
  engine: null,
  doc: null,
  rocket: null,
  catalog: [],
  configs: [],
  sims: [],
  selectedId: null,
  selectedIds: [],
  clipboard: [],
  tab: 'design',
  units: load<UnitSystem>('units', 'metric'),
  theme: load<ThemePref>('theme', 'system'),
  toasts: [],
  fieldErrors: {},
  undoStack: [],
  redoStack: [],
  fitNonce: 0,
  recent: [],
  examples: [],
  results: {},
  running: {},
  selectedSimId: null,
  fixedSeed: load<Record<string, boolean>>('fixedSeed', {}),
  pinned: [],
  opening: null,
  renameRequest: 0,
  dragMotors: load<boolean>('dragMotors', false)
}))

const set = useStore.setState
const get = useStore.getState

// ------------------------------------------------------------------ toasts
let toastId = 1
export function toast(text: string, kind: Toast['kind'] = 'info', ms = 4200): void {
  const id = toastId++
  set((s) => ({ toasts: [...s.toasts, { id, kind, text }] }))
  setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), kind === 'error' ? ms + 2500 : ms)
}
export function dismissToast(id: number): void { set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })) }

// ------------------------------------------------------------------ settings
export function setUnits(u: UnitSystem): void { localStorage.setItem('units', JSON.stringify(u)); set({ units: u }) }
export function setTheme(t: ThemePref): void { localStorage.setItem('theme', JSON.stringify(t)); set({ theme: t }); window.oprocket.setTheme(t) }
export function cycleTheme(): void {
  const order: ThemePref[] = ['system', 'light', 'dark']
  setTheme(order[(order.indexOf(get().theme) + 1) % 3])
}
export function setDragMotors(v: boolean): void { localStorage.setItem('dragMotors', JSON.stringify(v)); set({ dragMotors: v }) }
export function setTab(tab: Tab): void { set({ tab }) }
const one = (id: string | null): { selectedId: string | null; selectedIds: string[] } => ({ selectedId: id, selectedIds: id ? [id] : [] })
/** Select a component. `toggle` (Ctrl-click) flips it in the selection, `add` (Shift-click) adds it; the last one touched is the primary (shown in the inspector). */
export function select(id: string | null, mode: 'replace' | 'toggle' | 'add' = 'replace'): void {
  set((s) => {
    if (!id) return one(null)
    if (mode === 'replace') return one(id)
    const has = s.selectedIds.includes(id)
    if (mode === 'toggle' && has) {
      const ids = s.selectedIds.filter((x) => x !== id)
      return { selectedIds: ids, selectedId: ids[ids.length - 1] ?? null }
    }
    return has ? { selectedId: id } : { selectedIds: [...s.selectedIds, id], selectedId: id }
  })
}
export function selectMany(ids: string[], primary?: string): void { set({ selectedIds: ids, selectedId: primary ?? ids[ids.length - 1] ?? null }) }
export function selectAll(): void {
  const t = get().rocket?.tree
  if (!t) return
  const ids = flatten(t).filter((n) => n.id !== t.id).map((n) => n.id)
  set({ selectedIds: ids, selectedId: ids[0] ?? t.id })
}
export function requestFit(): void { set((s) => ({ fitNonce: s.fitNonce + 1 })) }
export function requestRename(): void { set((s) => ({ renameRequest: s.renameRequest + 1 })) }

// ------------------------------------------------------------------ doc plumbing
function markDirty(): void { set((s) => (s.doc && !s.doc.dirty ? { doc: { ...s.doc, dirty: true } } : s)) }

export function applyRocket(r: { docId: string; tree: TreeNode; summary: RocketState['summary'] }): void {
  set((s) => {
    const sel = s.selectedId && findNode(r.tree, s.selectedId) ? s.selectedId : r.tree.id
    let ids = s.selectedIds.filter((i) => findNode(r.tree, i))
    if (!ids.includes(sel)) ids = [...ids, sel]
    return { rocket: { docId: r.docId, tree: r.tree, summary: r.summary }, selectedId: sel, selectedIds: ids, doc: s.doc ? { ...s.doc, name: r.tree.name || s.doc.name } : s.doc }
  })
}

const docId = (): string => {
  const d = get().doc
  if (!d) throw new Error('No document open')
  return d.docId
}

export async function refreshAll(): Promise<void> {
  const id = docId()
  const [r, c, sl] = await Promise.all([
    rpc('rocket.get', { docId: id }),
    rpc('config.list', { docId: id }),
    rpc('sim.list', { docId: id })
  ])
  applyRocket(r)
  set({ configs: c.configs, sims: sl.simulations })
}
export async function refreshRocket(): Promise<void> { applyRocket(await rpc('rocket.get', { docId: docId() })) }
export async function refreshConfigs(): Promise<void> { set({ configs: (await rpc('config.list', { docId: docId() })).configs }) }
export async function refreshSims(): Promise<void> {
  const sl = await rpc('sim.list', { docId: docId() })
  set({ sims: sl.simulations })
}

export async function loadCatalog(): Promise<void> {
  if (get().catalog.length) return
  try { set({ catalog: (await rpc('component.catalog')).types }) } catch { /* retried on demand */ }
}

export async function initApp(): Promise<void> {
  const api = window.oprocket
  api.setTheme(get().theme)
  set({ engine: await api.engine.status() })
  api.engine.onStatus(async (s) => {
    const prev = get().engine
    set({ engine: s })
    if (s.state === 'ready') {
      void loadCatalog()
      if (get().doc && prev && prev.state !== 'ready') {
        // engine process was restarted behind our back: documents are gone, reload from disk
        const d = get().doc!
        if (d.path) {
          toast('The engine restarted – reloaded the design from disk; unsaved changes were lost.', 'error')
          await openPath(d.path, true)
        } else {
          toast('The engine restarted and this unsaved design was lost.', 'error')
          set({ doc: null, rocket: null })
        }
      }
    }
  })
  set({ recent: await api.files.recent(), examples: await api.files.examples() })
  if (get().engine?.state === 'ready') void loadCatalog()
  api.engine.onStatus((s) => { if (s.state === 'ready') void loadCatalog() })
}

// ------------------------------------------------------------------ open / new / save / close
export async function guardDirty(): Promise<boolean> {
  const d = get().doc
  if (!d || !d.dirty) return true
  const c = await window.oprocket.doc.confirmDiscard(d.name)
  if (c === 'cancel') return false
  if (c === 'save') return await saveDoc()
  return true
}

async function closeEngineDoc(): Promise<void> {
  const d = get().doc
  if (d) { try { await rpc('doc.close', { docId: d.docId }) } catch { /* ignore */ } }
}

function resetDocState(): void {
  set({ ...one(null), undoStack: [], redoStack: [], results: {}, running: {}, selectedSimId: null, pinned: [], fieldErrors: {}, tab: 'design' })
}

export async function openPath(path: string, skipGuard = false): Promise<boolean> {
  if (!skipGuard && !(await guardDirty())) return false
  set({ opening: path })
  try {
    const summary = await rpc('doc.open', { path })
    if (!skipGuard) await closeEngineDoc()
    resetDocState()
    set({ doc: { docId: summary.docId, name: summary.name, path: summary.path ?? path, dirty: false, loadWarnings: summary.loadWarnings ?? [] } })
    await refreshAll()
    const sims = get().sims
    set({ selectedSimId: sims[0]?.id ?? null, ...one(get().rocket?.tree.id ?? null) })
    set({ recent: await window.oprocket.files.addRecent(summary.path ?? path) })
    requestFit()
    return true
  } catch (e) {
    toast(`Could not open “${path.split(/[\\/]/).pop()}”: ${errMsg(e)}`, 'error')
    set({ recent: await window.oprocket.files.removeRecent(path).catch(() => get().recent) })
    return false
  } finally {
    set({ opening: null })
  }
}

export async function openDialog(): Promise<void> {
  const p = await window.oprocket.files.pickOpen()
  if (p) await openPath(p)
}

export async function newDoc(): Promise<void> {
  if (!(await guardDirty())) return
  try {
    const summary = await rpc('doc.new')
    await closeEngineDoc()
    resetDocState()
    set({ doc: { docId: summary.docId, name: summary.name || 'Untitled rocket', path: null, dirty: false, loadWarnings: [] } })
    await refreshAll()
    set({ ...one(get().rocket?.tree.id ?? null), selectedSimId: get().sims[0]?.id ?? null })
    requestFit()
  } catch (e) { toast(`Could not create a new rocket: ${errMsg(e)}`, 'error') }
}

/** Make a design that already exists in the engine (e.g. one just built from a CAD file) the open one, and close the previous one. It counts as unsaved. */
export async function adoptDoc(docId: string, name: string, loadWarnings: string[] = []): Promise<void> {
  const prev = get().doc
  if (prev && prev.docId !== docId) { try { await rpc('doc.close', { docId: prev.docId }) } catch { /* already gone */ } }
  resetDocState()
  set({ doc: { docId, name, path: null, dirty: true, loadWarnings } })
  await refreshAll()
  set({ ...one(get().rocket?.tree.id ?? null), selectedSimId: get().sims[0]?.id ?? null })
  requestFit()
}

export async function closeDoc(): Promise<void> {
  if (!(await guardDirty())) return
  await closeEngineDoc()
  resetDocState()
  set({ doc: null, rocket: null, configs: [], sims: [], recent: await window.oprocket.files.recent() })
  window.oprocket.doc.report({ docId: null, name: 'OPRocket', path: null, dirty: false })
}

export async function saveDoc(): Promise<boolean> {
  const d = get().doc
  if (!d) return false
  await flushEdits()
  if (!d.path) return saveDocAs()
  try {
    await rpc('doc.save', { docId: d.docId, path: d.path })
    set((s) => ({ doc: s.doc ? { ...s.doc, dirty: false } : s.doc }))
    toast('Saved', 'success', 1800)
    return true
  } catch (e) { toast(`Save failed: ${errMsg(e)}`, 'error'); return false }
}

export async function saveDocAs(): Promise<boolean> {
  const d = get().doc
  if (!d) return false
  await flushEdits()
  const p = await window.oprocket.files.pickSaveAs(d.name)
  if (!p) return false
  try {
    const r = await rpc('doc.save', { docId: d.docId, path: p })
    set((s) => ({ doc: s.doc ? { ...s.doc, path: r.path ?? p, dirty: false } : s.doc }))
    set({ recent: await window.oprocket.files.addRecent(r.path ?? p) })
    toast('Saved', 'success', 1800)
    return true
  } catch (e) { toast(`Save failed: ${errMsg(e)}`, 'error'); return false }
}

// ------------------------------------------------------------------ property edits (queued, coalesced)
const pending = new Map<string, Record<string, unknown>>()
let flushing: Promise<void> | null = null
let timer: ReturnType<typeof setTimeout> | null = null

export function editProp(id: string, name: string, value: unknown, debounceMs = 0): void {
  const cur = pending.get(id) ?? {}
  cur[name] = value
  pending.set(id, cur)
  const fe = get().fieldErrors
  if (fe[`${id}:${name}`]) { const n = { ...fe }; delete n[`${id}:${name}`]; set({ fieldErrors: n }) }
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => { timer = null; void flush() }, debounceMs)
}

export function editProps(id: string, props: Record<string, unknown>): void {
  for (const [k, v] of Object.entries(props)) editProp(id, k, v, 0)
}

export async function flushEdits(): Promise<void> {
  if (timer) { clearTimeout(timer); timer = null }
  await flush()
}

async function flush(): Promise<void> {
  if (flushing) { await flushing; if (pending.size) return flush(); return }
  if (!pending.size) return
  flushing = (async () => {
    while (pending.size) {
      const batch = [...pending.entries()]
      pending.clear()
      for (const [id, props] of batch) await applyEdit(id, props)
    }
  })().finally(() => { flushing = null })
  await flushing
}

async function applyEdit(id: string, props: Record<string, unknown>): Promise<void> {
  const st = get()
  if (!st.doc || !st.rocket) return
  const node = findNode(st.rocket.tree, id)
  if (!node) return
  const before: Record<string, unknown> = {}
  for (const k of Object.keys(props)) {
    const p = node.properties.find((q) => q.name === k)
    if (p) before[k] = p.value
  }
  try {
    const r = await rpc('component.setProperties', { docId: st.doc.docId, id, properties: props })
    applyRocket(r)
    markDirty()
    // record the actual outcome (the engine may clamp) so undo is exact
    const after = findNode(r.tree, id)
    const afterVals: Record<string, unknown> = {}
    for (const k of Object.keys(props)) afterVals[k] = after?.properties.find((q) => q.name === k)?.value ?? props[k]
    // properties derived by the engine (e.g. automatic flags flipping) also get restored by their own before/after
    if (after && node) {
      for (const p of node.properties) {
        const a = after.properties.find((q) => q.name === p.name)
        if (a && !p.readOnly && !(p.name in before) && a.value !== p.value && typeof p.value !== 'object' && p.name.endsWith('Automatic')) {
          before[p.name] = p.value; afterVals[p.name] = a.value
        }
      }
    }
    pushUndo({ kind: 'props', id, before, after: afterVals, t: Date.now(), label: `Edit ${node.name}` })
    // properties that might change flight configs/sims results (status) – cheap refresh of sim list
    void refreshSims().catch(() => undefined)
  } catch (e) {
    const key = `${id}:${Object.keys(props)[0]}`
    set((s) => ({ fieldErrors: { ...s.fieldErrors, [key]: errMsg(e) } }))
    try { await refreshRocket() } catch { /* ignore */ }
  }
}

function pushUndo(u: Undo): void {
  set((s) => {
    const top = s.undoStack[s.undoStack.length - 1]
    if (top && top.kind === 'props' && u.kind === 'props' && top.id === u.id && u.t - top.t < 900 &&
      Object.keys(u.before).every((k) => k in top.before)) {
      const merged = { ...top, after: { ...top.after, ...u.after }, t: u.t }
      return { undoStack: [...s.undoStack.slice(0, -1), merged], redoStack: [] }
    }
    return { undoStack: [...s.undoStack, u].slice(-200), redoStack: [] }
  })
}

// ------------------------------------------------------------------ structure edits
const alias = new Map<string, string>()
const rid = (id: string): string => { let x = id; for (let i = 0; i < 20 && alias.has(x); i++) x = alias.get(x)!; return x }

const EMPTY_ASSEMBLY_DEFAULTS: Record<string, string[]> = { AxialStage: ['BodyTube'], ParallelStage: ['NoseCone', 'BodyTube'], PodSet: ['BodyTube'] }

export async function addComponent(type: string, parentId: string, index?: number): Promise<string | null> {
  const st = get()
  if (!st.doc) return null
  try {
    let r = await rpc('component.add', { docId: st.doc.docId, type, parentId, ...(index !== undefined ? { index } : {}) })
    // an empty stage / booster / pod set has no shape and would look like nothing happened: start it with sensible parts
    const defaults = EMPTY_ASSEMBLY_DEFAULTS[type]
    const newId = r.id as string
    if (defaults) {
      for (const child of defaults) {
        try { r = { ...(await rpc('component.add', { docId: st.doc.docId, type: child, parentId: newId })), id: newId } } catch { /* keep going with what we have */ }
      }
    }
    applyRocket(r)
    markDirty()
    const node = findNode(r.tree, r.id)!
    const parent = findParent(r.tree, r.id)!
    const idx = parent.children.findIndex((c) => c.id === r.id)
    pushUndo({ kind: 'add', id: r.id, parentId: parent.id, index: idx, snapshot: node, label: `Add ${node.typeLabel}` })
    set(one(r.id))
    void refreshConfigs(); void refreshSims()
    return r.id as string
  } catch (e) {
    toast(errCode(e) === -32004 ? `That component can’t go there. ${errMsg(e)}` : errMsg(e), 'error')
    return null
  }
}

const removing = new Set<string>()
export async function removeComponent(id: string, record = true): Promise<void> {
  if (removing.has(id)) return
  removing.add(id)
  try { await removeComponentNow(id, record) } finally { removing.delete(id) }
}
async function removeComponentNow(id: string, record: boolean): Promise<void> {
  const st = get()
  if (!st.doc || !st.rocket) return
  const node = findNode(st.rocket.tree, id)
  const parent = findParent(st.rocket.tree, id)
  if (!node || !parent) { toast('The rocket itself can’t be deleted.', 'error'); return }
  const index = parent.children.findIndex((c) => c.id === id)
  const motors = savedMotorsUnder(node)
  try {
    const r = await rpc('component.remove', { docId: st.doc.docId, id })
    applyRocket(r)
    set(one(parent.id))
    markDirty()
    if (record) pushUndo({ kind: 'remove', snapshot: node, parentId: parent.id, index, motors, label: `Delete ${node.name}` })
    void refreshConfigs(); void refreshSims()
  } catch (e) { toast(errMsg(e), 'error') }
}

export async function moveComponent(id: string, newParentId: string, index: number, record = true): Promise<void> {
  const st = get()
  if (!st.doc || !st.rocket) return
  const parent = findParent(st.rocket.tree, id)
  if (!parent) return
  const fromIndex = parent.children.findIndex((c) => c.id === id)
  try {
    const r = await rpc('component.move', { docId: st.doc.docId, id, newParentId, index })
    applyRocket(r)
    markDirty()
    const np = findParent(r.tree, id)!
    if (record) pushUndo({ kind: 'move', id, fromParent: parent.id, fromIndex, toParent: np.id, toIndex: np.children.findIndex((c) => c.id === id), label: 'Move component' })
    void refreshConfigs()
  } catch (e) { toast(errCode(e) === -32004 ? 'That part can’t be moved there.' : errMsg(e), 'error') }
}

export async function duplicateComponent(id: string, select_ = true): Promise<string | null> {
  const st = get()
  if (!st.doc || !st.rocket) return null
  const node = findNode(st.rocket.tree, id)
  const parent = findParent(st.rocket.tree, id)
  if (!node || !parent) return null
  try {
    const idx = parent.children.findIndex((c) => c.id === id) + 1
    const newId = await recreate({ ...node, name: node.name + ' copy' }, parent.id, idx, false)
    await refreshRocket()
    markDirty()
    const fresh = findNode(get().rocket!.tree, newId)!
    pushUndo({ kind: 'add', id: newId, parentId: parent.id, index: idx, snapshot: fresh, label: `Duplicate ${node.name}` })
    if (select_) set(one(newId))
    return newId
  } catch (e) { toast(errMsg(e), 'error'); return null }
}

// ------------------------------------------------------------------ multi-selection actions, clipboard
/** The selected components, without those whose ancestor is also selected, in document order. */
function topLevelSelected(): TreeNode[] {
  const st = get()
  const tree = st.rocket?.tree
  if (!tree) return []
  const ids = new Set(st.selectedIds.filter((i) => i !== tree.id))
  const out: TreeNode[] = []
  const walk = (n: TreeNode, under: boolean): void => {
    const isSel = ids.has(n.id)
    if (isSel && !under) out.push(n)
    n.children.forEach((c) => walk(c, under || isSel))
  }
  walk(tree, false)
  return out
}

/** Fold the last `k` undo entries into one step so a multi-part action undoes in one go. */
function groupSince(before: number, label: string): void {
  set((s) => {
    const k = s.undoStack.length - before
    if (k < 2) return s
    return { undoStack: [...s.undoStack.slice(0, -k), { kind: 'group', items: s.undoStack.slice(-k), label }] }
  })
}

export async function removeSelected(): Promise<void> {
  const nodes = topLevelSelected()
  if (!nodes.length) return
  if (nodes.length === 1) { await removeComponent(nodes[0].id); return }
  const before = get().undoStack.length
  for (const n of [...nodes].reverse()) await removeComponent(n.id)
  groupSince(before, `Delete ${nodes.length} components`)
}

export async function duplicateSelected(): Promise<void> {
  const nodes = topLevelSelected()
  if (!nodes.length) return
  if (nodes.length === 1) { await duplicateComponent(nodes[0].id); return }
  const before = get().undoStack.length
  const ids: string[] = []
  for (const n of nodes) { const id = await duplicateComponent(n.id, false); if (id) ids.push(id) }
  if (ids.length) selectMany(ids)
  groupSince(before, `Duplicate ${nodes.length} components`)
}

export function copySelection(): boolean {
  const nodes = topLevelSelected()
  if (!nodes.length) { toast('Select something to copy first.', 'info', 2200); return false }
  set({ clipboard: nodes })
  toast(`Copied ${nodes.length > 1 ? `${nodes.length} components` : nodes[0].name}`, 'success', 1400)
  return true
}

export async function cutSelection(): Promise<void> { if (copySelection()) await removeSelected() }

export async function pasteClipboard(): Promise<void> {
  const st = get()
  if (!st.doc || !st.rocket) return
  if (!st.clipboard.length) { toast('Nothing to paste yet – copy something first (Ctrl+C).', 'info', 2600); return }
  const primaryId = st.selectedId
  const before = st.undoStack.length
  const created: string[] = []
  try {
    for (const n of st.clipboard) {
      const cur = get().rocket!.tree
      const target = resolveTarget(cur, primaryId ? findNode(cur, primaryId) : null, n.type)
      if (!target) { toast(`${n.name} can’t be pasted here.`, 'error'); continue }
      const newId = await recreate(n, target.parentId, target.index, false)
      await refreshRocket()
      const tree = get().rocket!.tree
      const parent = findParent(tree, newId)!
      pushUndo({ kind: 'add', id: newId, parentId: parent.id, index: parent.children.findIndex((c) => c.id === newId), snapshot: findNode(tree, newId)!, label: `Paste ${n.name}` })
      created.push(newId)
    }
    if (created.length) { markDirty(); selectMany(created); void refreshConfigs(); void refreshSims() }
    groupSince(before, `Paste ${created.length} components`)
  } catch (e) { toast(errMsg(e), 'error') }
}

const SKIP_PROPS = new Set(['motorMount_'])
async function recreate(n: TreeNode, parentId: string, index: number | undefined, useOldId = true): Promise<string> {
  const d = docId()
  const writable = n.properties.filter((p) => !p.readOnly && !SKIP_PROPS.has(p.name) && p.value !== null)
  const autoTrue = new Set(writable.filter((p) => p.name.endsWith('Automatic') && p.value === true).map((p) => p.name.slice(0, -9)))
  const props: Record<string, unknown> = {}
  const order = ['axialMethod', 'axialOffset']
  for (const k of order) { const p = writable.find((q) => q.name === k); if (p) props[k] = p.value }
  for (const p of writable) {
    if (p.name.endsWith('Automatic') || autoTrue.has(p.name) || order.includes(p.name)) continue
    props[p.name] = p.value
  }
  const place = { docId: d, type: n.type, parentId, ...(index !== undefined ? { index } : {}) }
  let r
  try { r = await rpc('component.add', { ...place, properties: props }) } catch (e) {
    // designs loaded from files can use a material that is not in the database; keep everything else and fall back to the default material
    if (!('material' in props) || !/material/i.test(errMsg(e))) throw e
    const { material: _drop, ...rest } = props
    r = await rpc('component.add', { ...place, properties: rest })
    toast(`“${n.name}” kept everything except its material (“${String(props.material)}” is not in the database).`, 'info', 5000)
  }
  const autos: Record<string, unknown> = {}
  for (const p of writable) if (p.name.endsWith('Automatic')) autos[p.name] = p.value
  if (Object.keys(autos).length) { try { await rpc('component.setProperties', { docId: d, id: r.id, properties: autos }) } catch { /* ignore */ } }
  if (useOldId) alias.set(n.id, r.id)
  for (let i = 0; i < n.children.length; i++) await recreate(n.children[i], r.id, i, useOldId)
  return r.id as string
}

function savedMotorsUnder(node: TreeNode): SavedMotor[] {
  const out: SavedMotor[] = []
  const walk = (n: TreeNode): void => {
    for (const [k, v] of assigned) if (v.mountId === n.id) out.push({ ...v, mountId: n.id, configId: k.split('|')[1] })
    n.children.forEach(walk)
  }
  walk(node)
  return out
}

export async function renameComponent(id: string, name: string): Promise<void> {
  editProp(id, 'name', name, 0)
}

// ------------------------------------------------------------------ undo / redo
async function applyUndo(u: Undo, dir: 'undo' | 'redo'): Promise<void> {
  const d = docId()
  switch (u.kind) {
    case 'props': {
      const r = await rpc('component.setProperties', { docId: d, id: rid(u.id), properties: dir === 'undo' ? u.before : u.after })
      applyRocket(r)
      break
    }
    case 'add': {
      if (dir === 'undo') { await removeComponent(rid(u.id), false) }
      else { const id = await recreate(u.snapshot, rid(u.parentId), u.index); alias.set(u.id, id); await refreshRocket(); set(one(id)) }
      break
    }
    case 'remove': {
      if (dir === 'undo') {
        const id = await recreate(u.snapshot, rid(u.parentId), u.index)
        await refreshRocket()
        for (const m of u.motors) {
          try { applyRocket(await rpc('motors.assign', { docId: d, mountId: rid(m.mountId), digest: m.digest, configId: m.configId, delay: m.delay })) } catch { /* motor db changed */ }
        }
        set(one(id))
      } else await removeComponent(rid(u.snapshot.id), false)
      break
    }
    case 'move': {
      if (dir === 'undo') await moveComponent(rid(u.id), rid(u.fromParent), u.fromIndex, false)
      else await moveComponent(rid(u.id), rid(u.toParent), u.toIndex, false)
      break
    }
    case 'group': {
      if (dir === 'undo') for (const it of [...u.items].reverse()) await applyUndo(it, 'undo')
      else for (const it of u.items) await applyUndo(it, 'redo')
      // leave the affected parts selected, like before the action
      const tree = get().rocket?.tree
      const ids = u.items.flatMap((it) => (it.kind === 'add' && dir === 'redo' ? [rid(it.id)] : it.kind === 'remove' && dir === 'undo' ? [rid(it.snapshot.id)] : []))
        .filter((i) => tree && findNode(tree, i))
      if (ids.length > 1) selectMany(ids)
      break
    }
    case 'config': {
      if (dir === 'undo') {
        const r = await rpc('config.create', { docId: d })
        const nid = r.id as string
        alias.set(u.configId, nid)
        if (u.name) await rpc('config.rename', { docId: d, configId: nid, name: u.name })
        for (const m of u.motors) {
          try { applyRocket(await rpc('motors.assign', { docId: d, mountId: rid(m.mountId), digest: m.digest, configId: nid, delay: m.delay })) } catch { /* motor db changed */ }
        }
        for (const sid of u.sims) { try { await rpc('sim.setOptions', { docId: d, simId: sid, configId: nid }) } catch { /* sim gone */ } }
        applyRocket(await rpc('config.select', { docId: d, configId: nid }))
      } else await deleteConfig(rid(u.configId), false)
      break
    }
    case 'custom': { if (dir === 'undo') await u.undo(); else await u.redo(); break }
    case 'motor': {
      const m = dir === 'undo' ? u.before : u.after
      if (m) await rawAssign(rid(u.mountId), m.digest, m.delay, u.configId, true)
      else { await rpc('motors.clear', { docId: d, mountId: rid(u.mountId), configId: u.configId }); await bounceConfig(u.configId) }
      break
    }
  }
  markDirty()
  await refreshConfigs()
  void refreshSims()
}

let undoBusy = false
export async function undo(): Promise<void> {
  if (undoBusy) return
  await flushEdits()
  const st = get()
  const u = st.undoStack[st.undoStack.length - 1]
  if (!u) return
  undoBusy = true
  try {
    set({ undoStack: st.undoStack.slice(0, -1) })
    await applyUndo(u, 'undo')
    set((s) => ({ redoStack: [...s.redoStack, u] }))
    toast(`Undid: ${u.label}`, 'info', 1500)
  } catch (e) { toast(`Undo failed: ${errMsg(e)}`, 'error'); await refreshAll().catch(() => undefined) } finally { undoBusy = false }
}
export async function redo(): Promise<void> {
  if (undoBusy) return
  await flushEdits()
  const st = get()
  const u = st.redoStack[st.redoStack.length - 1]
  if (!u) return
  undoBusy = true
  try {
    set({ redoStack: st.redoStack.slice(0, -1) })
    await applyUndo(u, 'redo')
    set((s) => ({ undoStack: [...s.undoStack, u] }))
    toast(`Redid: ${u.label}`, 'info', 1500)
  } catch (e) { toast(`Redo failed: ${errMsg(e)}`, 'error'); await refreshAll().catch(() => undefined) } finally { undoBusy = false }
}

// ------------------------------------------------------------------ motors & configs
const assigned = new Map<string, SavedMotor>() // `${mountId}|${configId}` -> motor we assigned this session

/** The engine keeps a stale snapshot of the *selected* flight configuration after motor edits; selecting another one and back refreshes it. */
async function bounceConfig(configId: string): Promise<void> {
  const d = docId()
  let others = get().configs.filter((c) => c.id !== configId)
  if (!others.length) { const r = await rpc('config.create', { docId: d }); others = [{ id: r.id } as never] }
  await rpc('config.select', { docId: d, configId: others[0].id })
  applyRocket(await rpc('config.select', { docId: d, configId }))
}

async function rawAssign(mountId: string, digest: string, delay: number | undefined, configId: string, replace: boolean): Promise<void> {
  const d = docId()
  applyRocket(await rpc('motors.assign', { docId: d, mountId, digest, configId, ...(delay !== undefined ? { delay } : {}) }))
  // assigning over an occupied slot leaves the engine's selected-config snapshot stale
  if (replace) await bounceConfig(configId)
}

export async function assignMotor(mountId: string, digest: string, delay: number | undefined, configIdIn: string | null): Promise<boolean> {
  const st = get()
  if (!st.doc) return false
  try {
    // a brand-new rocket has no flight configuration yet: motors need one
    let configId = configIdIn
    if (!configId || !st.configs.some((c) => c.id === configId)) configId = await createConfig()
    if (!configId) return false
    const before = assigned.get(`${mountId}|${configId}`) ?? null
    const hadMotor = !!get().configs.find((c) => c.id === configId)?.motors.some((m) => m.mountComponentId === mountId)
    await rawAssign(mountId, digest, delay !== undefined && !isFinite(delay) ? 999 : delay, configId, hadMotor)
    markDirty()
    const after: SavedMotor = { mountId, configId, digest, delay: delay ?? 0 }
    assigned.set(`${mountId}|${configId}`, after)
    if (!hadMotor || before) pushUndo({ kind: 'motor', mountId, configId, before: hadMotor ? before : null, after, label: 'Assign motor' })
    await refreshConfigs(); void refreshSims()
    return true
  } catch (e) { toast(errMsg(e), 'error'); return false }
}

export async function clearMotor(mountId: string, configId: string): Promise<void> {
  const st = get()
  if (!st.doc) return
  const before = assigned.get(`${mountId}|${configId}`) ?? null
  try {
    await rpc('motors.clear', { docId: st.doc.docId, mountId, configId })
    await bounceConfig(configId)
    markDirty()
    assigned.delete(`${mountId}|${configId}`)
    if (before) pushUndo({ kind: 'motor', mountId, configId, before, after: null, label: 'Remove motor' })
    await refreshConfigs(); void refreshSims()
  } catch (e) { toast(errMsg(e), 'error') }
}

export async function selectConfig(configId: string): Promise<void> {
  try { applyRocket(await rpc('config.select', { docId: docId(), configId })); await refreshConfigs() } catch (e) { toast(errMsg(e), 'error') }
}

export async function createConfig(): Promise<string | null> {
  try {
    const r = await rpc('config.create', { docId: docId() })
    markDirty()
    await selectConfig(r.id)
    return r.id as string
  } catch (e) { toast(errMsg(e), 'error'); return null }
}

export async function renameConfig(configId: string, name: string): Promise<void> {
  try {
    await rpc('config.rename', { docId: docId(), configId, name: name.trim() })
    markDirty()
    await refreshConfigs(); void refreshSims()
  } catch (e) { toast(errMsg(e), 'error') }
}

/** Delete a flight configuration (and the motors in it). Simulations that used it move to another one. Undoable. */
export async function deleteConfig(configId: string, record = true): Promise<void> {
  const st = get()
  if (!st.doc) return
  const cfg = st.configs.find((c) => c.id === configId)
  if (!cfg) return
  if (st.configs.length <= 1) { toast('This is the only configuration. Remove its motors instead, or add another configuration first.', 'info', 5000); return }
  try {
    await flushEdits()
    const r = await rpc('config.delete', { docId: st.doc.docId, configId })
    applyRocket(r)
    markDirty()
    for (const k of [...assigned.keys()]) if (k.endsWith('|' + configId)) assigned.delete(k)
    await refreshConfigs(); await refreshSims()
    const moved: string[] = r.retargetedSims ?? []
    if (record) {
      pushUndo({
        kind: 'config', configId, name: cfg.nameOverridden ? cfg.name : null, sims: moved, label: `Delete configuration “${cfg.name}”`,
        motors: cfg.motors.filter((m) => m.digest).map((m) => ({ mountId: m.mountComponentId, configId, digest: m.digest!, delay: m.plugged || m.delay === null ? 999 : m.delay }))
      })
    }
    toast(`Deleted “${cfg.name}”${moved.length ? ` – ${moved.length} simulation${moved.length > 1 ? 's' : ''} moved to another configuration` : ''}. Ctrl+Z undoes.`, 'success', 4500)
  } catch (e) { toast(errMsg(e), 'error') }
}

export async function duplicateConfig(configId: string): Promise<void> {
  const st = get()
  const cfg = st.configs.find((c) => c.id === configId)
  if (!st.doc || !cfg) return
  try {
    const r = await rpc('config.create', { docId: st.doc.docId })
    if (cfg.nameOverridden) await rpc('config.rename', { docId: st.doc.docId, configId: r.id, name: `${cfg.name} copy` })
    for (const m of cfg.motors) {
      if (!m.digest) continue
      await rpc('motors.assign', { docId: st.doc.docId, mountId: m.mountComponentId, digest: m.digest, configId: r.id, delay: m.plugged || m.delay === null ? 999 : m.delay })
    }
    markDirty()
    await selectConfig(r.id)
    toast('Configuration duplicated', 'success', 1800)
  } catch (e) { toast(errMsg(e), 'error') }
}

// ------------------------------------------------------------------ simulations
export async function createSim(opts?: { copyOf?: string }): Promise<void> {
  const st = get()
  if (!st.doc) return
  try {
    let options: Record<string, unknown> | undefined
    let configId = st.rocket?.summary.configId
    let name: string | undefined
    if (opts?.copyOf) {
      const o = await rpc('sim.getOptions', { docId: st.doc.docId, simId: opts.copyOf })
      options = o.options
      const src = st.sims.find((s) => s.id === opts.copyOf)
      configId = src?.configId ?? configId
      name = src ? `${src.name} (copy)` : undefined
    }
    const b = await rpc('sim.create', { docId: st.doc.docId, ...(name ? { name } : {}), ...(configId ? { configId } : {}), ...(options ? { options } : {}) })
    markDirty()
    await refreshSims()
    set({ selectedSimId: b.id, tab: 'simulate' })
  } catch (e) { toast(errMsg(e), 'error') }
}

export async function deleteSim(simId: string): Promise<void> {
  try {
    const r = await rpc('sim.delete', { docId: docId(), simId })
    markDirty()
    set((s) => {
      const results = { ...s.results }; delete results[simId]
      return { sims: r.simulations, results, selectedSimId: s.selectedSimId === simId ? r.simulations[0]?.id ?? null : s.selectedSimId }
    })
  } catch (e) { toast(errMsg(e), 'error') }
}

export async function updateSim(simId: string, patch: { name?: string; configId?: string; options?: Record<string, unknown> }): Promise<Record<string, unknown> | null> {
  try {
    const r = await rpc('sim.setOptions', { docId: docId(), simId, ...patch })
    markDirty()
    await refreshSims()
    return r.options
  } catch (e) { toast(errMsg(e), 'error'); return null }
}

export function setFixedSeed(simId: string, v: boolean): void {
  set((s) => {
    const fixedSeed = { ...s.fixedSeed, [simId]: v }
    localStorage.setItem('fixedSeed', JSON.stringify(fixedSeed))
    return { fixedSeed }
  })
}

export async function runSim(simId: string): Promise<SimResults | null> {
  const st = get()
  if (!st.doc || st.running[simId]) return null
  set((s) => ({ running: { ...s.running, [simId]: true } }))
  try {
    await flushEdits()
    const fixed = st.fixedSeed[simId] !== false
    const options = fixed ? undefined : { randomSeed: Math.floor(Math.random() * 2 ** 31) }
    const r: SimResults = await rpc('sim.run', { docId: st.doc.docId, simId, maxPoints: 1200, ...(options ? { options } : {}) })
    set((s) => ({ results: { ...s.results, [simId]: r } }))
    markDirty()
    await refreshSims()
    return r
  } catch (e) { toast(`Simulation failed: ${errMsg(e)}`, 'error'); return null } finally {
    set((s) => { const running = { ...s.running }; delete running[simId]; return { running } })
  }
}

export async function loadSimResults(simId: string): Promise<void> {
  const st = get()
  if (!st.doc || st.results[simId]) return
  try {
    const r: SimResults = await rpc('sim.results', { docId: st.doc.docId, simId, maxPoints: 1200 })
    set((s) => ({ results: { ...s.results, [simId]: r } }))
  } catch (e) {
    if (errCode(e) !== -32007) toast(errMsg(e), 'error')
  }
}

export function selectSim(id: string | null): void { set({ selectedSimId: id }); if (id) void loadSimResults(id) }

export function pinRun(label: string, r: SimResults, branch = 0): void {
  const b = r.branches[branch]
  if (!b) return
  set((s) => ({ pinned: [...s.pinned, { id: `${Date.now()}`, label, summary: r.summary, time: b.data['time'] ?? [], data: b.data }].slice(-4) }))
}
export function unpinRun(id: string): void { set((s) => ({ pinned: s.pinned.filter((p) => p.id !== id) })) }

export async function exportCsv(simId: string): Promise<void> {
  const sim = get().sims.find((s) => s.id === simId)
  const p = await window.oprocket.files.pickSaveCsv(sim?.name ?? 'simulation')
  if (!p) return
  try { await rpc('sim.exportCsv', { docId: docId(), simId, path: p }); toast('CSV exported', 'success') } catch (e) { toast(errMsg(e), 'error') }
}

// ------------------------------------------------------------------ report doc state to main (title, close guard)
useStore.subscribe((s, prev) => {
  if (s.doc !== prev.doc) {
    window.oprocket?.doc.report({ docId: s.doc?.docId ?? null, name: s.doc?.name ?? 'OPRocket', path: s.doc?.path ?? null, dirty: !!s.doc?.dirty })
  }
})


// ------------------------------------------------------------------ catalogue parts, fin outlines, staging, ignition
function writableValues(n: TreeNode): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const p of n.properties) if (!p.readOnly && p.name !== 'name') out[p.name] = p.value
  return out
}

export async function applyPreset(id: string, presetId: string): Promise<boolean> {
  const st = get()
  const tree = st.rocket?.tree
  const node = tree ? findNode(tree, id) : null
  if (!st.doc || !node) return false
  const prev = node.preset?.presetId ?? null
  const values = writableValues(node)
  try {
    applyRocket(await rpc('component.applyPreset', { docId: docId(), id, presetId }))
    markDirty(); void refreshSims()
    pushUndo({
      kind: 'custom', label: `Use catalogue part on ${node.name}`,
      undo: async () => {
        if (prev) applyRocket(await rpc('component.applyPreset', { docId: docId(), id: rid(id), presetId: prev }))
        else applyRocket(await rpc('component.clearPreset', { docId: docId(), id: rid(id) }))
        try { applyRocket(await rpc('component.setProperties', { docId: docId(), id: rid(id), properties: values })) } catch { /* some values may be locked by the preset */ }
      },
      redo: async () => { applyRocket(await rpc('component.applyPreset', { docId: docId(), id: rid(id), presetId })) }
    })
    return true
  } catch (e) { toast(errMsg(e), 'error'); return false }
}

export async function clearPreset(id: string): Promise<void> {
  const node = get().rocket ? findNode(get().rocket!.tree, id) : null
  const prev = node?.preset?.presetId
  try {
    applyRocket(await rpc('component.clearPreset', { docId: docId(), id }))
    markDirty()
    if (prev) pushUndo({
      kind: 'custom', label: 'Unlink catalogue part',
      undo: async () => { applyRocket(await rpc('component.applyPreset', { docId: docId(), id: rid(id), presetId: prev })) },
      redo: async () => { applyRocket(await rpc('component.clearPreset', { docId: docId(), id: rid(id) })) }
    })
  } catch (e) { toast(errMsg(e), 'error') }
}

export async function convertToFreeform(id: string): Promise<boolean> {
  try {
    applyRocket(await rpc('component.convertToFreeform', { docId: docId(), id }))
    markDirty(); void refreshSims()
    toast('Converted to freeform fins. Ctrl+Z cannot undo this one – close without saving to go back.', 'info', 6000)
    return true
  } catch (e) { toast(errMsg(e), 'error'); return false }
}

export async function setFinPoints(id: string, before: { x: number; y: number }[], points: { x: number; y: number }[]): Promise<boolean> {
  try {
    applyRocket(await rpc('component.setFinPoints', { docId: docId(), id, points }))
    markDirty(); void refreshSims()
    pushUndo({
      kind: 'custom', label: 'Edit fin outline',
      undo: async () => { applyRocket(await rpc('component.setFinPoints', { docId: docId(), id: rid(id), points: before })) },
      redo: async () => { applyRocket(await rpc('component.setFinPoints', { docId: docId(), id: rid(id), points })) }
    })
    return true
  } catch (e) { toast(errMsg(e), 'error'); return false }
}

export async function setSeparation(configId: string, stageId: string, patch: { event?: string; delay?: number; altitude?: number }): Promise<void> {
  const cfg = get().configs.find((c) => c.id === configId)
  const prev = cfg?.separations?.find((x) => x.stageId === stageId)
  try {
    applyRocket(await rpc('config.setSeparation', { docId: docId(), configId, stageId, ...patch }))
    markDirty(); await refreshConfigs(); void refreshSims()
    if (prev) pushUndo({
      kind: 'custom', label: 'Change stage separation',
      undo: async () => { applyRocket(await rpc('config.setSeparation', { docId: docId(), configId: rid(configId), stageId: rid(stageId), event: prev.event, delay: prev.delay, ...(prev.altitude != null ? { altitude: prev.altitude } : {}) })); await refreshConfigs(); void refreshSims() },
      redo: async () => { applyRocket(await rpc('config.setSeparation', { docId: docId(), configId: rid(configId), stageId: rid(stageId), ...patch })); await refreshConfigs(); void refreshSims() }
    })
  } catch (e) { toast(errMsg(e), 'error') }
}

export async function setIgnition(mountId: string, configId: string, patch: { event?: string; delay?: number }): Promise<void> {
  const cfg = get().configs.find((c) => c.id === configId)
  const prev = cfg?.motors.find((m) => m.mountComponentId === mountId)
  try {
    applyRocket(await rpc('motors.setIgnition', { docId: docId(), mountId, configId, ...patch }))
    markDirty(); await refreshConfigs(); void refreshSims()
    if (prev?.ignitionEvent) pushUndo({
      kind: 'custom', label: 'Change motor ignition',
      undo: async () => { applyRocket(await rpc('motors.setIgnition', { docId: docId(), mountId: rid(mountId), configId: rid(configId), event: prev.ignitionEvent, delay: prev.ignitionDelay })); await refreshConfigs(); void refreshSims() },
      redo: async () => { applyRocket(await rpc('motors.setIgnition', { docId: docId(), mountId: rid(mountId), configId: rid(configId), ...patch })); await refreshConfigs(); void refreshSims() }
    })
  } catch (e) { toast(errMsg(e), 'error') }
}
