// What the design says about recovery: which devices there are, which stage and component each sits in, where its shock cord is, and from that
// where the rocket hangs from it. Pure function of the design tree. OpenRocket itself does not model the attachment (its recovery model is a
// point mass), so this is the information the descent physics needs and OpenRocket does not provide.
import type { TreeNode } from '@shared/types'
import type { StageDef } from './flightPath'
import { cordClassOf, type CordClass } from './descentPhysics'

export type AttachSide = 'forward' | 'aft' | 'mid'

export interface DeviceSpec {
  id: string
  name: string
  kind: 'parachute' | 'streamer'
  /** The stage the device is in (stage id, '' when it sits outside any stage). */
  stageId: string
  /** The component it is mounted in / on (its parent), and a short word for it. */
  parentName: string
  parentType: string
  /** Metres from the nose tip of the whole rocket. */
  xDevice: number
  /** Where the recovery harness is taken to attach to the rocket (same axis), and how that was decided. */
  xAttach: number
  anchor: 'nose cone' | 'shock cord' | 'device'
  cordLength: number
  cordMaterial: string | null
  cordClass: CordClass
  hasCord: boolean
  /** Shroud-line length (parachutes), 0 for a streamer. */
  lineLength: number
  /** Drag area Cd * A, m^2. */
  cda: number
}

export interface DesignInfo {
  /** Length of the whole rocket, m. */
  length: number
  stages: StageDef[]
  devices: DeviceSpec[]
  /** Extent of the airframe (nose tip .. tail) of each stage, metres from the nose tip of the whole rocket. */
  extents: Map<string, { x0: number; x1: number }>
}

/** Cord length assumed when the design has no shock cord component, m. */
export const DEFAULT_CORD_LENGTH = 0.5
const AIRFRAME = new Set(['NoseCone', 'BodyTube', 'Transition'])

const num = (n: TreeNode, key: string, fb: number): number => {
  const v = n.properties.find((p) => p.name === key)?.value
  return typeof v === 'number' && Number.isFinite(v) ? v : fb
}
const str = (n: TreeNode, key: string): string | null => {
  const v = n.properties.find((p) => p.name === key)?.value
  return typeof v === 'string' ? v : null
}

export function analyseDesign(tree: TreeNode, stages: StageDef[]): DesignInfo {
  const stageOf = new Map<string, string>()
  for (const s of stages) for (const id of s.own) stageOf.set(id, s.id)
  const extents = new Map<string, { x0: number; x1: number }>()
  const devices: DeviceSpec[] = []
  const walk = (n: TreeNode, parent: TreeNode | null): void => {
    if (AIRFRAME.has(n.type) && n.length > 0) {
      const sid = stageOf.get(n.id)
      if (sid) {
        const e = extents.get(sid) ?? { x0: Infinity, x1: -Infinity }
        e.x0 = Math.min(e.x0, n.absX); e.x1 = Math.max(e.x1, n.absX + n.length)
        extents.set(sid, e)
      }
    }
    if ((n.type === 'Parachute' || n.type === 'Streamer') && parent) {
      const cords = parent.children.filter((c) => c.type === 'ShockCord')
      const mid = n.absX + n.length / 2
      // the cord closest to the device (a body tube can hold several recovery systems)
      const cord = cords.slice().sort((a, b) => Math.abs(a.absX + a.length / 2 - mid) - Math.abs(b.absX + b.length / 2 - mid))[0]
      let xAttach = mid, anchor: DeviceSpec['anchor'] = 'device'
      if (parent.type === 'NoseCone') { xAttach = parent.absX + parent.length; anchor = 'nose cone' } // the airframe hangs from the base of the cone
      else if (cord) { xAttach = cord.absX + cord.length / 2; anchor = 'shock cord' }
      devices.push({
        id: n.id, name: n.name, kind: n.type === 'Streamer' ? 'streamer' : 'parachute', stageId: stageOf.get(n.id) ?? '',
        parentName: parent.name, parentType: parent.type, xDevice: mid, xAttach, anchor,
        cordLength: cord ? Math.max(0.02, num(cord, 'cordLength', DEFAULT_CORD_LENGTH)) : DEFAULT_CORD_LENGTH,
        cordMaterial: cord ? str(cord, 'material') : null, cordClass: cordClassOf(cord ? str(cord, 'material') : null), hasCord: !!cord,
        lineLength: n.type === 'Parachute' ? Math.max(0, num(n, 'lineLength', 0)) : 0,
        cda: Math.max(1e-6, num(n, 'cD', 0.8) * num(n, 'area', 0.05))
      })
    }
    for (const c of n.children ?? []) walk(c, n)
  }
  walk(tree, null)
  return { length: tree.length, stages, devices, extents }
}

/** Forward / aft / about at the CG, for an attachment point `z` metres ahead of (+) or behind (-) the CG on a rocket of length L. */
export function attachSide(z: number, length: number): AttachSide {
  const band = 0.06 * Math.max(length, 1e-6)
  return z > band ? 'forward' : z < -band ? 'aft' : 'mid'
}
