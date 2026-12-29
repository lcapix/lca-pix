/**
 * R6.14 item 5: checks across a workbook's tabs, which no one tab can make. Each tab is read as its own record
 * (lib/workspace/files.ts, addWorkbook), so a product whose parts are on the Parts tab and whose steps are not on the
 * Routing tab reads cleanly tab by tab. Here it is said and asked on the Routing tab: never a step made up for it.
 *
 * It runs on each tab's list of the products its lines name (Read.products), never on the lines, which a request that
 * answers one tab does not load for the others. A tab still held for its columns names none, so the check waits for it.
 * Only sheets kept by hand (a layout the person confirms, `table:`): in Odoo's own export a BOM with no operations is
 * what Odoo records (made without work orders, or a kit), not a row missing from a sheet (happy path 14's demo company).
 */
import { partName } from './parts-list'
import { codeFor, type Question } from './read'
import type { IntakeResult } from './index'

const key = (s: unknown) => String(s ?? '').trim().toLowerCase()
type Remembered = (layout: string, code: string) => string | undefined
const tabOf = (n: string) => n.slice(n.lastIndexOf(' › ') + 3).replace(/\.csv$/i, '')

/**
 * A finished product with parts on a BOM tab and no step on the one routing tab that gives the other products' steps:
 * one question each, on the routing tab. An answer kept for that tab's layout settles it, and the reading notes it. The
 * results are changed in place; a question already on the tab is not put twice.
 */
export function acrossTabs(tabs: Array<{ name: string; result: IntakeResult; loaded?: boolean }>, remembered: Remembered): void {
  partsOnAnotherTab(tabs)
  const named = (t: { result: IntakeResult }, kind: string) => t.result.kind.value === kind && t.result.layout.startsWith('table:') && Object.keys(t.result.read.products ?? {}).length > 0
  const boms = tabs.filter((t) => named(t, 'bom'))
  const routings = tabs.filter((t) => named(t, 'routing'))
  if (!boms.length || routings.length !== 1) return
  const routing = routings[0], r = routing.result
  const stepped = new Set(Object.keys(r.read.products!).map(key))
  const seen = new Set<string>()
  for (const b of boms) {
    for (const [product, ref] of Object.entries(b.result.read.products!)) {
      if (stepped.has(key(product)) || seen.has(key(product))) continue
      seen.add(key(product))
      const question: Question = {
        code: codeFor('no_routing', product),
        text: `${product} has parts on the ${tabOf(b.name)} tab and no routing: no step on the ${tabOf(routing.name)} tab names it. Are its steps missing from this tab, or is it bought in finished?`,
        covers: [ref],
        proposed: '',
        reason: `the ${tabOf(routing.name)} tab gives the steps of the other products; until it is answered, no time or energy is put on ${product}, and no step is made up for it`,
      }
      if (r.read.questions.some((q) => q.code === question.code)) continue
      r.read.questions.push(question)
      const answer = remembered(r.layout, question.code)
      if (answer === undefined) { r.asked.push(question); continue }
      r.remembered.push({ question, answer })
      r.read.notes = [...(r.read.notes ?? []), `${product} has no routing on this tab; asked, and the person said: "${answer}". No step is made up for it.`]
    }
  }
}

/** "Reward Wells" and "Reward Well" are one name. */
export const one = (s: string) => key(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/s$/, '')
/**
 * A line of a parts list that has the name of another tab: that tab lists what it is made of. Each tab is its own record, so
 * the line stays one part with no parts of its own here, and the reading says where they are (T6-reader-batch.md).
 */
function partsOnAnotherTab(tabs: Array<{ name: string; result: IntakeResult; loaded?: boolean }>): void {
  if (tabs.length < 2) return
  for (const t of tabs) {
    // A tab not read again now came without its lines, and keeps what was said of it when they were read.
    if (t.loaded === false || t.result.kind.value !== 'bom' || t.result.read.flags.some((f) => f.code === 'on_another_tab')) continue
    const said = t.result.read.lines.flatMap((l) => {
      const name = partName(l.fields), other = name.length >= 4 ? tabs.find((x) => x !== t && one(tabOf(x.name)) === one(name)) : undefined
      return other ? [`row ${/row (\d+)$/.exec(l.ref)?.[1] ?? '?'} (${name}, on the tab "${tabOf(other.name)}")`] : []
    })
    if (said.length) t.result.read.flags.push({ code: 'on_another_tab', text: `made of parts that another tab lists, and counted here as one part: add its parts, or make it a product of its own, on ${said.join(', ')}` })
  }
}
