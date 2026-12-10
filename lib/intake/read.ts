/**
 * Layers 4 and 6 of the intake: values read by fixed rules from a table whose
 * kind and roles are known, and the checks a reading must pass. Questions are
 * grouped: one question covers every row it asks about. Nothing is read
 * without its row; a line counts only when its quantity, amount or time was.
 */
import { serviceOf, type Proposal, ITAC_PRODUCTION_UNITS } from './rules'
import { toNumber, type Table } from './table'

export interface Line {
  /** Where the line is: "parts_list.csv row 5", "ASSESS!P22871", "InvoiceLine 2". */
  ref: string
  fields: Record<string, string | number>
}
export interface Question {
  code: string
  text: string
  /** The refs of the lines or values the answer settles. */
  covers: string[]
  proposed: string
  reason: string
  /** A proposed answer for each covered ref, shown to the person; never taken without their answer. */
  proposals?: Record<string, { value: string; reason: string }>
}
export interface Flag {
  code: string
  text: string
}
/**
 * A value a document reader could not read and names in a question (step C2.8): what the local model may propose a
 * printed string for. The proposal goes in that question, under `cover`; the value itself stays unread.
 */
export interface OpenValue {
  /** The key the reader would have put it under (`issue_date`, `gwp_a1a3_kg`, `cas:2082-81-7`). */
  key: string
  type: 'code' | 'standard' | 'date' | 'validity' | 'unit' | 'gwp' | 'weight'
  /** The cover of the question that names it. */
  cover: string
  /** For a weight: the ingredient's CAS number. */
  cas?: string
}
export interface Read {
  lines: Line[]
  totals: Record<string, number>
  values: Record<string, string | number>
  questions: Question[]
  flags: Flag[]
  /** Values not read that a question names (documents only): where a proposal may be shown. */
  open?: OpenValue[]
  /**
   * Where each value (and each total, as `total:<name>`) was read: page and label, row and column. Documents
   * (stage C2) give one for every value; a value without one is a number without a source.
   */
  refs?: Record<string, string>
  /** What the reader did that needs no answer but should be seen (a scan's split amount joined, say). */
  notes?: string[]
}

type Roles = Record<string, Proposal<string>>
const column = (roles: Roles, role: string) => Object.entries(roles).find(([, p]) => p.value === role)?.[0]
const cents = (x: number) => Math.round(x * 100) / 100
const empty = (): Read => ({ lines: [], totals: {}, values: {}, questions: [], flags: [] })

/** A pack size named in a line's text: "(25 Pack)", "2pack", "-25-pack/". */
export function packSize(...texts: string[]): number | null {
  const m = /(\d+)\s*[- ]?\s*pack\b/i.exec(texts.join(' '))
  return m ? Number(m[1]) : null
}

/** A parts list: one line per part, optionally grouped into assemblies with a multiplier. */
export function readPartsList(t: Table, roles: Roles, file: string): Read {
  const out = empty()
  const q = column(roles, 'quantity'), m = column(roles, 'group_multiplier'), p = column(roles, 'unit_price')
  const g = column(roles, 'group'), part = column(roles, 'part_number') ?? column(roles, 'supplier_part_number')
  const texts = ['name', 'description', 'url'].map((r) => column(roles, r)).filter(Boolean) as string[]
  // No quantity column but a reference-designator one (C2.10, JLCPCB's layout, held-out batch 6): one part for each
  // designator in the cell. A quantity column, when there is one, is always the count.
  const d = q ? undefined : column(roles, 'reference_designators')
  const designators = (cell: string | undefined) => (cell ?? '').split(/[\s,;]+/).filter((x) => x !== '' && x !== '~')
  let byDesignator = 0
  let units = 0, amount = 0
  const groups = new Set<string>()
  const packs: Array<{ ref: string; size: number }> = []
  // C2.12: a row with no quantity whose first cell is a title in capitals and whose other cells hold only numbers (a
  // subtotal) starts a section (ERGOS's MECHANICAL, ELECTRICAL); a title row of one cell is taken by the table already.
  const first = t.headers[0]
  let current: string | undefined
  let lastSection: string | undefined
  const lengths: string[] = []
  for (const r of t.rows) {
    if (r.section !== lastSection) { lastSection = r.section; current = r.section }
    const counted = d ? designators(r.cells[d]).length : 0
    const qty = q ? toNumber(r.cells[q]) : counted > 0 ? counted : null
    if (qty === null) {
      const head = (r.cells[first] ?? '').trim()
      const rest = t.headers.slice(1).map((h) => (r.cells[h] ?? '').trim()).filter(Boolean)
      if (/^[A-Z][A-Z0-9 &/-]{2,}$/.test(head) && /[A-Z]{3}/.test(head) && rest.every((v) => toNumber(v) !== null)) current = head
      continue
    }
    if (d) byDesignator++
    // C2.12: a name ending in a unit on its own ("2020 Aluminum extrusion mm", not "M3 bolt 8mm") gives the quantity a
    // length: kept with its unit, never counted as parts (the contact printer, held-out batch 5).
    const nameCol = column(roles, 'name') ?? column(roles, 'description')
    const lengthUnit = nameCol ? /(?:^|\s)[A-Za-z][\w-]*\s+(mm|cm|metres?|meters?|ft|feet|inch|inches)\s*$/i.exec(r.cells[nameCol] ?? '')?.[1] : undefined
    const mult = m ? toNumber(r.cells[m]) ?? 1 : 1
    const price = p ? toNumber(r.cells[p]) : null
    const ref = `${file} row ${r.row}`
    const line: Line = { ref, fields: { quantity: qty, multiplier: mult, purchase_units: qty * mult } }
    if (lengthUnit) { line.fields.quantity_unit = lengthUnit.toLowerCase(); lengths.push(`${ref} (${qty} ${lengthUnit.toLowerCase()})`) }
    if (part) line.fields.part_number = r.cells[part]
    if (d) line.fields.reference_designators = r.cells[d]
    if (g) { line.fields.group = r.cells[g]; groups.add(r.cells[g]) }
    else if (current) { line.fields.group = current; groups.add(current) }
    if (price !== null) { line.fields.unit_price = price; amount += qty * mult * price }
    for (const c of texts) line.fields[roles[c].value] = r.cells[c]
    if (!lengthUnit) units += qty * mult
    out.lines.push(line)
    const size = packSize(...texts.map((c) => r.cells[c]))
    if (size && size > 1) {
      packs.push({ ref, size })
      line.fields.pack_size = size
    }
  }
  out.totals.units = Math.round(units * 1e6) / 1e6
  if (lengths.length) (out.notes ??= []).push(`${lengths.length} line${lengths.length > 1 ? 's give' : ' gives'} a length, not a count, and ${lengths.length > 1 ? 'are' : 'is'} not counted as parts: ${lengths.join(', ')}`)
  if (byDesignator) (out.notes ??= []).push(`no quantity column: ${byDesignator} line${byDesignator > 1 ? 's' : ''} counted one part for each reference designator in "${d}"`)
  if (p) out.totals.amount = cents(amount)
  if (g || groups.size) out.values.groups = groups.size
  if (packs.length) {
    const sizes = [...new Set(packs.map((x) => x.size))].sort((a, b) => a - b)
    out.questions.push({
      code: 'pack',
      text: `${packs.length} lines are sold in packs (their names say ${sizes.join(', ')} per pack). Does "${q}" count packs or pieces on those lines?`,
      covers: packs.map((x) => x.ref),
      proposed: 'packs',
      reason: 'the price column holds one price per line and these lines name a pack, so the price, and so the quantity, is per pack',
    })
  }
  return out
}

/** A distributor's order: what was bought, per order; asked whether it is for one product or more. */
export function readOrder(t: Table, roles: Roles, file: string): Read {
  const out = readPartsList(t, roles, file)
  const p = column(roles, 'unit_price'), e = column(roles, 'extended_price'), q = column(roles, 'quantity')
  if (e) {
    let sum = 0
    const untied: string[] = []
    for (const r of t.rows) {
      const ext = toNumber(r.cells[e]), qty = q ? toNumber(r.cells[q]) : null, price = p ? toNumber(r.cells[p]) : null
      if (ext === null) continue
      sum += ext
      if (qty !== null && price !== null && Math.abs(qty * price - ext) >= 0.005) untied.push(`row ${r.row}`)
    }
    out.totals.amount = cents(sum)
    if (untied.length) out.flags.push({ code: 'totals_do_not_tie', text: `quantity x unit price is not the extended price on ${untied.join(', ')}` })
  }
  if (out.lines.length) {
    out.questions.push({
      code: 'per_order',
      text: `This is a distributor's order: are its quantities for one product, or for the whole order (several products)?`,
      covers: [`${file}: all ${out.lines.length} lines`],
      proposed: 'the whole order',
      reason: 'an order counts what was bought, which can be for several products or include spares',
    })
  }
  return out
}

/** Odoo's BOM export: a BOM's first line sits on its header row; the rest follow with the BOM columns blank. */
export function readOdooBoms(t: Table, roles: Roles, file: string): Read {
  const out = empty()
  const prod = column(roles, 'product')!, base = column(roles, 'product_quantity'), comp = column(roles, 'name')
  const qty = column(roles, 'quantity'), op = column(roles, 'operation'), refCol = column(roles, 'reference')
  // Odoo's "BoM Type" (Manufacture this product, Kit, Subcontracting), kept on each line as printed: a kit is sold as a
  // set of parts and not made here (the plant map reads it, lib/agent/names.ts).
  const typeCol = column(roles, 'bom_type')
  // MOD-2: Odoo's BOM export has two unit columns, the BOM's own ("Unit/Unit Name": what its quantity makes) and each
  // line's ("BoM Lines/Unit/Unit Name"). A line takes its own; the BOM's is its batch unit (per L, per kg, per piece).
  // A sheet kept by hand with one unit column gives the lines' unit, as before.
  const units = Object.entries(roles).filter(([, p]) => p.value === 'unit').map(([h]) => h)
  const unit = units.find((h) => /^bom lines\//i.test(h.trim())) ?? (units.length === 1 ? units[0] : units[units.length - 1])
  // The column rules name the BOM's own unit 'product_unit' on an Odoo export (lib/intake/rules.ts); a sheet whose two
  // unit columns are both 'unit' gives the BOM's as the one that is not the lines'.
  const baseUnit = column(roles, 'product_unit') ?? (units.length > 1 ? units.find((h) => h !== unit) : undefined)
  const boms: Array<{ product: string; reference: string; ref: string; base: string; baseUnit: string; type: string; lines: Array<{ ref: string; component: string; op: string }> }> = []
  const noQuantity: string[] = []
  for (const r of t.rows) {
    // Odoo writes the product on a BOM's first row only; a sheet kept by hand repeats it on every row. A row that names
    // the product of the BOM above (and no other BOM reference) is one more line of it, not a second BOM.
    const last = boms[boms.length - 1]
    const reference = refCol ? r.cells[refCol] : ''
    if (r.cells[prod] && !(last && last.product === r.cells[prod] && (!reference || reference === last.reference))) {
      boms.push({ product: r.cells[prod], reference, ref: `${file} row ${r.row}`, base: base ? r.cells[base] || '1' : '1', baseUnit: baseUnit ? r.cells[baseUnit] ?? '' : '', type: typeCol ? (r.cells[typeCol] ?? '').trim() : '', lines: [] })
    }
    const bom = boms[boms.length - 1]
    const q = qty ? toNumber(r.cells[qty]) : null
    if (!bom || !comp || !r.cells[comp]) continue
    const ref = `${file} row ${r.row}`
    // A component whose quantity is not a number (a formulation's "adjust", a blank) is kept with no quantity and named,
    // never dropped: its cost and carbon are not counted, and every answer says so.
    if (q === null) noQuantity.push(`${ref}: ${r.cells[comp]}${qty && r.cells[qty] ? ` ("${r.cells[qty]}")` : ''}`)
    bom.lines.push({ ref, component: r.cells[comp], op: op ? r.cells[op] : '' })
    out.lines.push({ ref, fields: { product: bom.product, bom: bom.ref, component: r.cells[comp], ...(q !== null ? { quantity: q } : {}), base: bom.base, ...(bom.baseUnit ? { base_unit: bom.baseUnit } : {}), operation: op ? r.cells[op] : '', ...(unit && r.cells[unit] ? { unit: r.cells[unit] } : {}), ...(bom.type ? { bom_type: bom.type } : {}) } })
  }
  if (noQuantity.length) out.flags.push({ code: 'no_quantity', text: `no quantity stated, so not counted: ${noQuantity.join('; ')}` })
  out.values.boms = boms.length
  // Two BOMs for one product: only one can be in force on a date.
  const twice = [...new Set(boms.map((b) => b.product))].filter((p) => boms.filter((b) => b.product === p).length > 1)
  if (twice.length) {
    out.questions.push({
      code: 'bom_version',
      text: `${twice.join(', ')} ${twice.length > 1 ? 'have' : 'has'} more than one BOM. Which one is in force, and from when?`,
      covers: boms.filter((b) => twice.includes(b.product)).map((b) => b.ref),
      proposed: 'the first',
      reason: 'a product is made by one recipe at a time; the others are older or alternative versions',
    })
  }
  // Levels: a component that has its own BOM opens one more level.
  const made = new Set(boms.map((b) => b.product))
  const depth = (product: string, seen: string[]): number => {
    if (seen.includes(product)) return 0
    const kids = boms.filter((b) => b.product === product).flatMap((b) => b.lines.map((l) => l.component))
    return 1 + Math.max(0, ...kids.map((k) => (made.has(k) ? depth(k, [...seen, product]) : 1)))
  }
  out.values.levels = Math.max(...boms.map((b) => depth(b.product, [])))
  // Lines that name no operation, on a BOM whose other lines do: consumed where?
  const unnamed = boms.flatMap((b) => (b.lines.some((l) => l.op) ? b.lines.filter((l) => !l.op).map((l) => ({ b, l })) : []))
  if (unnamed.length) {
    out.questions.push({
      code: 'allocate',
      text: `${unnamed.map(({ b, l }) => `${l.component} (${b.product})`).join(', ')} name no operation while other lines of the same BOM do. Consume them at the item's first operation?`,
      covers: unnamed.map(({ l }) => l.ref),
      proposed: 'the first operation',
      reason: 'ERPs consume a component no operation claims at the first operation',
    })
  }
  return out
}

export function readOperations(t: Table, roles: Roles, file: string): Read {
  const out = empty()
  const prod = column(roles, 'product'), seq = column(roles, 'sequence'), op = column(roles, 'operation')
  const wc = column(roles, 'work_centre'), min = column(roles, 'minutes'), dep = column(roles, 'depends_on')
  let minutes = 0
  const items = new Set<string>()
  for (const r of t.rows) {
    const m = min ? toNumber(r.cells[min]) : null
    if (!op || !r.cells[op] || m === null) continue
    minutes += m
    if (prod) items.add(r.cells[prod])
    out.lines.push({ ref: `${file} row ${r.row}`, fields: {
      operation: r.cells[op], minutes: m, ...(prod ? { product: r.cells[prod] } : {}), ...(seq ? { sequence: toNumber(r.cells[seq]) ?? 0 } : {}),
      ...(wc ? { work_centre: r.cells[wc] } : {}), ...(dep && r.cells[dep] ? { depends_on: r.cells[dep] } : {}),
    } })
  }
  out.totals.minutes = minutes
  if (prod) out.values.items = items.size
  return out
}

export function readWorkCentres(t: Table, roles: Roles, file: string): Read {
  const out = empty()
  const wc = column(roles, 'work_centre'), rate = column(roles, 'rate_per_hour')
  for (const r of t.rows) {
    const v = rate ? toNumber(r.cells[rate]) : null
    if (!wc || !r.cells[wc] || v === null) continue
    out.lines.push({ ref: `${file} row ${r.row}`, fields: { work_centre: r.cells[wc], rate_per_hour: v } })
    out.values[`rate:${r.cells[wc]}`] = v
  }
  return out
}

export function readItems(t: Table, roles: Roles, file: string): Read {
  const out = empty()
  const name = column(roles, 'name'), cost = column(roles, 'unit_cost'), w = column(roles, 'weight_kg')
  const code = column(roles, 'part_number'), unit = column(roles, 'unit')
  const weights: number[] = []
  for (const r of t.rows) {
    const c = cost ? toNumber(r.cells[cost]) : null
    if (!name || !r.cells[name] || c === null) continue
    const kg = w ? toNumber(r.cells[w]) : null
    if (kg !== null) weights.push(kg)
    out.lines.push({ ref: `${file} row ${r.row}`, fields: { name: r.cells[name], unit_cost: c, ...(kg !== null ? { weight_kg: kg } : {}), ...(code ? { part_number: r.cells[code] } : {}), ...(unit ? { unit: r.cells[unit] } : {}) } })
  }
  // Layer 6: a weight of 0 or 0.01 kg on most items is a placeholder, not a measurement.
  const tiny = weights.filter((x) => x <= 0.01).length
  if (weights.length && tiny / weights.length > 0.5) {
    out.flags.push({ code: 'implausible_weights', text: `${tiny} of ${weights.length} items weigh 0 or 0.01 kg: placeholders, not weights; mass and carbon cannot come from them` })
  }
  return out
}

export function readOrders(t: Table, roles: Roles, file: string): Read {
  const out = empty()
  const q = column(roles, 'quantity'), st = column(roles, 'state'), prod = column(roles, 'product'), ref = column(roles, 'reference'), start = column(roles, 'start')
  let units = 0, done = 0
  for (const r of t.rows) {
    const v = q ? toNumber(r.cells[q]) : null
    if (v === null) continue
    units += v
    if (st && r.cells[st].toLowerCase() === 'done') done++
    out.lines.push({ ref: `${file} row ${r.row}`, fields: { quantity: v, ...(prod ? { product: r.cells[prod] } : {}), ...(st ? { state: r.cells[st] } : {}), ...(ref ? { reference: r.cells[ref] } : {}), ...(start && r.cells[start] ? { start: r.cells[start] } : {}) } })
  }
  out.totals.units = units
  if (st) out.values.done = done
  return out
}

/**
 * A production log (LNK-2): each row what was made, how much, in what unit, and when; a row that gives a year and no
 * dates totals that calendar year (1 January to 31 December), and the file says so. A unit that is a bare number is a
 * code the file does not explain (ITAC's production level units): kept as the code, never turned into a guessed unit. A
 * row with no unit keeps none, and per-unit figures for it are not worked out.
 */
export function readProduction(t: Table, roles: Roles, file: string): Read {
  const out = empty()
  const col = (r: string) => column(roles, r)
  const prod = col('product'), qty = col('quantity'), unit = col('unit'), year = col('year'), start = col('start'), end = col('end'), hours = col('hours'), place = col('place')
  const { day } = dayReader([start, end].filter(Boolean).flatMap((c) => t.rows.map((r) => r.cells[c!])))
  const yearOnly = new Set<string>(), coded: string[] = [], decoded: string[] = [], missing: string[] = []
  let units = 0
  for (const r of t.rows) {
    const q = qty ? toNumber(r.cells[qty]) : null
    const name = prod ? String(r.cells[prod] ?? '').trim() : ''
    if (q === null || !name) continue
    const ref = `${file} row ${r.row}`
    let from = start ? day(r.cells[start]) : null, to = end ? day(r.cells[end]) : null
    const y = year ? /^(19|20)\d{2}$/.exec(String(r.cells[year] ?? '').trim())?.[0] ?? null : null
    const fromYear = !!y && !from
    if (fromYear) { from = `${y}-01-01`; to = `${y}-12-31`; yearOnly.add(y!) }
    const said = unit ? String(r.cells[unit] ?? '').trim() : ''
    // A bare number is a code; the header says whose ("Production level units (ITAC code)"). ITAC's codes are decoded
    // (ITAC_PRODUCTION_UNITS); any other code, or an ITAC code not in the table, is shown as the code.
    const code = /^\d+$/.test(said) ? said : null
    const itac = code && unit && /\bitac\b/i.test(unit) ? ITAC_PRODUCTION_UNITS[code] ?? null : null
    if (code && itac) decoded.push(`${name}: code ${code} is ${itac.unit}${itac.note ? `; ${itac.note}` : ''}`)
    else if (code) coded.push(`${name}: ${code}`)
    if (!said) missing.push(name)
    const h = hours ? toNumber(r.cells[hours]) : null
    units += q
    out.lines.push({ ref, fields: {
      product: name, quantity: q, ...(said ? { unit: itac ? itac.unit : code ? `code ${code}` : said } : {}), ...(code ? { unit_code: code } : {}),
      ...(from ? { period_start: from } : {}), ...(to ? { period_end: to } : {}), ...(fromYear ? { year: y! } : {}),
      ...(h !== null ? { hours: h } : {}), ...(place && r.cells[place] ? { place: r.cells[place] } : {}),
    } })
  }
  if (yearOnly.size) out.flags.push({ code: 'year_no_dates', text: `The file gives ${[...yearOnly].sort().join(' and ')} and no dates: each row is counted as made over that calendar year, 1 January to 31 December.` })
  if (decoded.length) out.flags.push({ code: 'unit_decoded', text: `The unit is ITAC's production units code, decoded from DOE's IAC records (${decoded.slice(0, 3).join('; ')}).` })
  if (coded.length) out.flags.push({ code: 'unit_code', text: `The unit is a code the file does not explain (${coded.slice(0, 3).join('; ')}): it is shown as the code, never as a guessed unit.` })
  if (missing.length) out.flags.push({ code: 'unit_missing', text: `No unit for what was made (${missing.slice(0, 3).join('; ')}): per-unit figures for it are not worked out.` })
  out.values.production_log = 'yes'
  out.values.products = new Set(out.lines.map((l) => String(l.fields.product))).size
  out.totals.units = units
  return out
}

/** Odoo's work-centre time tracking: each stretch of time a centre logged, productive or lost, in minutes. */
export function readTimeLogs(t: Table, roles: Roles, file: string): Read {
  const out = empty()
  const wc = column(roles, 'work_centre'), mins = column(roles, 'minutes'), loss = column(roles, 'loss'), cat = column(roles, 'loss_category')
  const start = column(roles, 'start'), end = column(roles, 'end'), wo = column(roles, 'work_order')
  let total = 0
  for (const r of t.rows) {
    const m = mins ? toNumber(r.cells[mins]) : null
    if (!wc || !r.cells[wc] || m === null) continue
    total += m
    const category = cat ? r.cells[cat] : ''
    out.lines.push({ ref: `${file} row ${r.row}`, fields: {
      work_centre: r.cells[wc], minutes: m, ...(loss ? { loss: r.cells[loss] } : {}), ...(category ? { category } : {}),
      ...(start && r.cells[start] ? { start: r.cells[start] } : {}), ...(end && r.cells[end] ? { end: r.cells[end] } : {}), ...(wo && r.cells[wo] ? { work_order: r.cells[wo] } : {}),
    } })
    if (category.toLowerCase() === 'productive') out.values[`productive_minutes:${r.cells[wc]}`] = Number(out.values[`productive_minutes:${r.cells[wc]}`] ?? 0) + m
  }
  out.totals.minutes = total
  return out
}

/** A day as YYYY-MM-DD from ISO text (2024-01-23T00:00:00.000) or a slashed date whose order the column settles. */
function dayReader(values: string[]): { day: (v: string) => string | null; ambiguous: boolean } {
  const slashed = values.map((v) => /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(v.trim())).filter(Boolean) as RegExpExecArray[]
  // A column of slashed dates is month first or day first: the one whose first or second part goes past 12 says which.
  const dayFirst = slashed.some((m) => Number(m[1]) > 12), monthFirst = slashed.some((m) => Number(m[2]) > 12)
  const ambiguous = slashed.length > 0 && dayFirst === monthFirst
  const day = (v: string): string | null => {
    const t = v.trim()
    const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(t)
    if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`
    const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(t)
    if (!m || ambiguous) return null
    const [d, mo] = dayFirst ? [m[1], m[2]] : [m[2], m[1]]
    const y = m[3].length === 2 ? `20${m[3]}` : m[3]
    return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`
  }
  return { day, ambiguous }
}

/** A quantity's unit from its column header when no column states it (consumption_kwh, Usage (therms)). */
function unitFromHeader(h: string | undefined): string | null {
  const w = String(h ?? '').toLowerCase()
  if (/kwh/.test(w)) return 'kWh'
  if (/mmbtu/.test(w)) return 'MMBtu'
  if (/therm/.test(w)) return 'therm'
  if (/\bccf\b/.test(w)) return 'ccf'
  if (/\bmcf\b/.test(w)) return 'Mcf'
  if (/\bm3\b|cubic met/.test(w)) return 'm3'
  if (/gallon|\bgal\b/.test(w)) return 'gal'
  return null
}

/**
 * A log of bills (Excel fix 2): one bill a row, its date (the bill date, else the end of its service period), service
 * period, quantity and unit, and its charges (energy, demand, other, or a total). Posted as one bill a row once the person
 * names the meter (POST /files/:id/post). A row whose charges do not add up to its total, or whose date cannot be read, is
 * flagged; nothing is guessed.
 */
export function readBillLog(t: Table, roles: Roles, file: string): Read {
  const out = empty()
  const col = (r: string) => column(roles, r)
  const start = col('period_start'), end = col('period_end'), date = col('bill_date'), num = col('bill_number'), vendor = col('vendor'), meter = col('meter_number')
  const qty = col('quantity'), unit = col('unit'), kw = col('demand_kw'), eAmt = col('energy_amount'), dAmt = col('demand_amount'), oAmt = col('other_amount'), total = col('amount'), est = col('estimated')
  const service = col('service'), yearCol = col('year')
  const dates = [start, end, date].filter(Boolean).flatMap((c) => t.rows.map((r) => r.cells[c!]))
  const { day, ambiguous } = dayReader(dates)
  if (ambiguous) out.flags.push({ code: 'dates_ambiguous', text: 'every slashed date reads both ways (month first or day first): give the dates as YYYY-MM-DD, or say which' })
  const headerUnit = unitFromHeader(qty)
  let quantity = 0, amount = 0
  const unpaired: string[] = [], undated: string[] = [], unknown: string[] = [], yearOnly = new Set<string>()
  const services = new Set<string>()
  for (const r of t.rows) {
    const q = qty ? toNumber(r.cells[qty]) : null
    const parts = { energy: eAmt ? toNumber(r.cells[eAmt]) : null, demand: dAmt ? toNumber(r.cells[dAmt]) : null, other: oAmt ? toNumber(r.cells[oAmt]) : null }
    const stated = total ? toNumber(r.cells[total]) : null
    const sum = [parts.energy, parts.demand, parts.other].some((x) => x !== null) ? Math.round(((parts.energy ?? 0) + (parts.demand ?? 0) + (parts.other ?? 0)) * 100) / 100 : null
    const a = stated ?? sum
    if (q === null && a === null) continue
    const ref = `${file} row ${r.row}`
    let periodStart = start ? day(r.cells[start]) : null, periodEnd = end ? day(r.cells[end]) : null
    let billDate = (date ? day(r.cells[date]) : null) ?? periodEnd
    // A row that gives a year and no dates (an ITAC record's fiscal year totals): counted over that calendar year, 1
    // January to 31 December, dated its last day, and the file says so (never a date the record does not state).
    const y = yearCol ? /^(19|20)\d{2}$/.exec(String(r.cells[yearCol] ?? '').trim())?.[0] ?? null : null
    const fromYear = !!y && !billDate && !periodStart
    if (fromYear) { periodStart = `${y}-01-01`; periodEnd = `${y}-12-31`; billDate = periodEnd; yearOnly.add(y!) }
    const said = service ? String(r.cells[service] ?? '').trim() : ''
    const svc = said ? serviceOf(said) : null
    if (service && !svc) unknown.push(`${ref}: "${said}"`)
    if (svc) services.add(svc.said)
    if (!billDate) undated.push(ref)
    if (stated !== null && sum !== null && Math.abs(stated - sum) > 0.01) unpaired.push(`${ref}: ${sum} against ${stated}`)
    const u = (unit && r.cells[unit]) || headerUnit
    const demandKw = kw ? toNumber(r.cells[kw]) : null
    if (q !== null) quantity += q
    if (a !== null) amount += a
    out.lines.push({ ref, fields: {
      ...(billDate ? { bill_date: billDate } : {}), ...(periodStart && periodEnd ? { period_start: periodStart, period_end: periodEnd } : {}),
      ...(num && r.cells[num] ? { bill_number: r.cells[num] } : {}), ...(vendor && r.cells[vendor] ? { vendor: r.cells[vendor] } : {}),
      ...(meter && r.cells[meter] ? { meter_number: r.cells[meter] } : {}),
      ...(svc ? { service_kind: svc.service_kind, charge: svc.charge, service_said: said } : {}), ...(fromYear ? { year: y! } : {}),
      ...(q !== null ? { quantity: q } : {}), ...(u ? { unit: u } : {}),
      ...(demandKw !== null ? { demand_kw: demandKw } : {}),
      ...(parts.energy !== null ? { energy_amount: parts.energy } : {}), ...(parts.demand !== null ? { demand_amount: parts.demand } : {}),
      ...(parts.other !== null ? { other_amount: parts.other } : {}), ...(a !== null ? { amount: a } : {}),
      ...(est ? { estimated: /^(y|yes|true|1|e|estimated)$/i.test(r.cells[est].trim()) ? 'yes' : 'no' } : {}),
    } })
  }
  if (unpaired.length) out.flags.push({ code: 'charges_do_not_add_up', text: `${unpaired.length} bill(s) whose charges do not add up to the total: ${unpaired.slice(0, 5).join('; ')}` })
  if (undated.length) out.flags.push({ code: 'undated', text: `${undated.length} bill(s) with no date read: ${undated.slice(0, 5).join('; ')}` })
  if (unknown.length) out.flags.push({ code: 'service_unknown', text: `${unknown.length} row(s) whose service no rule knows, not posted: ${unknown.slice(0, 5).join('; ')}` })
  if (yearOnly.size) out.flags.push({ code: 'year_no_dates', text: `The file gives ${[...yearOnly].sort().join(' and ')} and no dates: each row is counted over that calendar year, 1 January to 31 December, as the year's total.` })
  if (services.size) out.values.services = [...services].join(', ')
  out.values.bill_log = 'yes'
  out.values.bills = out.lines.length
  if (headerUnit || unit) out.values.unit = headerUnit ?? 'per row'
  out.totals.quantity = Math.round(quantity * 1000) / 1000
  out.totals.amount = Math.round(amount * 100) / 100
  return out
}

/**
 * Doc 14 item 3: a purchases ledger, read only (D-8): one line a supplier bill line, with who it was bought from, the
 * account and item, the quantity, unit and rate when the line gives them, and its amount. Totals by account and by
 * item (an item's quantity in its unit, when its lines all give the same unit). A total row is checked against the
 * lines, never a line; a line whose quantity x rate is not its amount is flagged, never changed. Nothing is posted from
 * it: the profit and loss counts these dollars (Pools place them), so posting it would count them twice.
 */
export function readPurchases(t: Table, roles: Roles, file: string): Read {
  const out = empty()
  const col = (r: string) => column(roles, r)
  const c = { date: col('date'), num: col('bill_number'), vendor: col('vendor'), acct: col('account'), acctName: col('account_name'), item: col('item'), desc: col('description'), qty: col('quantity'), unit: col('unit'), rate: col('unit_price'), amount: col('amount') }
  const text = (h: string | undefined, r: Table['rows'][number]) => (h ? String(r.cells[h] ?? '').trim() : '')
  const { day, ambiguous } = dayReader(c.date ? t.rows.map((r) => r.cells[c.date!]) : [])
  if (ambiguous) out.flags.push({ code: 'dates_ambiguous', text: 'every slashed date reads both ways (month first or day first): give the dates as YYYY-MM-DD, or say which' })
  let total = 0
  const byAccount = new Map<string, number>()
  const byItem = new Map<string, { qty: number; units: Set<string>; unstated: number }>()
  const bills = new Set<string>(), vendors = new Set<string>()
  const stated: Array<{ amount: number; row: number }> = []
  const offRate: string[] = [], undated: string[] = [], bare: string[] = []
  let from = '', to = ''
  for (const r of t.rows) {
    const amount = c.amount ? toNumber(r.cells[c.amount]) : null
    if (amount === null) continue
    const vendor = text(c.vendor, r), item = text(c.item, r), acct = text(c.acct, r), num = text(c.num, r)
    // A total row says so in one of the naming columns (never the description: "Total station rental" is a line).
    if ([vendor, item, acct, num, text(c.date, r)].some((v) => /^(grand )?total\b/i.test(v))) { stated.push({ amount, row: r.row }); continue }
    const ref = `${file} row ${r.row}`
    if (!vendor && !item && !acct) bare.push(ref)
    const d = c.date ? day(text(c.date, r)) : null
    if (c.date && !d) undated.push(ref)
    if (d && (!from || d < from)) from = d
    if (d && (!to || d > to)) to = d
    const qty = c.qty ? toNumber(r.cells[c.qty]) : null, rate = c.rate ? toNumber(r.cells[c.rate]) : null
    const unit = text(c.unit, r)
    if (qty !== null && rate !== null && Math.abs(cents(qty * rate) - amount) > 0.005) offRate.push(`${ref}: ${qty} x ${rate} is ${cents(qty * rate).toFixed(2)}, the line says ${amount.toFixed(2)}`)
    total += amount
    if (acct) byAccount.set(acct, (byAccount.get(acct) ?? 0) + amount)
    if (item) {
      const it = byItem.get(item) ?? { qty: 0, units: new Set<string>(), unstated: 0 }
      if (qty !== null) { it.qty += qty; if (unit) it.units.add(unit) } else it.unstated++
      byItem.set(item, it)
    }
    if (vendor) vendors.add(vendor)
    if (num) bills.add(`${vendor}|${num}`)
    out.lines.push({ ref, fields: {
      ...(d ? { date: d } : {}), ...(num ? { bill_number: num } : {}), ...(vendor ? { vendor } : {}), ...(acct ? { account: acct } : {}),
      ...(text(c.acctName, r) ? { account_name: text(c.acctName, r) } : {}), ...(item ? { item } : {}), ...(text(c.desc, r) ? { description: text(c.desc, r) } : {}),
      ...(qty !== null ? { quantity: qty } : {}), ...(unit ? { unit } : {}), ...(rate !== null ? { unit_price: rate } : {}), amount,
    } })
  }
  out.totals.amount = cents(total)
  for (const [a, v] of [...byAccount].sort()) out.totals[`account:${a}`] = cents(v)
  const mixed: string[] = []
  for (const [name, it] of byItem) {
    if (it.units.size === 1 && !it.unstated) out.totals[`${[...it.units][0]}:${name}`] = Math.round(it.qty * 1000) / 1000
    else if (it.units.size > 1) mixed.push(`${name} (${[...it.units].join(', ')})`)
  }
  for (const s of stated) if (Math.abs(s.amount - out.totals.amount) > 0.005) out.flags.push({ code: 'total_off', text: `The total row (row ${s.row}) says ${s.amount.toFixed(2)}; the lines come to ${out.totals.amount.toFixed(2)}.` })
  if (offRate.length) out.flags.push({ code: 'totals_do_not_tie', text: `${offRate.length} line(s) whose quantity x rate is not the amount: ${offRate.slice(0, 5).join('; ')}` })
  if (undated.length) out.flags.push({ code: 'undated', text: `${undated.length} line(s) with no date read: ${undated.slice(0, 5).join('; ')}` })
  if (bare.length) out.flags.push({ code: 'not_named', text: `${bare.length} line(s) with an amount and no supplier, account or item: ${bare.slice(0, 5).join('; ')}` })
  if (mixed.length) out.flags.push({ code: 'units_mixed', text: `bought in more than one unit, so no quantity is totalled: ${mixed.slice(0, 5).join('; ')}` })
  out.values.purchases = 'yes'
  if (t.preamble?.some((x) => /^SIMULATED\b/.test(x))) out.values.simulated = 'yes'
  const year = t.preamble?.map((x) => /\b(?:fiscal year|FY|year)\s*(\d{4})\b/i.exec(x)?.[1]).find(Boolean)
  if (year) out.values.year = Number(year)
  if (from) Object.assign(out.values, { period_start: from, period_end: to })
  if (bills.size) out.values.bills = bills.size
  if (vendors.size) out.values.vendors = vendors.size
  if (byAccount.size) out.values.accounts = byAccount.size
  out.notes = [`Read only: ${out.lines.length} purchase lines${byAccount.size ? ` in ${byAccount.size} account${byAccount.size === 1 ? '' : 's'}` : ''}, ${out.totals.amount.toFixed(2)} in all. Nothing is posted from it: the profit and loss counts these dollars, so posting would count them twice.`]
  return out
}

/**
 * Stage 5: an assessment's recommended cuts (DOE ITAC's RECC rows, lib/intake/rules.ts recommendationRoles). One line a
 * cut, every value as the row gives it: its id, ARC code, status, implementation cost (and its capital and other parts),
 * and each resource it saves (code, units conserved, $ saved a year). Nothing is decoded by guess: a resource code the
 * file does not explain stays a code. A cut whose capital and other parts do not add to its cost is flagged, not fixed.
 */
export function readRecommendations(t: Table, roles: Roles, file: string): Read {
  const out = empty()
  const col = (r: string) => column(roles, r)
  const text = (r: string, row: Table['rows'][number]) => { const c = col(r); return c ? (row.cells[c] ?? '').trim() : '' }
  const num = (r: string, row: Table['rows'][number]) => { const c = col(r); return c ? toNumber(row.cells[c]) : null }
  let cost = 0, saved = 0
  const unpaired: string[] = [], noCost: string[] = []
  for (const r of t.rows) {
    const ref = text('ref', r)
    if (!ref) continue
    const where = `${file} row ${r.row}`
    const fields: Record<string, string | number> = { ref }
    for (const k of ['assessment', 'status', 'rebate'] as const) if (text(k, r)) fields[k] = text(k, r)
    for (const k of ['number', 'arc', 'cost', 'capital', 'other', 'fiscal_year', 'payback'] as const) { const v = num(k, r); if (v !== null) fields[k] = v }
    for (let g = 1; g <= 4; g++) {
      const code = text(`resource_${g}`, r)
      if (!code) continue
      fields[`resource_${g}`] = code
      const c = num(`conserved_${g}`, r), s = num(`saved_${g}`, r)
      if (c !== null) fields[`conserved_${g}`] = c
      if (s !== null) { fields[`saved_${g}`] = s; saved += s }
    }
    if (typeof fields.cost === 'number') {
      cost += fields.cost
      const parts = [fields.capital, fields.other].filter((x): x is number => typeof x === 'number')
      if (parts.length && Math.abs(parts.reduce((a, b) => a + b, 0) - fields.cost) > 0.005) unpaired.push(`${where}: ${parts.join(' + ')} against ${fields.cost}`)
    } else noCost.push(where)
    out.lines.push({ ref: where, fields })
  }
  if (unpaired.length) out.flags.push({ code: 'cost_parts_do_not_add_up', text: `${unpaired.length} cut(s) whose capital and other costs do not add up to the implementation cost: ${unpaired.slice(0, 5).join('; ')}` })
  if (noCost.length) out.flags.push({ code: 'no_cost', text: `${noCost.length} cut(s) with no implementation cost read: ${noCost.slice(0, 5).join('; ')}` })
  const assessments = [...new Set(out.lines.map((l) => String(l.fields.assessment ?? '')).filter(Boolean))]
  if (assessments.length) out.values.assessment = assessments.join(', ')
  out.values.recommendations = out.lines.length
  out.totals.cost = cents(cost)
  out.totals.saved = cents(saved)
  return out
}


/** R5a (D1): a file whose own first words say it is simulated is read as simulated, never as a record. */
const simulatedTag = (t: Table, out: Read) => {
  if (t.preamble?.some((x) => /^SIMULATED\b/.test(x))) out.values.simulated = 'yes'
  // A file whose title names its year ("fiscal year 2023", "FY 2023") and whose rows give no dates: each line is that year.
  const year = t.preamble?.map((x) => /\b(?:fiscal year|FY|year)\s*(\d{4})\b/i.exec(x)?.[1]).find(Boolean)
  if (!year) return
  out.values.year = Number(year)
  for (const l of out.lines) if (l.fields.period_start == null) Object.assign(l.fields, { period_start: `${year}-01-01`, period_end: `${year}-12-31` })
}
/** A row that sums others ("Total expenses", "Gross profit", "Net income"): kept to check the lines against, never a line. */
const SUBTOTAL = /^(total\b|gross (profit|margin)\b|net (income|operating income|profit|loss|other income)\b)/i

/**
 * R5a: spend by account, read only (D-8). A profit and loss or trial balance gives each account's amount (or its debit
 * and credit); journal items give one posting a row, summed here by account. Subtotal rows are not lines: a total the
 * file states is checked against the lines it sums. Amounts are debit less credit, as the books keep them.
 */
export function readSpend(t: Table, roles: Roles, file: string): Read {
  const out = empty()
  const col = (r: string) => column(roles, r)
  const acct = col('account'), name = col('account_name'), type = col('type'), amount = col('amount'), debit = col('debit'), credit = col('credit'), date = col('date')
  const journal = !!(date && debit && credit)
  const by = new Map<string, { ref: string; name: string; type?: string; amount: number; rows: number; first: number; from?: string; to?: string }>()
  const stated: Array<{ label: string; amount: number; row: number }> = []
  for (const r of t.rows) {
    const ref = acct ? String(r.cells[acct] ?? '').trim() : ''
    const nm = name ? String(r.cells[name] ?? '').trim() : ''
    const label = nm || ref
    const v = debit && credit && (r.cells[debit] !== '' || r.cells[credit] !== '')
      ? (toNumber(r.cells[debit]) ?? 0) - (toNumber(r.cells[credit]) ?? 0)
      : amount ? toNumber(r.cells[amount]) : null
    if (!label || v === null) continue
    if (SUBTOTAL.test(label)) { stated.push({ label, amount: v, row: r.row }); continue }
    const key = `${ref}|${nm}`
    const day = date ? String(r.cells[date] ?? '').slice(0, 10) : ''
    const had = by.get(key)
    if (had) {
      had.amount += v; had.rows++
      if (day && (!had.from || day < had.from)) had.from = day
      if (day && (!had.to || day > had.to)) had.to = day
    } else by.set(key, { ref: ref || nm, name: nm || ref, ...(type && r.cells[type] ? { type: String(r.cells[type]).trim() } : {}), amount: v, rows: 1, first: r.row, ...(day ? { from: day, to: day } : {}) })
  }
  let total = 0
  for (const a of by.values()) {
    total += a.amount
    out.lines.push({ ref: journal ? `${file}, account ${a.name} (${a.rows} row${a.rows === 1 ? '' : 's'})` : `${file} row ${a.first}`, fields: {
      account: a.ref, name: a.name, amount: cents(a.amount), ...(a.type ? { type: a.type } : {}), ...(journal ? { rows: a.rows } : {}),
      ...(a.from ? { period_start: a.from, period_end: a.to! } : {}),
    } })
  }
  out.totals.amount = cents(total)
  // A stated total checks the lines of its kind: "Total costs" every line but income; a profit and loss's other subtotals are shown, not checked.
  for (const s of stated) {
    const costs = cents(out.lines.filter((l) => !/income|revenue|sales/i.test(String(l.fields.type ?? ''))).reduce((x, l) => x + Number(l.fields.amount), 0))
    if (/^total (costs|expenses and cost of goods sold)$/i.test(s.label) && Math.abs(costs - s.amount) > 0.005) {
      out.flags.push({ code: 'total_off', text: `${s.label} on row ${s.row} is ${s.amount.toFixed(2)}; the lines it sums come to ${costs.toFixed(2)}.` })
    }
  }
  if (journal) out.notes = [...(out.notes ?? []), `${t.rows.length} journal items summed by account into ${out.lines.length} accounts.`]
  out.values.spend = 'yes'
  simulatedTag(t, out)
  out.values.accounts = out.lines.length
  return out
}

/** R5a: payroll by department: people, hours paid, gross wages and the employer's costs on them. A total row is checked, never a line. */
export function readPayroll(t: Table, roles: Roles, file: string): Read {
  const out = empty()
  const col = (r: string) => column(roles, r)
  const dept = col('department'), emp = col('employees'), hrs = col('hours'), wages = col('wages'), ben = col('benefits')
  let w = 0, b = 0, h = 0
  let stated: { wages: number | null; benefits: number | null; row: number } | null = null
  for (const r of t.rows) {
    const d = dept ? String(r.cells[dept] ?? '').trim() : ''
    const wv = wages ? toNumber(r.cells[wages]) : null
    if (!d || wv === null) continue
    const bv = ben ? toNumber(r.cells[ben]) : null
    if (/^total\b/i.test(d)) { stated = { wages: wv, benefits: bv, row: r.row }; continue }
    const hv = hrs ? toNumber(r.cells[hrs]) : null, ev = emp ? toNumber(r.cells[emp]) : null
    w += wv; b += bv ?? 0; h += hv ?? 0
    out.lines.push({ ref: `${file} row ${r.row}`, fields: {
      department: d, wages: wv, ...(bv !== null ? { benefits: bv } : {}), ...(hv !== null ? { hours: hv } : {}), ...(ev !== null ? { employees: ev } : {}),
      amount: cents(wv + (bv ?? 0)),
    } })
  }
  out.totals.wages = cents(w); out.totals.benefits = cents(b); out.totals.amount = cents(w + b)
  if (hrs) out.totals.hours = h
  if (stated && stated.wages !== null && Math.abs(stated.wages - cents(w)) > 0.005) out.flags.push({ code: 'total_off', text: `The total row (row ${stated.row}) gives wages ${stated.wages.toFixed(2)}; the departments come to ${cents(w).toFixed(2)}.` })
  if (stated && stated.benefits !== null && Math.abs(stated.benefits - cents(b)) > 0.005) out.flags.push({ code: 'total_off', text: `The total row (row ${stated.row}) gives benefits ${stated.benefits.toFixed(2)}; the departments come to ${cents(b).toFixed(2)}.` })
  out.values.payroll = 'yes'
  simulatedTag(t, out)
  out.values.departments = out.lines.length
  return out
}

/**
 * R5a: a fixed-asset list in IRS Form 4562 Part III's columns: each asset, when placed in service, its basis, recovery
 * period, method and convention, and this year's depreciation as the list states it. The deduction is read, never
 * worked out here: a list that states none for an asset says so.
 */
export function readAssets(t: Table, roles: Roles, file: string): Read {
  const out = empty()
  const col = (r: string) => column(roles, r)
  const desc = col('description'), placed = col('placed'), basis = col('basis'), rec = col('recovery'), method = col('method'), conv = col('convention'), dep = col('depreciation')
  // Plan item 2: the optional columns (where it sits, its power, its maintenance plan), copied as written when present.
  const extra = (['place', 'power_kw', 'load_factor', 'hours_share', 'maintenance_plan', 'maintenance_year'] as const).map((k) => [k, col(k)] as const).filter(([, c]) => c)
  let d = 0, bsum = 0
  const none: string[] = []
  for (const r of t.rows) {
    const name = desc ? String(r.cells[desc] ?? '').trim() : ''
    const bv = basis ? toNumber(r.cells[basis]) : null
    if (!name || bv === null || /^total\b/i.test(name)) continue
    const dv = dep ? toNumber(r.cells[dep]) : null
    if (dv === null) none.push(name)
    d += dv ?? 0; bsum += bv
    out.lines.push({ ref: `${file} row ${r.row}`, fields: {
      description: name, basis: bv, ...(dv !== null ? { depreciation: dv, amount: dv } : {}),
      ...(placed && r.cells[placed] ? { placed: String(r.cells[placed]).trim() } : {}), ...(rec && r.cells[rec] ? { recovery: String(r.cells[rec]).trim() } : {}),
      ...(method && r.cells[method] ? { method: String(r.cells[method]).trim() } : {}), ...(conv && r.cells[conv] ? { convention: String(r.cells[conv]).trim() } : {}),
      ...Object.fromEntries(extra.map(([k, c]) => [k, String(r.cells[c!] ?? '').trim()]).filter(([, v]) => v)),
    } })
  }
  out.totals.depreciation = cents(d); out.totals.amount = cents(d); out.totals.basis = cents(bsum)
  if (none.length) out.flags.push({ code: 'no_depreciation', text: `No depreciation stated for ${none.slice(0, 3).join(', ')}${none.length > 3 ? ` and ${none.length - 3} more` : ''}: not counted until it is.` })
  out.values.assets = out.lines.length
  simulatedTag(t, out)
  return out
}
