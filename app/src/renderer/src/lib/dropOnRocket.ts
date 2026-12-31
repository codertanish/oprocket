import { useStore, addComponent, toast } from '@/store'
import { findNode } from '@/lib/scene'
import { resolveTarget } from '@/lib/compat'
import { paletteDrag } from '@/lib/dnd'

/** What to do when a part from the palette is dropped on the rocket picture (2D or 3D). `targetId` is the part under the pointer, or null. */
export function useDropOnRocket(): (targetId: string | null) => void {
  return (targetId) => {
    const type = paletteDrag.type
    paletteDrag.type = null
    if (!type) return
    const st = useStore.getState()
    const tree = st.rocket?.tree
    if (!tree) return
    const target = targetId ? findNode(tree, targetId) : (st.selectedId ? findNode(tree, st.selectedId) : null)
    const t = resolveTarget(tree, target, type)
    if (!t) { toast('That part can’t go there.', 'error'); return }
    void addComponent(type, t.parentId, t.index)
  }
}
