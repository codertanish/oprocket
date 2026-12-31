import type { TreeNode } from '@shared/types'
import { findParent } from './scene'

// UI-side hint for which parts can live in which parent (the engine is the authority; -32004 is handled on add).
const INTERNAL = ['InnerTube', 'TubeCoupler', 'CenteringRing', 'Bulkhead', 'EngineBlock', 'Parachute', 'Streamer', 'ShockCord', 'MassComponent', 'ThicknessRingComponent']
const EXTERNAL = ['LaunchLug', 'RailButton', 'Sleeve', 'TrapezoidFinSet', 'EllipticalFinSet', 'FreeformFinSet', 'TubeFinSet']
const BODY_PARTS = ['NoseCone', 'BodyTube', 'Transition']

export const ACCEPTS: Record<string, string[]> = {
  Rocket: ['AxialStage'],
  AxialStage: BODY_PARTS,
  ParallelStage: BODY_PARTS,
  PodSet: ['BodyTube', 'Transition'],
  BodyTube: [...INTERNAL, ...EXTERNAL, 'ParallelStage', 'PodSet'],
  Transition: [...INTERNAL, ...EXTERNAL],
  NoseCone: [...INTERNAL, 'LaunchLug', 'RailButton', 'Sleeve'],
  InnerTube: ['InnerTube', 'TubeCoupler', 'CenteringRing', 'Bulkhead', 'EngineBlock', 'MassComponent', 'Parachute', 'Streamer', 'ShockCord'],
  TubeCoupler: INTERNAL
}

export interface Target { parentId: string; parentName: string; index?: number }

/** Where a new part of `type` should go given the current selection: the selection itself, or the nearest ancestor that accepts it (inserted after the branch we came from). */
export function resolveTarget(root: TreeNode, selected: TreeNode | null, type: string): Target | null {
  let cur: TreeNode | null = selected ?? root
  let from: TreeNode | null = null
  while (cur) {
    if (ACCEPTS[cur.type]?.includes(type)) {
      const index = from ? cur.children.findIndex((c) => c.id === from!.id) + 1 : undefined
      return { parentId: cur.id, parentName: cur.name, index }
    }
    from = cur
    cur = findParent(root, cur.id)
  }
  // nothing around the selection accepts it: fall back to the first part anywhere in the rocket that does (e.g. the body tube for fins)
  const walk = (n: TreeNode): TreeNode | null => {
    if (ACCEPTS[n.type]?.includes(type)) return n
    for (const c of n.children) { const f = walk(c); if (f) return f }
    return null
  }
  const any = walk(root)
  return any ? { parentId: any.id, parentName: any.name } : null
}

export function canContain(parent: TreeNode, type: string): boolean { return !!ACCEPTS[parent.type]?.includes(type) }
