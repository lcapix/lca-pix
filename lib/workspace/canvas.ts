/**
 * The product on the existing Tree canvas (components/lcapix/case/tree-canvas): the made item at the top, its lines
 * (operation groups) below, then operations, and a made component's own recipe under the operation that uses it.
 * Costs on the cards are the engine's per piece; each operation's card counts its inputs.
 */
import type { CaseTreeNode, FlatCaseNode } from '@/lib/case-tree-adapter-types'
import type { ProductResult } from '@/lib/model/types'
import { stepName } from '@/lib/ui/format'

export function productTree(name: string, res: ProductResult): { root: CaseTreeNode; flat: FlatCaseNode[] } {
  const build = (r: ProductResult, id: string, label: string, type: CaseTreeNode['type']): CaseTreeNode => {
    const groups = new Map<string, CaseTreeNode>()
    const top: CaseTreeNode[] = []
    for (const o of r.operations) {
      const kids = o.inputs.filter((i) => i.made).map((i) => build(i.made!, `${id}/${o.operationId}/${i.inputId}`, `${i.label} (made)`, 'Subprocess'))
      const node: CaseTreeNode = { id: `${id}/${o.operationId}`, type: 'Operation', label: stepName(o), flows: o.inputs.length, cost: Number(o.cost), ...(kids.length ? { children: kids } : {}) }
      if (o.group) {
        if (!groups.has(o.group)) { const g: CaseTreeNode = { id: `${id}/line:${o.group}`, type: 'Machine', label: o.group, flows: 0, cost: 0, children: [] }; groups.set(o.group, g); top.push(g) }
        groups.get(o.group)!.children!.push(node)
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
