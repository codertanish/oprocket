// Pure geometry description for the 3D view (no WebGL / three.js here, so it can be unit-tested).
// World frame = engine frame: x runs from the nose tip (x = 0) aft, y up, z towards the viewer in the "Side" view. Metres.
import type { TreeNode } from '@shared/types'

export interface Pos { x: number; y: number; z: number }

/** A body of revolution around the line (y, z) = (cy, cz): points are (x world, radius). */
export interface RevolvePart { kind: 'revolve'; key: string; id: string; type: string; profile: [number, number][]; cy: number; cz: number; /** wall thickness (m); 0 = solid / unknown */ wall: number }
/** A flat fin: outline in (x world, radial distance from the fin-set axis), extruded `thickness` sideways, rotated by `angle` about the axis (cy, cz). */
export interface FinPart { kind: 'fin'; key: string; id: string; type: string; outline: [number, number][]; thickness: number; angle: number; cy: number; cz: number }
/** A cylinder along x (internal part, launch lug, sleeve, tube fin ...). `hollow` = open-ended tube. */
export interface CylinderPart { kind: 'cylinder'; key: string; id: string; type: string; role: 'internal' | 'external'; x0: number; length: number; radius: number; /** inner radius (m) of a tube / ring; 0 = solid */ inner: number; cy: number; cz: number; hollow: boolean }
/** A small post pointing radially outwards (rail button): base centre (cy, cz) on the body surface, direction angle, height. */
export interface PostPart { kind: 'post'; key: string; id: string; type: string; x: number; length: number; radius: number; cy: number; cz: number; angle: number; height: number }
export type Part3D = RevolvePart | FinPart | CylinderPart | PostPart

export interface Bounds { min: [number, number, number]; max: [number, number, number] }
export interface Scene3D {
  parts: Part3D[]
  /** Overall extent along x (m). */
  length: number
  /** Largest distance of any shape from the x axis (m). */
  maxR: number
  bounds: Bounds
  /** Nothing drawable at all. */
  empty: boolean
  hasInternals: boolean
}

type NodeX = TreeNode & { absY?: number | null; absZ?: number | null }

const GROUPS = new Set(['Rocket', 'AxialStage', 'ParallelStage', 'PodSet'])
/** Parts that sit on the outside of the airframe and are therefore always drawn solid. */
const EXTERNAL = new Set(['LaunchLug', 'Sleeve', 'TubeFinSet'])

/** NaN / null / Infinity -> 0 (the engine sends null for NaN). */
export const fin = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? n : 0)
const prop = (n: TreeNode, k: string): number | null => {
  const p = n.properties?.find((q) => q.name === k)
  return p && typeof p.value === 'number' && Number.isFinite(p.value) ? p.value : null
}

/** Absolute positions of every copy of a node (the engine gives them for repeated parts, otherwise it is just the node's own location). */
export function positions(n: TreeNode): Pos[] {
  const nx = n as NodeX
  if (n.instances && n.instances.length > 0) return n.instances.map((i) => ({ x: fin(i.x), y: fin(i.y), z: fin(i.z) }))
  return [{ x: fin(n.absX), y: fin(nx.absY), z: fin(nx.absZ) }]
}

/** Remove consecutive duplicates (and a closing duplicate) from a polygon; degenerate shapes may break triangulation. */
export function cleanPolygon(pts: [number, number][]): [number, number][] {
  const out: [number, number][] = []
  for (const p of pts) {
    const q = out[out.length - 1]
    if (!q || Math.abs(q[0] - p[0]) > 1e-9 || Math.abs(q[1] - p[1]) > 1e-9) out.push(p)
  }
  if (out.length > 1) {
    const a = out[0], b = out[out.length - 1]
    if (Math.abs(a[0] - b[0]) <= 1e-9 && Math.abs(a[1] - b[1]) <= 1e-9) out.pop()
  }
  return out
}

export function buildScene3D(root: TreeNode): Scene3D {
  const parts: Part3D[] = []
  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  let maxR = 0
  let hasInternals = false
  const grow = (x: number, y: number, z: number): void => {
    if (x < min[0]) min[0] = x; if (x > max[0]) max[0] = x
    if (y < min[1]) min[1] = y; if (y > max[1]) max[1] = y
    if (z < min[2]) min[2] = z; if (z > max[2]) max[2] = z
    maxR = Math.max(maxR, Math.hypot(y, z))
  }
  const growDisc = (x: number, cy: number, cz: number, r: number): void => { grow(x, cy - r, cz - r); grow(x, cy + r, cz + r) }

  const visit = (n: TreeNode, parent: TreeNode | null): void => {
    const g = n.geometry
    if (!GROUPS.has(n.type) && g) {
      const pos = positions(n)
      if (g.kind === 'body') {
        const prof: [number, number][] = (g.profile ?? []).map(([x, r]) => [fin(x), Math.max(0, fin(r))])
        if (prof.length > 1 && prof[prof.length - 1][0] - prof[0][0] > 0) {
          // OpenRocket draws hollow airframe parts with their wall; a filled (solid) part has none
          const filled = n.properties?.find((q) => q.name === 'filled')?.value === true
          const wall = filled ? 0 : Math.max(0, fin(prop(n, 'thickness')))
          pos.forEach((p, i) => {
            const profile = prof.map(([x, r]) => [p.x + x, r] as [number, number])
            parts.push({ kind: 'revolve', key: `${n.id}#${i}`, id: n.id, type: n.type, profile, cy: p.y, cz: p.z, wall })
            for (const [x, r] of profile) growDisc(x, p.y, p.z, r)
          })
        }
      } else if (g.kind === 'fin') {
        const count = Math.max(1, Math.round(fin(g.count)) || 1)
        const bodyR = Math.max(0, fin(g.bodyRadius))
        const raw = (g.points ?? []).map(([x, h]) => [fin(x), fin(h)] as [number, number])
        if (raw.length >= 2) {
          const embed = Math.min(0.012, Math.max(0.0015, bodyR * 0.3))
          const first = raw[0], last = raw[raw.length - 1]
          const poly = cleanPolygon([...raw.map(([x, h]) => [x, bodyR + h] as [number, number]), [last[0], bodyR - embed], [first[0], bodyR - embed]])
          const thick = Math.max(0.0008, prop(n, 'thickness') ?? 0.002)
          const base = fin(g.baseRotation)
          const parentPos = parent ? positions(parent) : [{ x: 0, y: 0, z: 0 }]
          const inst = n.instances && n.instances.length > 0 ? positions(n) : [{ x: fin(n.absX), y: NaN, z: NaN }]
          inst.forEach((p, i) => {
            const pj = parentPos[Math.min(parentPos.length - 1, Math.floor((i * parentPos.length) / inst.length))]
            let angle = base + ((i % count) * 2 * Math.PI) / count
            if (Number.isFinite(p.y) && Number.isFinite(p.z) && Math.hypot(p.y - pj.y, p.z - pj.z) > 1e-7) angle = Math.atan2(p.z - pj.z, p.y - pj.y)
            const outline = poly.map(([x, v]) => [p.x + x, v] as [number, number])
            if (outline.length >= 3) {
              parts.push({ kind: 'fin', key: `${n.id}#${i}`, id: n.id, type: n.type, outline, thickness: thick, angle, cy: pj.y, cz: pj.z })
              for (const [x, v] of outline) grow(x, pj.y + v * Math.cos(angle), pj.z + v * Math.sin(angle))
            }
          })
        }
      } else if (g.kind === 'box') {
        if (n.type === 'RailButton') {
          const radius = Math.max(0.0005, fin(prop(n, 'outerDiameter')) / 2)
          const height = fin(prop(n, 'baseHeight')) + fin(prop(n, 'innerHeight')) + fin(prop(n, 'flangeHeight'))
          const parentPos = parent ? positions(parent) : [{ x: 0, y: 0, z: 0 }]
          pos.forEach((p, i) => {
            const pj = parentPos[Math.min(parentPos.length - 1, Math.floor((i * parentPos.length) / pos.length))]
            const dy = p.y - pj.y, dz = p.z - pj.z
            const angle = Math.atan2(dz, dy)
            const h = Math.max(height, 0.002)
            parts.push({ kind: 'post', key: `${n.id}#${i}`, id: n.id, type: n.type, x: p.x, length: radius * 2, radius, cy: p.y, cz: p.z, angle, height: h })
            growDisc(p.x, p.y + h * Math.cos(angle), p.z + h * Math.sin(angle), radius)
            growDisc(p.x, p.y, p.z, radius)
          })
        } else {
          const r = Math.max(0, fin(g.radius))
          const len = Math.max(0, fin(g.length) || fin(n.length))
          if (r > 0) {
            const role = EXTERNAL.has(n.type) ? 'external' : 'internal'
            if (role === 'internal') hasInternals = true
            const parentPos = parent ? positions(parent) : [{ x: 0, y: 0, z: 0 }]
            const bodyR = Math.max(0, fin(prop(n, 'bodyRadius')))
            // tubes, couplers, centering rings, engine blocks and lugs have a bore: inner radius, or outer radius minus the wall
            const ir = fin(prop(n, 'innerRadius')), wt = fin(prop(n, 'thickness'))
            const inner = n.type === 'MassComponent' || n.type === 'Bulkhead' ? 0 : ir > 1e-6 && ir < r - 1e-6 ? ir : wt > 1e-6 && wt < r - 1e-6 && /Tube|Coupler|Sleeve|Lug/.test(n.type) ? r - wt : 0
            pos.forEach((p, i) => {
              let { y, z } = p
              if (n.type === 'TubeFinSet') {
                // the engine reports where each tube touches the body; the tube's axis is one tube radius further out
                const pj = parentPos[Math.min(parentPos.length - 1, Math.floor((i * parentPos.length) / pos.length))]
                const d = Math.hypot(p.y - pj.y, p.z - pj.z)
                if (d > 1e-7) { const k = (bodyR || d) + r; y = pj.y + ((p.y - pj.y) / d) * k; z = pj.z + ((p.z - pj.z) / d) * k }
              }
              parts.push({ kind: 'cylinder', key: `${n.id}#${i}`, id: n.id, type: n.type, role, x0: p.x, length: Math.max(len, 0.0005), radius: r, inner, cy: y, cz: z, hollow: n.type !== 'MassComponent' && role === 'external' })
              if (role === 'external') { growDisc(p.x, y, z, r); growDisc(p.x + len, y, z, r) }
            })
          }
        }
      }
    }
    for (const c of n.children ?? []) visit(c, n)
  }
  visit(root, null)

  const visible = parts.some((p) => p.kind !== 'cylinder' || p.role === 'external')
  const empty = !visible || !Number.isFinite(min[0])
  const bounds: Bounds = empty ? { min: [0, -0.01, -0.01], max: [0.1, 0.01, 0.01] } : { min, max }
  return { parts, length: empty ? 0 : max[0] - min[0], maxR, bounds, empty, hasInternals }
}

// ------------------------------------------------------------------ camera helpers (plain vectors)

export type V3 = [number, number, number]
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const norm = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l] }

export const PRESETS = {
  side: { dir: [0, 0, 1] as V3, up: [0, 1, 0] as V3 },
  back: { dir: [1, 0, 0] as V3, up: [0, 1, 0] as V3 },
  iso: { dir: [0.5, 0.3, 0.86] as V3, up: [0, 1, 0] as V3 }
}
export type PresetName = keyof typeof PRESETS

export function boundsCenter(b: Bounds): V3 { return [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2] }
export function boundsCorners(b: Bounds): V3[] {
  const out: V3[] = []
  for (const x of [b.min[0], b.max[0]]) for (const y of [b.min[1], b.max[1]]) for (const z of [b.min[2], b.max[2]]) out.push([x, y, z])
  return out
}
/** Points that hug the rocket better than the box corners: a ring around the axis at both ends (radius = how far anything sticks out). */
export function envelopePoints(b: Bounds, maxR: number): V3[] {
  const c = boundsCenter(b)
  const r = Math.max(maxR, 1e-4) + Math.hypot(c[1], c[2])
  const out: V3[] = []
  for (const x of [b.min[0], b.max[0]]) for (let k = 0; k < 16; k++) { const a = (k / 16) * Math.PI * 2; out.push([x, c[1] + r * Math.cos(a), c[2] + r * Math.sin(a)]) }
  return out
}

/** Distance from the bounds centre along `dir` (towards the camera) at which every corner is inside the frustum. */
export function fitDistance(b: Bounds, dir: V3, up: V3, vfovDeg: number, aspect: number, margin = 1.12, maxR?: number): number {
  const c = boundsCenter(b)
  const f = norm([-dir[0], -dir[1], -dir[2]]) // camera looks along f
  let r = norm(cross(f, up)); if (!Number.isFinite(r[0]) || Math.hypot(...r) < 1e-6) r = [1, 0, 0]
  const u = cross(r, f)
  const tv = Math.tan((vfovDeg * Math.PI) / 360)
  const th = tv * Math.max(0.2, aspect)
  let d = 0
  for (const p of maxR !== undefined ? envelopePoints(b, maxR) : boundsCorners(b)) {
    const q = sub(p, c)
    const toward = -dot(q, f) // + = closer to the camera
    d = Math.max(d, Math.abs(dot(q, r)) / th + toward, Math.abs(dot(q, u)) / tv + toward)
  }
  return Math.max(d * margin, 0.02)
}
