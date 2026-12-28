/**
 * Parts inside other parts, on a parts list that says so by levels (1, 2, 2, 1) or by outline numbers (1, 1.1, 1.2). A line
 * that others are inside is made of them: it is counted by those, and never beside them. This works out how many of each
 * such assembly the product takes, what the amounts inside it are for, and which of its prices to use.
 *
 * Lists differ on the amounts. One system prints how many go into one of the assembly (4 motor sets, 1 motor in each);
 * another prints how many the whole product takes (4 motor sets, 4 motors). Both look alike, and reading one as the other
 * is wrong by as many times as the assembly is used. So the person is asked, once for a layout, wherever it matters.
 */
import type { Flag, Line, Question } from './read'
import type { Table } from './table'
import { amountIn, QTY, type Nesting } from './parts-list'

export const INSIDE = 'inside_amounts', FOR_ONE = 'for one of it', FOR_ALL = 'for all of them'
/** The flag on a reading whose answer said neither: the question is then asked again. */
export const NOT_SAID = 'inside_not_said'

/** A line of the list that is made of the lines inside it. `times` is how many the whole product takes. */
export interface Assembly { ref: string; name: string; code?: string; times: number; unit?: string; into?: string; price?: number }
/** The same while the list is read. `left`: it, or one it is inside, is not in this product. */
export interface Made { row: number; ref: string; name: string; code: string; n: number | null; times: number; unit: string | null; price: number | null; left: boolean; up: Made | null }
type Row = Table['rows'][number]
interface Says {
  file: string; q?: string; said?: string | null
  called: (r: Row) => string; code: (r: Row) => string; amount: (r: Row) => number | null; unit: (r: Row) => string | null
  price: (r: Row, n: number) => number | null; out: (r: Row) => boolean
}
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b))
const usd = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
const plain = (n: number) => (Math.round(n * 1e6) / 1e6).toLocaleString('en-US', { maximumFractionDigits: 6 })
const short = (s: string) => (s.length > 60 ? `${s.slice(0, 57)}...` : s)

export function inside(t: Table, nest: Nesting, say: Says) {
  const rowOf = new Map(t.rows.map((r) => [r.row, r])), all = new Map<number, Made>(), one = new Map<number, number>()
  const make = (row: number): Made => {
    const had = all.get(row)
    if (had) return had
    const r = rowOf.get(row)!, over = nest.headOf(row), up = over === null ? null : make(over), n = say.amount(r), each = n ?? 1
    const made: Made = { row, ref: `${say.file} row ${row}`, name: say.called(r).split('\n')[0] || `Row ${row}`, code: say.code(r), n, times: each, unit: say.unit(r), price: say.price(r, each), left: say.out(r) || each <= 0 || !!up?.left, up }
    all.set(row, made)
    one.set(row, each * (up ? one.get(up.row)! : 1))
    return made
  }
  for (const row of nest.heads) make(row)
  const heads = [...all.values()].sort((a, b) => a.row - b.row), live = heads.filter((h) => !h.left), several = live.filter((h) => !near(h.times, 1))
  const parts = t.rows.filter((r) => !nest.heads.has(r.row)).map((r) => ({ r, h: nest.headOf(r.row), n: say.amount(r) })).filter((x): x is { r: Row; h: number; n: number } => x.h !== null && x.n !== null && !all.get(x.h)!.left)

  // A second column that is every amount times the assemblies it is in says that the amounts are for one.
  const total = say.q && several.length ? t.headers.find((h) => {
    const low = h.toLowerCase().replace(/[\s_]+/g, ' ')
    if (h === say.q || !/\b(total|extended|ext|overall)\b/.test(low) || !QTY.test(low)) return false
    const both = parts.map((x) => ({ ...x, all: amountIn(x.r.cells[h])?.n ?? null })).filter((x) => x.all !== null)
    return both.some((x) => !near(one.get(x.h)!, 1)) && both.every((x) => near(x.all!, x.n * one.get(x.h)!))
  }) : undefined
  const said = (say.said ?? '').toLowerCase(), saysAll = /\b(all|whole|total|together)\b/.test(said), saysOne = /\b(one|each|per|single)\b/.test(said)
  const answered = saysAll !== saysOne

  // Whole pieces, straight inside an assembly the product takes a whole number of.
  const pieces = parts.map((x) => ({ ...x, up: all.get(x.h)! })).filter((x) => Number.isInteger(x.n) && x.n > 0 && !say.unit(x.r) && Number.isInteger(x.up.times) && x.up.times > 1 && !x.up.unit)
  const fewer = pieces.find((x) => x.n < x.up.times), same = pieces.filter((x) => x.n % x.up.times === 0)
  const looksAll = !fewer && same.length > 0
  const forOne = !several.length || !!total || (answered ? saysOne : !looksAll)
  for (const h of heads) if (forOne) h.times = one.get(h.row)!

  let question: Question | null = null
  if (several.length && !total) {
    const eg = fewer ?? same[0] ?? parts.map((x) => ({ ...x, up: all.get(x.h)! })).find((x) => several.includes(x.up)), h = eg?.up ?? several[0]
    const why = fewer ? `Row ${fewer.r.row} says ${plain(fewer.n)} for ${plain(fewer.up.n!)} of "${short(fewer.up.name)}", too few to be for all of them.`
      : looksAll ? `${same.length === 1 ? 'The amount inside goes' : `${same.length} amounts inside go`} evenly into the number of assemblies, as amounts for all of them do.`
        : 'Most systems print how many go into one.'
    question = {
      code: INSIDE, covers: several.map((x) => x.ref), proposed: forOne ? FOR_ONE : FOR_ALL,
      text: `The product takes ${plain(h.n!)}${h.unit ? ` ${h.unit}` : ''} of "${short(h.name)}" (row ${h.row})${eg ? `, and row ${eg.r.row} inside it says ${plain(eg.n)} of "${short(say.called(eg.r).split('\n')[0])}"` : ''}. Is an amount inside an assembly for one of it, or for all of them together?`,
      reason: `${eg ? `"${FOR_ONE}" makes ${plain(eg.n * one.get(eg.h)!)} in the product, and "${FOR_ALL}" makes ${plain(eg.n)}. ` : ''}${why} The answer is kept for every file with these columns.`,
    }
  }

  return {
    forOne,
    /** The assembly a row is, or null. */
    is: (row: number): Made | null => all.get(row) ?? null,
    /** The assembly a row goes straight into, or null. */
    of: (row: number): Made | null => { const h = nest.headOf(row); return h === null ? null : all.get(h)! },
    /** With the lines read: the assemblies something is left in, their prices, and what the person should know. */
    finish(lines: Line[]): { assemblies: Assembly[]; flags: Flag[]; notes: string[]; question: Question | null; amount: number } {
      const flags: Flag[] = [], notes: string[] = []
      const own = new Map<string, Line[]>(), subs = new Map<Made | null, Made[]>()
      for (const l of lines) if (l.fields.into && l.fields.purchase_units !== 0) own.set(String(l.fields.into), [...(own.get(String(l.fields.into)) ?? []), l])
      for (const h of live) subs.set(h.up, [...(subs.get(h.up) ?? []), h])
      const holds = (h: Made): boolean => !!own.get(h.ref)?.length || (subs.get(h) ?? []).some(holds)
      const priced = (h: Made): boolean => (own.get(h.ref) ?? []).some((l) => Number(l.fields.unit_price ?? 0) > 0) || (subs.get(h) ?? []).some(priced)
      const at = (h: Made) => `row ${h.row} (${short(h.name)})`
      const kept = live.filter(holds), empty = live.filter((h) => !holds(h)), bought = new Set<Made>(), off: string[] = []
      let amount = 0
      /** What is counted of an assembly, for all of it: its lines, or its own price where nothing inside it has one. */
      const cost = (h: Made): number => {
        const price = h.price ?? 0
        if (price > 0 && !priced(h)) { bought.add(h); amount += price * h.times; return price * h.times }
        const sum = (own.get(h.ref) ?? []).reduce((a, l) => a + Number(l.fields.unit_price ?? 0) * Number(l.fields.purchase_units ?? 0), 0) + (subs.get(h) ?? []).filter((x) => kept.includes(x)).reduce((a, x) => a + cost(x), 0)
        if (price > 0 && Math.abs(price - sum / h.times) > Math.max(0.011, 0.005 * price)) off.push(`row ${h.row} (${short(h.name)}: ${usd(price)}, its parts ${usd(sum / h.times)})`)
        return sum
      }
      for (const h of subs.get(null) ?? []) if (kept.includes(h)) cost(h)
      if (bought.size) flags.push({ code: 'own_price', text: `no line inside it has a price, so the assembly's own price is counted, once, on ${[...bought].map(at).join(', ')}` })
      if (off.length) flags.push({ code: 'price_left_out', text: `the assembly's own price is not what its parts come to, and the prices of its parts are used: check it, on ${off.join(', ')}` })
      if (empty.length) flags.push({ code: 'empty_assembly', text: `every line inside it was left out, so nothing of it is counted, on ${empty.map(at).join(', ')}` })
      const blank = kept.filter((h) => h.n === null)
      if (blank.length) notes.push(`no amount is given for the assembly itself, so the product takes one of it, on ${blank.length > 30 ? `${blank.length} rows` : blank.map(at).join(', ')}`)
      if (total) notes.push(`"${total}" is "${say.q}" times the assemblies a line is in, so the amounts inside an assembly are for one of it`)
      else if (several.length && answered) notes.push(`the amounts inside an assembly are ${forOne ? 'for one of it' : 'for all of them together'}, as the person said`)
      else if (several.length && say.said) flags.push({ code: NOT_SAID, text: `"${say.said}" does not say whether the amounts inside an assembly are "${FOR_ONE}" or "${FOR_ALL}", so it is asked again` })
      return {
        flags, notes, question, amount,
        assemblies: kept.map((h) => ({ ref: h.ref, name: h.name, ...(h.code ? { code: h.code } : {}), times: h.times, ...(h.unit ? { unit: h.unit } : {}), ...(h.up ? { into: h.up.ref } : {}), ...(bought.has(h) ? { price: h.price! } : {}) })),
      }
    },
  }
}
