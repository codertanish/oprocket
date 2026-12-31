import type { TreeNode } from '@shared/types'

/** A drawable primitive in rocket space: x along the rocket in metres (nose = 0), y up in metres. */
export interface Shape {
  key: string
  id: string
  type: string
  kind: 'body' | 'fin' | 'internal' | 'surface'
  d: string
  z: number
  /** user colour of the component (#rrggbb), when it has one */
  color?: string
  /** bounding box in scene metres (y down, like the path) */
  x0: number; x1: number; y0: number; y1: number
}
export interface Scene { shapes: Shape[]; length: number; maxR: number; minY: number; maxY: number }

const f = (n: number): string => (Math.round(n * 1e5) / 1e5).toString()
const pt = (x: number, y: number): string => `${f(x)} ${f(-y)}`

const NOBOX = { x0: 0, x1: 0, y0: 0, y1: 0 }
const EXTERNAL = new Set(['LaunchLug', 'RailButton', 'Sleeve'])
const GROUPS = new Set(['Rocket', 'AxialStage', 'ParallelStage', 'PodSet'])
const colorOf = (n: TreeNode): string | undefined => { const p = n.properties.find((q) => q.name === 'color'); return p && typeof p.value === 'string' && /^#[0-9a-f]{6}$/i.test(p.value) ? p.value : undefined }
const num = (n: TreeNode, k: string): number | null => { const p = n.properties.find((q) => q.name === k); return p && typeof p.value === 'number' ? p.value : null }

export function buildScene(root: TreeNode): Scene {
  const shapes: Shape[] = []
  let maxR = 0
  let length = 0
  let minY = 0
  let maxY = 0
  const grow = (x: number, y: number): void => { length = Math.max(length, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); maxR = Math.max(maxR, Math.abs(y)) }

  const draw = (n: TreeNode, baseY: number, tag: string): void => {
    const g = n.geometry
    const hasChildren = n.children.length > 0
    if (GROUPS.has(n.type)) {
      if (n.instances && n.instances.length > 1) n.instances.forEach((inst, i) => n.children.forEach((c) => draw(c, inst.y, tag + 'i' + i)))
      else {
        const rp = num(n, 'radialPosition'); const rd = num(n, 'radialDirection')
        const by = baseY + (rp !== null && (n.type === 'ParallelStage' || n.type === 'PodSet') ? rp * Math.cos(rd ?? 0) : 0)
        n.children.forEach((c) => draw(c, by, tag))
      }
      return
    }
    if (g.kind === 'body') {
      const prof = g.profile
      if (prof.length > 1) {
        const top = prof.map(([x, r]) => pt(n.absX + x, baseY + r))
        const bot = [...prof].reverse().map(([x, r]) => pt(n.absX + x, baseY - r))
        shapes.push({ key: n.id + tag, id: n.id, type: n.type, kind: 'body', d: `M${top.join('L')}L${bot.join('L')}Z`, z: 1, ...NOBOX })
        for (const [x, r] of prof) grow(n.absX + x, baseY + r), grow(n.absX + x, baseY - r)
      }
    } else if (g.kind === 'fin') {
      const insts = n.instances && n.instances.length ? n.instances : [{ x: n.absX, y: baseY + g.bodyRadius, z: 0 }]
      const items = insts.map((inst, i) => {
        const ang = n.instances ? Math.atan2(inst.z, inst.y - baseY) : 0
        return { i, cos: Math.cos(ang), depth: inst.z }
      })
      items.sort((a, b) => a.depth - b.depth)
      for (const it of items) {
        const s = it.cos
        if (Math.abs(s) < 0.04) continue
        const pts = g.points.map(([x, h]) => pt(n.absX + x, baseY + s * (g.bodyRadius + h)))
        const root = [pt(n.absX + g.points[g.points.length - 1][0], baseY + s * g.bodyRadius), pt(n.absX + g.points[0][0], baseY + s * g.bodyRadius)]
        shapes.push({ key: n.id + tag + 'f' + it.i, id: n.id, type: n.type, kind: 'fin', d: `M${pts.join('L')}L${root.join('L')}Z`, z: 0, ...NOBOX })
        for (const [x, h] of g.points) grow(n.absX + x, baseY + s * (g.bodyRadius + h))
      }
    } else if (g.kind === 'box') {
      const hasLen = n.length > 0
      const r = g.radius > 0 ? g.radius : 0.002
      const insts = n.instances && n.instances.length > 1 ? n.instances : [{ x: n.absX, y: baseY, z: 0 }]
      insts.forEach((inst, i) => {
        const cy = n.instances && n.instances.length > 1 ? inst.y : baseY
        if (!hasLen && !hasChildren) return
        if (hasLen) {
          const x0 = n.absX, x1 = n.absX + n.length
          shapes.push({
            key: n.id + tag + 'b' + i, id: n.id, type: n.type,
            kind: EXTERNAL.has(n.type) ? 'surface' : 'internal',
            d: `M${pt(x0, cy + r)}L${pt(x1, cy + r)}L${pt(x1, cy - r)}L${pt(x0, cy - r)}Z`,
            z: EXTERNAL.has(n.type) ? 3 : 2, ...NOBOX
          })
          grow(x1, cy + r)
        }
      })
    }
    if (hasChildren) n.children.forEach((c) => draw(c, baseY, tag))
  }
  draw(root, 0, '')
  const byId = new Map<string, string>()
  const collect = (n: TreeNode): void => { const c = colorOf(n); if (c) byId.set(n.id, c); n.children.forEach(collect) }
  collect(root)
  for (const sh of shapes) { const c = byId.get(sh.id); if (c) sh.color = c }
  for (const sh of shapes) {
    const nums = (sh.d.match(/-?\d*\.?\d+(?:e-?\d+)?/g) ?? []).map(Number)
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity
    for (let i = 0; i + 1 < nums.length; i += 2) { x0 = Math.min(x0, nums[i]); x1 = Math.max(x1, nums[i]); y0 = Math.min(y0, nums[i + 1]); y1 = Math.max(y1, nums[i + 1]) }
    sh.x0 = x0; sh.x1 = x1; sh.y0 = y0; sh.y1 = y1
  }
  shapes.sort((a, b) => a.z - b.z)
  return { shapes, length, maxR, minY, maxY }
}

export function flatten(root: TreeNode): TreeNode[] {
  const out: TreeNode[] = []
  const walk = (n: TreeNode): void => { out.push(n); n.children.forEach(walk) }
  walk(root)
  return out
}

export function findNode(root: TreeNode, id: string | null): TreeNode | null {
  if (!id) return null
  if (root.id === id) return root
  for (const c of root.children) { const r = findNode(c, id); if (r) return r }
  return null
}

export function findParent(root: TreeNode, id: string): TreeNode | null {
  for (const c of root.children) {
    if (c.id === id) return root
    const r = findParent(c, id)
    if (r) return r
  }
  return null
}
