/**
 * The product on the existing Tree canvas (components/lcapix/case/tree-canvas): the made item at the top, its lines
 * (operation groups) below, then operations, and a made component's own recipe under the operation that uses it.
 * Costs on the cards are the engine's per piece; each operation's card counts its inputs.
 */
import type { CaseTreeNode, FlatCaseNode } from '@/lib/case-tree-adapter-types'
import type { ProductResult } from '@/lib/model/types'
import { stepName } from '@/lib/ui/format'

/** The operation a product's share of its site's bills is shown as (lib/workspace/products.ts withSiteShare). */
export const SHARE_OPERATION = 'site-share'

export function productTree(name: string, res: ProductResult): { root: CaseTreeNode; flat: FlatCaseNode[] } {
  const build = (r: ProductResult, id: string, label: string, type: CaseTreeNode['type']): CaseTreeNode => {
    const groups = new Map<string, CaseTreeNode>()
    const top: CaseTreeNode[] = []
    for (const o of r.operations) {
      // R2 (fault 13): the product's share of its site's bills is a card of its own, never a step on an invented line.
      if (o.operationId === SHARE_OPERATION) {
        top.push({ id: `${id}/${o.operationId}`, type: 'Task', label: o.name, flows: o.inputs.length, cost: Number(o.cost) })
        continue
      }
      const kids = o.inputs.filter((i) => i.made).map((i) => build(i.made!, `${id}/${o.operationId}/${i.inputId}`, `${i.label} (made)`, 'Subprocess'))
      const at = o.place && o.place.name.toLowerCase() !== o.name.toLowerCase() ? ` at ${o.place.name}` : ''
      const node: CaseTreeNode = { id: `${id}/${o.operationId}`, type: 'Operation', label: `${stepName(o)}${at}`, flows: o.inputs.length, cost: Number(o.cost), ...(kids.length ? { children: kids } : {}) }
      // A step at a place on the map sits in the lane of the place above it (its line), or of its own place when it
      // hangs under the site; a step at no place keeps the line its recipe names.
      const lane = o.place ? (o.place.path.length >= 2 ? o.place.path[0] : o.place.name) : o.group
      if (lane) {
        if (!groups.has(lane)) { const g: CaseTreeNode = { id: `${id}/line:${lane}`, type: 'Machine', label: lane, flows: 0, cost: 0, children: [] }; groups.set(lane, g); top.push(g) }
        groups.get(lane)!.children!.push(node)
      } else top.push(node)
    }
    if (r.unallocated.length) top.push({ id: `${id}/unallocated`, type: 'Task', label: 'Not allocated to an operation', flows: r.unallocated.length, cost: r.unallocated.reduce((a, i) => a + Number(i.cost ?? 0), 0) })
    return { id, type, label, flows: 0, cost: 0, children: top }
  }
  const root = build(res, res.itemId, name, 'Product')
  const flat: FlatCaseNode[] = []
  const walk = (n: CaseTreeNode, depth: number) => { flat.push({ id: n.id, type: n.type, label: n.label, flows: n.flows, cost: n.cost, depth }); n.children?.forEach((c) => walk(c, depth + 1)) }
  walk(root, 0)
  return { root, flat }
}
