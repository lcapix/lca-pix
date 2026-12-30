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
import { amountIn, AN_ASSEMBLY, QTY, type Nesting } from './parts-list'

export const INSIDE = 'inside_amounts', FOR_ONE = 'for one of it', FOR_ALL = 'for all of them'
/** The flag on a reading whose answer said neither: the question is then asked again. */
export const NOT_SAID = 'inside_not_said'

/** A line of the list that is made of the lines inside it. `times` is how many the whole product takes. */
export interface Assembly { ref: string; name: string; code?: string; times: number; unit?: string; into?: string; price?: number; /** Its price is for putting it together, on top of what its parts cost. */ onTop?: boolean; /** What one weighs, in kg, as the list says. */ weighs?: number }
/** The same while the list is read. `left`: it, or one it is inside, is not in this product. */
export interface Made { row: number; ref: string; name: string; code: string; n: number | null; times: number; unit: string | null; price: number | null; left: boolean; up: Made | null }
type Row = Table['rows'][number]
interface Says {
  file: string; q?: string; said?: string | null
  /** Where the system that printed the list gives the amounts as each assembly's own bill has them: how to say so. */
  known?: string
  /** Whether the list says of a line that it is made, and not bought. */
  made: (r: Row) => boolean
  /** What the person said of a row that does not look like the others (odd.ts). */
  decided: Map<number, boolean>
  called: (r: Row) => string; code: (r: Row) => string; amount: (r: Row) => number | null; unit: (r: Row) => string | null
  price: (r: Row, n: number) => number | null; out: (r: Row) => boolean
  /** What one of a line weighs, in kg, where the list says. */
  weighs?: (r: Row) => number | null
  /** Whether what the list gives an assembly as its cost is on top of its parts' (its total is every row added up). */
  onTop?: boolean
}
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b))
const usd = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
const plain = (n: number) => (Math.round(n * 1e6) / 1e6).toLocaleString('en-US', { maximumFractionDigits: 6 })
const short = (s: string) => (s.length > 60 ? `${s.slice(0, 57)}...` : s)
const some = (xs: string[]) => (xs.length > 30 ? `${xs.length} rows` : xs.join(', '))

export function inside(t: Table, nest: Nesting, say: Says) {
  const rowOf = new Map(t.rows.map((r) => [r.row, r])), nameOf = (row: number) => say.called(rowOf.get(row)!).split('\n')[0] || `Row ${row}`
  const straight = new Map<number, Row[]>()
  for (const r of t.rows) { const h = nest.headOf(r.row); if (h !== null) straight.set(h, [...(straight.get(h) ?? []), r]) }

  /**
   * Two sorts of line with others inside them that a list does not settle, each asked of the person (odd.ts). One the
   * product takes none of, while the lines inside it have amounts. And one that is not called an assembly where the others
   * are: a cast cover with its pins listed under it is a part, and counting only the pins would lose the casting. Where
   * such a line is a part, the lines inside it are counted beside it.
   */
  const odd = new Map<number, { part: boolean; why: string }>(), rows = [...nest.heads].filter((h) => !say.out(rowOf.get(h)!)), called = rows.filter((h) => AN_ASSEMBLY.test(nameOf(h)))
  // Not where the system lists only what a thing is made of, nor where the list says the line is made. Nor one that is another
  // line with something done to it: "Laser etched cover" with "Cover" inside it, or with that part's number in its name.
  const words = (s: string) => new Set((s.toLowerCase().match(/\p{L}{3,}/gu) ?? []).filter((w) => !/^rev\p{L}?$/u.test(w)))
  const takesIn = (h: number) => (straight.get(h) ?? []).some((r) => {
    const its = words(nameOf(r.row)), all = words(nameOf(h)), code = (say.code(r) ?? '').toLowerCase()
    return (code.length >= 5 && /\d/.test(code) && nameOf(h).toLowerCase().includes(code)) || (its.size > 0 && all.size > its.size && [...its].every((w) => all.has(w)))
  })
  const mostSay = !say.known && called.length >= 3 && called.length > (2 / 3) * rows.length
  for (const h of rows) {
    const n = say.amount(rowOf.get(h)!), under = (straight.get(h) ?? []).filter((r) => (say.amount(r) ?? 0) > 0)
    const first = under[0] ?? straight.get(h)?.[0], eg = first ? `row ${first.row} (${short(nameOf(first.row))})${(straight.get(h)?.length ?? 0) > 1 ? ' and others are' : ' is'} listed inside it` : ''
    if (n !== null && n <= 0) {
      if (under.length) odd.set(h, { part: (nest.loose ?? []).some((x) => x > h && !t.rows.some((r) => r.row > h && r.row < x && nest.headOf(r.row) !== h && !(nest.loose ?? []).includes(r.row))), why: `the product takes none of it, and ${eg} with an amount. "a part" keeps those lines in the product, and "not a part" leaves them out with it` })
    } else if (mostSay && !AN_ASSEMBLY.test(nameOf(h)) && !say.made(rowOf.get(h)!) && !takesIn(h)) odd.set(h, { part: true, why: `it is not called an assembly as the others are, and ${eg}. "a part" counts it and those lines, and "not a part" counts only those lines` })
  }
  const apart = (row: number) => { const o = odd.get(row); return !!o && (say.decided.get(row) ?? o.part) }
  /** The assembly a row is in, past any line that is a part itself; and how many of all it is in the product takes, where amounts are for one. */
  const headOf = (row: number): number | null => { let h = nest.headOf(row); while (h !== null && apart(h)) h = nest.headOf(h); return h }
  const countOf = (row: number) => { const n = say.amount(rowOf.get(row)!); return n === null || (n <= 0 && apart(row)) ? 1 : n }
  const around = (row: number): number => { const h = nest.headOf(row); return h === null ? 1 : countOf(h) * around(h) }

  const all = new Map<number, Made>()
  const make = (row: number): Made => {
    const had = all.get(row)
    if (had) return had
    const r = rowOf.get(row)!, over = headOf(row), up = over === null ? null : make(over), n = say.amount(r), each = n ?? 1
    const made: Made = { row, ref: `${say.file} row ${row}`, name: nameOf(row), code: say.code(r), n, times: each, unit: say.unit(r), price: say.price(r, each), left: say.out(r) || each <= 0 || !!up?.left, up }
    all.set(row, made)
    return made
  }
  for (const row of nest.heads) if (!apart(row)) make(row)
  const heads = [...all.values()].sort((a, b) => a.row - b.row), live = heads.filter((h) => !h.left)
  const many = [...nest.heads].filter((h) => (all.has(h) ? !all.get(h)!.left : true) && !near(countOf(h), 1)).sort((a, b) => a - b)
  /**
   * What an assembly's own lines weigh, by the amounts beside them, against what one of it weighs: where one of the two readings
   * ties and the other does not, the list has said which its amounts are, and nobody is asked.
   */
  const weighed = new Map<number, boolean>(), linesKg = (h: number): number | null => {
    const kg = (straight.get(h) ?? []).filter((r) => !say.out(r)).map((r) => { const w = say.weighs?.(r) ?? null, n = say.amount(r); return w === null || n === null ? null : n * w }).filter((x): x is number => x !== null)
    return kg.length ? kg.reduce((a, x) => a + x, 0) : null
  }
  for (const h of many) {
    const own = say.weighs?.(rowOf.get(h)!) ?? null, sum = linesKg(h), n = countOf(h)
    if (own === null || sum === null || n <= 0) continue
    const one = Math.abs(sum - own) / own, whole = Math.abs(sum / n - own) / own
    if (Math.min(one, whole) <= 0.05 && Math.max(one, whole) >= 0.2) weighed.set(h, one < whole)
  }
  const several = many.filter((h) => !weighed.has(h))
  const parts = t.rows.filter((r) => !all.has(r.row)).map((r) => ({ r, h: nest.headOf(r.row), n: say.amount(r) })).filter((x): x is { r: Row; h: number; n: number } => { const up = headOf(x.r.row); return x.h !== null && x.n !== null && !(up !== null && all.get(up)!.left) })

  // A second column that is every amount times the assemblies it is in says that the amounts are for one.
  const total = say.q && several.length ? t.headers.find((h) => {
    const low = h.toLowerCase().replace(/[\s_]+/g, ' ')
    if (h === say.q || !/\b(total|extended|ext|overall)\b/.test(low) || !QTY.test(low)) return false
    const both = parts.map((x) => ({ ...x, all: amountIn(x.r.cells[h])?.n ?? null })).filter((x) => x.all !== null)
    return both.some((x) => !near(around(x.r.row), 1)) && both.every((x) => near(x.all!, x.n * around(x.r.row)))
  }) : undefined
  const said = (say.said ?? '').toLowerCase(), saysAll = /\b(all|whole|total|together)\b/.test(said), saysOne = /\b(one|each|per|single)\b/.test(said)
  const answered = saysAll !== saysOne

  // Whole pieces, straight inside an assembly the product takes a whole number of.
  const pieces = parts.filter((x) => !weighed.has(x.h) && Number.isInteger(x.n) && x.n > 0 && !say.unit(x.r) && Number.isInteger(countOf(x.h)) && countOf(x.h) > 1 && !say.unit(rowOf.get(x.h)!))
  const fewer = pieces.find((x) => x.n < countOf(x.h)), same = pieces.filter((x) => x.n % countOf(x.h) === 0)
  // Going evenly into the number of assemblies is a sign of it only where chance would seldom do as much: 90 in each of 5 does too.
  const byChance = same.reduce((a, x) => a / (x.n === countOf(x.h) ? countOf(x.h) ** 2 : countOf(x.h)), 1)
  const looksAll = !fewer && same.length > 0 && byChance < 0.15
  const forOne = !several.length || !!total || !!say.known || (answered ? saysOne : !looksAll)
  /** How many of all a line is in the product takes, going up through each assembly by what its amounts are for. */
  const timesFor = (row: number): number => { const h = nest.headOf(row); return h === null ? 1 : (weighed.get(h) ?? forOne ? countOf(h) : 1) * timesFor(h) }
  for (const h of heads) {
    const n = timesFor(h.row)
    h.times *= n
    if (say.onTop && h.price !== null) h.price /= n
  }

  let question: Question | null = null
  if (several.length && !total && !say.known) {
    const eg = fewer ?? same[0] ?? parts.find((x) => several.includes(x.h)), h = eg?.h ?? several[0], hn = countOf(h), hu = say.unit(rowOf.get(h)!)
    const why = fewer ? `Row ${fewer.r.row} says ${plain(fewer.n)} for ${plain(hn)} of "${short(nameOf(h))}", too few to be for all of them.`
      : looksAll ? `${same.length === 1 ? 'The amount inside goes' : `${same.length} amounts inside go`} evenly into the number of assemblies, as amounts for all of them do.`
        : 'Most systems print how many go into one.'
    question = {
      code: INSIDE, covers: several.map((x) => `${say.file} row ${x}`), proposed: forOne ? FOR_ONE : FOR_ALL,
      text: `The product takes ${plain(hn)}${hu ? ` ${hu}` : ''} of "${short(nameOf(h))}" (row ${h})${eg ? `, and row ${eg.r.row} inside it says ${plain(eg.n)} of "${short(say.called(eg.r).split('\n')[0])}"` : ''}. Is an amount inside an assembly for one of it, or for all of them together?`,
      reason: `${eg ? `"${FOR_ONE}" makes ${plain(eg.n * around(eg.r.row))} in the product, and "${FOR_ALL}" makes ${plain(eg.n)}. ` : ''}${why} The answer is kept for every file with these columns.`,
    }
  }

  return {
    /** Rows the person is asked about, each with the reader's view of it. */
    odd,
    /** How many of a line the product takes for each one its own amount says. */
    timesFor,
    /** The assembly a row is, or null. */
    is: (row: number): Made | null => all.get(row) ?? null,
    /** The assembly a row goes straight into, or null. */
    of: (row: number): Made | null => { const h = headOf(row); return h === null ? null : all.get(h)! },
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
        if (say.onTop) { if (price > 0) { bought.add(h); amount += price * h.times } for (const x of subs.get(h) ?? []) if (kept.includes(x)) cost(x); return 0 }
        if (price > 0 && !priced(h)) { bought.add(h); amount += price * h.times; return price * h.times }
        const sum = (own.get(h.ref) ?? []).reduce((a, l) => a + Number(l.fields.unit_price ?? 0) * Number(l.fields.purchase_units ?? 0), 0) + (subs.get(h) ?? []).filter((x) => kept.includes(x)).reduce((a, x) => a + cost(x), 0)
        if (price > 0 && Math.abs(price - sum / h.times) > Math.max(0.011, 0.005 * price)) off.push(`row ${h.row} (${short(h.name)}: ${usd(price)}, its parts ${usd(sum / h.times)})`)
        return sum
      }
      for (const h of subs.get(null) ?? []) if (kept.includes(h)) cost(h)
      if (bought.size && say.onTop) notes.push(`the list's total is every row added up, so what it gives ${bought.size} assembl${bought.size === 1 ? 'y' : 'ies'} is the cost of putting ${bought.size === 1 ? 'it' : 'each'} together, on top of its parts, and is counted`)
      else if (bought.size) flags.push({ code: 'own_price', text: `no line inside it has a price, so the assembly's own price is counted, once, on ${[...bought].map(at).join(', ')}` })
      if (off.length) flags.push({ code: 'price_left_out', text: `the assembly's own price is not what its parts come to, and the prices of its parts are used: check it, on ${off.join(', ')}` })
      if (empty.length) flags.push({ code: 'empty_assembly', text: `every line inside it was left out, so nothing of it is counted, on ${empty.map(at).join(', ')}` })
      const by = (one: boolean) => [...weighed].filter(([, x]) => x === one).map(([h]) => `row ${h} (${short(nameOf(h))}, ${plain(countOf(h))} of it)`)
      if (by(true).length) notes.push(`the lines inside weigh what one of it weighs, so their amounts are for one, on ${some(by(true))}`)
      if (by(false).length) notes.push(`the lines inside weigh what all of it weighs, so their amounts are for all of them together, on ${some(by(false))}`)
      // An assembly that says what it weighs, and lines that come to something else: a line is missing, or a weight is wrong.
      const kgOff = kept.flatMap((h) => { const own = say.weighs?.(rowOf.get(h.row)!) ?? null, sum = linesKg(h.row), n = weighed.get(h.row) ?? forOne ? 1 : countOf(h.row); return own === null || sum === null || Math.abs(sum / n - own) <= 0.05 * own ? [] : [{ h, own, sum: sum / n }] }).sort((a, b) => Math.abs(b.sum - b.own) - Math.abs(a.sum - a.own))
      const kgSaid = (x: typeof kgOff[number]) => `row ${x.h.row} (${short(x.h.name)}: ${plain(Number(x.own.toPrecision(4)))} kg, its lines ${plain(Number(x.sum.toPrecision(4)))} kg)`
      if (kgOff.length) flags.push({ code: 'weight_apart', text: `an assembly's own weight is not what its lines come to, and the lines are used: check ${kgOff.length > 1 ? `these ${kgOff.length}` : 'it'}, on ${kgOff.slice(0, 10).map(kgSaid).join(', ')}${kgOff.length > 10 ? ` and ${kgOff.length - 10} more with less between them` : ''}` })
      const blank = kept.filter((h) => h.n === null)
      if (blank.length) notes.push(`no amount is given for the assembly itself, so the product takes one of it, on ${some(blank.map(at))}`)
      const lonely = kept.filter((h) => AN_ASSEMBLY.test(h.name) && straight.get(h.row)?.length === 1)
      if (lonely.length) flags.push({ code: 'one_inside', text: `called an assembly with only one line inside it, so the rest of it may be on another list: check it, on ${some(lonely.map(at))}` })
      const loose = (nest.loose ?? []).filter((x) => say.called(rowOf.get(x)!))
      if (loose.length) flags.push({ code: 'no_level_above', text: `at a level with nothing one level up above it, so counted as a part of the product itself: check where it goes, on ${some(loose.map((x) => `row ${x} (${short(nameOf(x))})`))}` })
      if (nest.two?.length) notes.push(`two levels are given, and the first is used, on ${some(nest.two.map((x) => `row ${x} (${short(nameOf(x))})`))}`)
      if (total) notes.push(`"${total}" is "${say.q}" times the assemblies a line is in, so the amounts inside an assembly are for one of it`)
      else if (several.length && say.known) notes.push(`the amounts inside an assembly are for one of it, as its own bill has them ${say.known}. The export does not say where a bill makes several at once, so check any assembly that is made in batches`)
      else if (several.length && answered) notes.push(`the amounts inside an assembly are ${forOne ? 'for one of it' : 'for all of them together'}, as the person said`)
      else if (several.length && say.said) flags.push({ code: NOT_SAID, text: `"${say.said}" does not say whether the amounts inside an assembly are "${FOR_ONE}" or "${FOR_ALL}", so it is asked again` })
      return {
        flags, notes, question, amount,
        assemblies: kept.map((h) => ({ ref: h.ref, name: h.name, ...(h.code ? { code: h.code } : {}), times: h.times, ...(h.unit ? { unit: h.unit } : {}), ...(h.up ? { into: h.up.ref } : {}), ...(bought.has(h) ? { price: h.price!, ...(say.onTop ? { onTop: true } : {}) } : {}), ...((w) => (w ? { weighs: w } : {}))(say.weighs?.(rowOf.get(h.row)!)) })),
      }
    },
  }
}
