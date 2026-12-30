/**
 * UI-6: a new layout's reading in plain words, for the person to check once. Each column of the file beside what it is
 * read as and its value on the first row; the columns not used, by name; one sentence of how sure, from the file itself
 * (a bill log's total tied to its charges row by row). Never the raw proposal or a role's internal name.
 *
 * Worked out when the file is shown, from its kept bytes and the question; nothing here is stored.
 */
import type { Table } from './table'
import { ITAC_PRODUCTION_UNITS, unitWords } from './rules'
import { levelsSaid, materialSets, NAMING, nestingColumns, partsListChecks } from './parts-list'

/** What a column of a bill log can be (lib/intake/rules.ts billLogRoles), in the order a bill reads. */
export const BILL_LOG_ROLES = ['vendor', 'bill_number', 'service', 'year', 'bill_date', 'period_start', 'period_end', 'meter_number', 'quantity', 'unit', 'energy_amount', 'demand_kw', 'demand_amount', 'other_amount', 'amount', 'estimated']

/**
 * The kinds of table a person can say a file is (T3), each with every column its reader uses, in the order the kind reads,
 * and what it cannot be read without. `says` names the kind in "Read as ... because"; `pick` in the list, where it needs
 * more words. Roles are the reader's own names, shown only through roleWords.
 */
export const TABLE_KINDS: Array<{ kind: string; says: string; pick?: string; roles: string[]; needs: Array<{ one: string[]; words: string }> }> = [
  {
    kind: 'bom', says: 'a parts list',
    roles: ['part_number', 'name', 'description', 'quantity', 'unit', 'unit_price', 'extended_price', 'group', 'group_multiplier', 'reference_designators', 'manufacturer_part_number', 'supplier_part_number', 'material', 'weight_kg', 'weight_g', 'weight_lb', 'weight_oz', 'url', 'product', 'operation'],
    needs: [{ one: ['quantity', 'reference_designators'], words: 'how many of the part go into one' }, { one: NAMING, words: 'which part it is (its number, name or description)' }],
  },
  {
    kind: 'distributor_order', says: 'an order', pick: 'an order from a supplier',
    roles: ['manufacturer_part_number', 'supplier_part_number', 'part_number', 'name', 'description', 'quantity', 'unit_price', 'extended_price', 'url'],
    needs: [{ one: ['quantity'], words: 'how many were ordered' }],
  },
  {
    kind: 'purchases', says: 'a purchases ledger', roles: ['date', 'bill_number', 'vendor', 'account', 'account_name', 'item', 'description', 'quantity', 'unit', 'unit_price', 'amount'],
    needs: [{ one: ['vendor'], words: 'the supplier' }, { one: ['amount'], words: "the line's amount" }, { one: ['item', 'account'], words: 'what was bought, or its account' }],
  },
  {
    kind: 'utility_bill', says: 'a log of bills', pick: 'a log of utility bills', roles: BILL_LOG_ROLES,
    needs: [{ one: ['quantity'], words: 'energy used' }, { one: ['period_end', 'bill_date', 'year'], words: 'the end of the service period, the bill date or the year' }],
  },
  {
    kind: 'production_log', says: 'a log of production', roles: ['product', 'quantity', 'unit', 'year', 'start', 'end', 'hours', 'place'],
    needs: [{ one: ['product'], words: 'the product' }, { one: ['quantity'], words: 'how much was made' }, { one: ['year', 'start'], words: 'when it was made' }],
  },
  {
    kind: 'routing', says: 'operations (a routing)', roles: ['product', 'sequence', 'operation', 'work_centre', 'minutes', 'depends_on'],
    needs: [{ one: ['product'], words: 'the product' }, { one: ['operation'], words: 'the operation' }, { one: ['minutes'], words: 'minutes per run' }],
  },
  {
    kind: 'spend_by_account', says: 'spend by account', roles: ['account', 'account_name', 'type', 'amount', 'debit', 'credit', 'date', 'entry', 'label'],
    needs: [{ one: ['account', 'account_name'], words: 'the account' }, { one: ['amount', 'debit'], words: 'the amount' }],
  },
  {
    kind: 'payroll_summary', says: 'payroll by department', roles: ['department', 'employees', 'hours', 'wages', 'benefits'],
    needs: [{ one: ['department'], words: 'the department' }, { one: ['wages'], words: 'the gross wages' }],
  },
  {
    kind: 'asset_list', says: 'a fixed-asset list',
    roles: ['description', 'place', 'placed', 'basis', 'recovery', 'method', 'convention', 'depreciation', 'power_kw', 'load_factor', 'hours_share', 'maintenance_plan', 'maintenance_year'],
    needs: [{ one: ['description'], words: 'the asset' }, { one: ['basis', 'depreciation'], words: "its basis or this year's depreciation" }],
  },
]
/** Kept as it is, and nothing read from it: the kind a person picks for a file that is none of these. */
export const NO_KIND = { kind: 'unknown', pick: 'something else: keep the file, read nothing from it' }

/** What a kind still needs before its columns can be confirmed, in one sentence; null when it has all of it. */
export function stillNeeds(kind: string, roles: Record<string, string>): string | null {
  const k = TABLE_KINDS.find((x) => x.kind === kind)
  if (!k) return null
  const held = Object.values(roles).filter(Boolean)
  const missing = k.needs.filter((n) => !n.one.some((r) => held.includes(r))).map((n) => n.words)
  if (missing.length) return `Say which column holds ${missing.join(', and which holds ')}.`
  const twice = [...new Set(held.filter((r, i) => held.indexOf(r) !== i))][0]
  return twice ? `Two columns are both "${roleWords(twice, kind)}". Keep one of them.` : null
}

/** A column's role in words; a role with no entry reads as its name with spaces. */
const ROLE_WORDS: Record<string, string> = {
  vendor: 'the utility', bill_number: 'the bill number', bill_date: 'the bill date', period_start: 'the first day of the service period',
  period_end: 'the end of the service period', meter_number: 'the meter number', estimated: 'whether the reading was estimated',
  amount: 'the bill total', quantity: 'energy used', energy_amount: 'the charge for energy used', demand_kw: 'peak demand, in kW',
  demand_amount: 'the charge for peak demand', other_amount: 'other charges', unit: 'the unit',
  service: 'what the row is for (electricity used, demand, fees, a fuel)', year: 'the year the row totals (no dates)',
  product: 'the product', product_quantity: 'how many the recipe makes', product_unit: "the product's unit", part_number: 'the part number',
  supplier_part_number: "the supplier's part number", reference: 'the reference', code: 'the code', name: 'the name', category: 'the category',
  operation: 'the operation', work_centre: 'the work centre', minutes: 'minutes per run', setup_minutes: 'set-up minutes', cleanup_minutes: 'clean-up minutes',
  rate_per_hour: 'the rate per hour', unit_cost: 'the cost of one', sales_price: 'the sales price', weight_kg: 'the weight, in kg', volume: 'the volume',
  sequence: 'the step number', work_order: 'the work order', state: 'the state', start: 'the start', end: 'the end',
  // An assessment's recommended cuts (Stage 5, DOE ITAC's RECC columns).
  ref: "the cut's id", assessment: 'the assessment', number: 'the recommendation number', arc: "ITAC's recommendation code (ARC)",
  status: 'whether it was carried out', cost: 'the implementation cost', capital: 'the capital part of the cost', other: 'the other part of the cost',
  rebate: 'whether a rebate was involved', fiscal_year: 'the fiscal year', payback: 'simple payback, in years',
  resource_1: 'the first resource it saves', conserved_1: 'how much of the first resource it saves a year', saved_1: 'the $ a year it saves on the first resource',
  resource_2: 'the second resource it saves', conserved_2: 'how much of the second resource it saves a year', saved_2: 'the $ a year it saves on the second resource',
  resource_3: 'the third resource it saves', conserved_3: 'how much of the third resource it saves a year', saved_3: 'the $ a year it saves on the third resource',
  resource_4: 'the fourth resource it saves', conserved_4: 'how much of the fourth resource it saves a year', saved_4: 'the $ a year it saves on the fourth resource',
  // A parts list's columns (lib/intake/rules.ts proposeRoles).
  unit_price: 'the price of one', extended_price: 'the line total', group_multiplier: 'how many of the group one product has',
  reference_designators: 'the reference designators (R1, C3)', manufacturer_part_number: "the maker's part number", url: 'the web link',
  description: 'the description', details: 'what else the list says of it', group: 'the assembly the line belongs to', list: 'the list it stands in',
  // R5a: spend files (accounts, payroll by department, a fixed-asset list), read only.
  account: 'the account', account_name: "the account's name", type: 'what kind of account', debit: 'the debit', credit: 'the credit',
  fund: 'the fund', fund_name: "the fund's name", entity: 'the company or agency', entity_name: "the company or agency's name",
  date: 'the date', entry: 'the journal entry', label: 'what the line was for', department: 'the department', employees: 'how many people',
  hours: 'the hours', wages: 'the gross wages', benefits: "the employer's costs on wages (benefits, payroll taxes)", placed: 'when it was placed in service',
  basis: 'its basis for depreciation', recovery: 'its recovery period', method: 'the depreciation method', convention: 'the convention',
  depreciation: "this year's depreciation",
  item: 'what was bought', service_said: 'the charge, as the bill says it', service_kind: 'what it is for', charge: 'the kind of charge',
  place: 'where it is', power_kw: 'its rated power, in kW', load_factor: 'its load factor', hours_share: "its share of its place's hours",
  maintenance_plan: 'its maintenance plan', maintenance_year: 'its planned maintenance a year', depends_on: 'the step it waits for',
  waste_code: 'the federal waste code', litres: 'litres', waste: 'the waste',
}
/**
 * Words a role takes in one kind of table, where the same role means something else there: a production log's quantity
 * is how much was made, a parts list's how many go into one, never energy used (a bill log's).
 */
const KIND_WORDS: Record<string, Record<string, string>> = {
  // A parts list's quantity is how many of the part the product takes; an order's is how many were bought.
  bom: { material: 'what the part is made of', weight_kg: 'what one part weighs, in kg', weight_g: 'what one part weighs, in g', weight_lb: 'what one part weighs, in lb', weight_oz: 'what one part weighs, in oz', weighs_kg: 'what one weighs, in kg', quantity: 'how many of the part go into one', unit: "the unit that quantity is in", product: 'the product the part goes into', operation: 'the operation the part is used at', name: "the part's name", description: "the part's description" },
  distributor_order: { quantity: 'how many were ordered', unit: 'the unit ordered in' },
  spend_by_account: { amount: 'the amount (debit less credit)', type: 'what kind of account (income, cost of goods sold, expense)', year: 'the year', rows: 'rows in the file' },
  payroll_summary: { hours: 'the hours paid' },
  asset_list: { description: 'the asset' },
  // Doc 14 item 3: a purchases ledger, one row a supplier bill line.
  purchases: {
    vendor: 'the supplier', date: 'the bill date', bill_number: "the supplier's bill number", item: 'what was bought', quantity: 'how much was bought',
    unit: 'the unit bought in', unit_price: 'the price of one unit', amount: "the line's amount", description: 'what the line says',
  },
  // A utility bill read from a PDF: its lines are its charges.
  utility_bill: { service_said: 'the charge, as the bill says it', service_kind: 'what it is for', charge: 'the kind of charge', unit_price: 'the rate' },
  // A document's own number is its number, never a recommendation's; a manifest's quantity is the waste shipped (P5,
  // 2026-12-11: a hauler's invoice number read "the recommendation number", a manifest's 495 gallons "energy used").
  invoice: { number: 'the invoice number', quantity: 'how much was billed' },
  credit_note: { number: 'the credit note number', quantity: 'how much was credited' },
  waste_manifest: { quantity: 'how much waste was shipped', unit: 'the unit it was shipped in' },
  activity_log: {
    gas: 'the refrigerant', equipment: 'the equipment', added: 'how much was put in', recovered: 'how much was taken out', unit: 'the unit', invoice: 'the invoice number',
    mode: 'how it moved', distance: 'the distance', distance_unit: "the distance's unit", weight: 'the weight', weight_unit: "the weight's unit", times: 'how many times',
    direction: 'in or out', day: 'the day', quantity: 'the amount', distanceUnit: "the distance's unit", what: 'what it was', lacks: 'why it is not counted',
  },
  production_log: {
    quantity: 'how much was made', unit: 'the unit it was counted in', start: 'when it was made (or the first day)', end: 'the last day',
    hours: 'the production hours', place: 'where it was made',
  },
}
export const roleWords = (role: string, kind?: string | null) => (kind ? KIND_WORDS[kind]?.[role] : undefined) ?? ROLE_WORDS[role] ?? role.replace(/_/g, ' ')

/**
 * A production log's unit cell as the records give it: a word as written; an ITAC code decoded (ITAC_PRODUCTION_UNITS,
 * as the reader decodes it), with the code beside it; any other code as the code; an empty cell as no unit.
 */
function producedUnit(said: string, header: string): { words: string | null; cell: string } {
  const s = said.trim()
  if (!s) return { words: null, cell: 'no unit given' }
  if (!/^\d+$/.test(s)) return { words: unitWords(s), cell: unitWords(s)! }
  const itac = /\bitac\b/i.test(header) ? ITAC_PRODUCTION_UNITS[s] ?? null : null
  return itac ? { words: unitWords(itac.unit), cell: `${s}: ITAC's code for ${unitWords(itac.unit)}` } : { words: `code ${s}`, cell: `${s}: a code the file does not explain` }
}

/** A unit a quantity column names in its header ("consumption_kwh": kWh). */
function headerUnit(h: string): string | null {
  const m = /(?:^|[_\s(])(kwh|mwh|therms?|ccf|mcf|mmbtu|kw|gallons?|litres?|liters?|m3)(?:$|[_\s)])/i.exec(h)
  if (!m) return null
  const u = m[1].toLowerCase()
  return ({ kwh: 'kWh', mwh: 'MWh', therm: 'therm', therms: 'therm', ccf: 'ccf', mcf: 'Mcf', mmbtu: 'MMBtu', kw: 'kW', gallon: 'gallon', gallons: 'gallon', litre: 'L', litres: 'L', liter: 'L', liters: 'L', m3: 'm³' } as Record<string, string>)[u] ?? u
}

export interface ReadingWords {
  /** One row per column the reading uses: the file's header, what it is read as, its value on the first row. */
  columns: Array<{ column: string; as: string; row1: string }>
  /** The file's columns the reading does not use, by name. */
  unused: string[]
  /** How sure, in one sentence, from the file. */
  sure: string
  /** The first row's place in the file ("row 2"). */
  row: number | null
}

const usd = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
const num = (s: string | undefined) => { const n = Number(String(s ?? '').replace(/[$,\s]/g, '')); return Number.isFinite(n) && String(s ?? '').trim() !== '' ? n : null }

/**
 * The reading of a table whose layout is new, in words. `roles` is the proposal (column to role; '' or absent: not used),
 * `kindWords` what the file is read as ("a log of bills"), `reason` why the rules read it so.
 */
export function readingInWords(t: Table, roles: Record<string, string>, kindWords: string, reason: string, kind?: string | null): ReadingWords {
  const first = t.rows[0]
  const produced = kind === 'production_log'
  const unitCol = Object.keys(roles).find((h) => roles[h] === 'unit')
  const made = produced ? producedUnit(unitCol ? String(first?.cells[unitCol] ?? '') : '', unitCol ?? '') : null
  const columns = t.headers.filter((h) => roles[h]).map((h) => {
    const role = roles[h]
    const cell = first?.cells[h] ?? ''
    // A production log's quantity is how much was made, in the unit the records give ("140,400 thousand feet"), or
    // said to have none; its unit column says what the code is.
    if (produced && role === 'quantity') {
      const n = Number(String(cell).replace(/[,\s]/g, ''))
      const shown = String(cell).trim() !== '' && Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: 6 }) : cell
      return { column: h, as: roleWords(role, kind), row1: made?.words ? `${shown} ${made.words}` : `${shown} (no unit given)` }
    }
    if (produced && role === 'unit') return { column: h, as: roleWords(role, kind), row1: made!.cell }
    const unit = role === 'quantity' ? headerUnit(h) : null
    // T9: a number a database wrote with a long tail of zeros ("2022.000000000") is shown without it.
    return { column: h, as: unit ? `${roleWords(role, kind)}, in ${unit}` : roleWords(role, kind), row1: /^-?\d+\.\d*0{6,}$/.test(cell) ? cell.replace(/\.?0+$/, '') : cell }
  })
  // A column with no heading and nothing in it (a mark too many at the end of one line) is none of the file's.
  // A column of levels or of outline numbers is used, for what goes into what, and is said below (partsListChecks).
  const levels = kind === 'bom' && levelsSaid(t) ? nestingColumns(t) : []
  const sets = kind === 'bom' ? materialSets(t).flatMap((s) => [s.what, s.spec, s.kg, s.share]).filter((h): h is string => !!h) : []
  const unused = t.headers.filter((h, i) => !roles[h] && !levels.includes(h) && !sets.includes(h) && !(h === `Column ${i + 1}` && t.rows.every((r) => !(r.cells[h] ?? '').trim())))
  const col = (role: string) => Object.keys(roles).find((h) => roles[h] === role)
  const total = col('amount'), parts = ['energy_amount', 'demand_amount', 'other_amount'].map(col).filter((h): h is string => !!h)
  let sure: string
  if (total && parts.length >= 2) {
    // A bill log's total is its charges added up: how many rows tie, to the cent.
    let tied = 0, sum = 0
    for (const r of t.rows) {
      const a = num(r.cells[total])
      if (a == null) continue
      sum += a
      const ps = parts.map((h) => num(r.cells[h]) ?? 0).reduce((x, y) => x + y, 0)
      if (Math.abs(a - ps) < 0.005) tied++
    }
    const q = parts.map((h) => `"${h}"`)
    const named = q.length > 1 ? `${q.slice(0, -1).join(', ')} and ${q[q.length - 1]}` : q[0]
    sure = tied === t.rows.length
      ? `On all ${t.rows.length} rows "${total}" is ${named} added up (${usd(Math.round(sum * 100) / 100)} in all), so the charges are read as proposed. The layout is new to this company, so you check it once.`
      : `"${total}" is ${named} added up on ${tied} of ${t.rows.length} rows only: check which column holds the bill total before confirming.`
  } else if (kind === null || kind === 'unknown') {
    sure = 'We could not tell what this file is. Say what it is, then check each column.'
  } else {
    // A reason that opens with the kind ("a parts list: it has ...") is not said as "a parts list because a parts list".
    const why = reason.replace(/, but not surely$/, '')
    sure = `Read as ${why.startsWith(`${kindWords}: `) ? why : `${kindWords} because ${why}`}. The layout is new to this company, so you check it once.`
    // T3: what the rows themselves say about a parts list, before a person confirms it.
    if (kind === 'bom' && !Object.values(roles).includes('product')) sure = [sure, ...partsListChecks(t, roles)].join(' ')
  }
  return { columns, unused, sure, row: first?.row ?? null }
}
