/**
 * Layer 3 of the intake, fixed rules only (reader b): what kind of file a
 * table is and what each column holds, each with its reason. Known ERP layouts
 * are recognised by their own field paths (Odoo's export); anything else by
 * header words checked against the column's values. A model may later propose
 * only where these rules are unsure, and only typed choices (stage C2).
 */
import { activityLogOf, activityRoles } from './activity'
import { ledgerRoles } from './ledger'
import { saysIfFitted } from './left-off'
import { toNumber, type ColumnProfile, type Table } from './table'
import { A_PLAIN_PART, fillPartsList, hasLevels, isNoMoney, marksShare, NO_MONEY, notItsName, numbersItsLines, onlyAKind, ordinaryPartsList, outlineColumn, PAID_ONCE, manyCosts, told } from './parts-list'

export type Kind =
  | 'bom' | 'distributor_order' | 'routing' | 'work_centers' | 'item_master' | 'production_orders' | 'work_center_time' | 'production_log'
  | 'spend_by_account' | 'payroll_summary' | 'asset_list' | 'purchases'
  | 'energy_assessment' | 'utility_bill' | 'invoice' | 'credit_note' | 'bank_statement' | 'waste_manifest'
  | 'epd' | 'supplier_pcf' | 'sds' | 'spec_sheet' | 'workbook' | 'recommendations' | 'activity_log' | 'part_3d' | 'unknown'

export interface Proposal<T> {
  value: T
  reason: string
  sure: boolean
}

/** Odoo's export field paths (what its "Export" writes as headers), to the model's roles. */
const ODOO: Record<string, string> = {
  'product/name': 'product', 'bill of material/product/name': 'product', 'bom lines/component/name': 'name',
  'bom lines/component/internal reference': 'part_number', 'bom lines/quantity': 'quantity', 'bom lines/unit/unit name': 'unit',
  'bom lines/consumed in operation/operation': 'operation', 'bom type': 'bom_type', reference: 'reference',
  sequence: 'sequence', operation: 'operation', 'work center/work center': 'work_centre', 'work center': 'work_centre',
  'duration computation': 'duration_mode', 'manual duration': 'minutes', 'blocked by/operation': 'depends_on',
  code: 'code', 'cost per hour': 'rate_per_hour', 'setup time': 'setup_minutes', 'cleanup time': 'cleanup_minutes',
  'time efficiency': 'efficiency', 'oee target': 'oee_target', 'internal reference': 'part_number', name: 'name',
  'product type': 'product_type', 'track inventory': 'tracked', 'unit/unit name': 'unit', weight: 'weight_kg', volume: 'volume',
  cost: 'unit_cost', 'sales price': 'sales_price', 'product category/name': 'category', 'product/internal reference': 'part_number',
  'quantity to produce': 'quantity', state: 'state', start: 'start',
  // Odoo's work-centre time tracking (mrp.workcenter.productivity): one line per stretch of time logged on a centre.
  'work order': 'work_order', 'loss reason': 'loss', 'loss reason/category': 'loss_category', 'start date': 'start', 'end date': 'end',
  duration: 'minutes',
  // A BOM header row's own quantity: how much of the product the BOM makes.
  quantity: 'product_quantity',
}

const low = (h: string) => h.trim().toLowerCase()
const share = (p: ColumnProfile, n: number) => (p.filled ? n / p.filled : 0)

/** Odoo's own export: related fields written as paths (a/b/c), and every header one of Odoo's field labels. */
function isOdooExport(t: Table): boolean {
  return t.headers.some((h) => h.includes('/')) && t.headers.every((h) => ODOO[low(h)] !== undefined)
}

/** One of Odoo's own exports, as the kind rules recognise it: a format fixed by Odoo, trusted as read (C2.11). */
export function isOdooFormat(t: Table): boolean {
  const hs = new Set(t.headers.map(low))
  return isOdooExport(t) || (hs.has('work center') && hs.has('cost per hour'))
}

/**
 * A log of bills (Excel fix 2): one bill a row, as a utility's or a portal's export keeps them (NYC Housing Authority's
 * electric bills, Green Button's Download My Data CSV): its service period or bill date, a quantity, and its charges.
 * Each column's role from its header words; a quantity's unit from its header (consumption_kwh) when no column gives it.
 */
export function billLogRoles(headers: string[]): Record<string, Proposal<string>> {
  const out: Record<string, Proposal<string>> = {}
  const words = (h: string) => low(h).replace(/[^a-z0-9]+/g, ' ').trim()
  const RULES: Array<[string, RegExp, string]> = [
    ['period_start', /^(service )?(period )?(start|from|begin)( date)?$|^service start( date)?$|^start date$|^from date$/, 'header names the start of the service period'],
    ['period_end', /^(service )?(period )?(end|to|through|thru)( date)?$|^service end( date)?$|^end date$|^to date$/, 'header names the end of the service period'],
    ['bill_date', /^(bill|statement|invoice) date$|^date$/, 'header names the bill date'],
    ['bill_number', /^(umis )?(bill|invoice|statement) (id|number|no)$|^bill (id|number|no)$|^umis bill id$/, 'header names the bill number'],
    ['vendor', /^(vendor|utility|supplier|provider)( name)?$/, 'header names the utility'],
    ['meter_number', /^meter (number|no|id)$|^meter$/, 'header names the meter'],
    ['energy_amount', /^(kwh|energy|usage|consumption) (charges?|cost|amount)$/, 'header names the energy charge'],
    ['demand_kw', /^(consumption |billed |peak )?(demand )?kw$|^demand$/, 'header names the demand in kW'],
    ['demand_amount', /^(kw|demand) (charges?|cost|amount)$/, 'header names the demand charge'],
    ['other_amount', /^(other|fixed|delivery|service) (charges?|fees?)$|^(fees|taxes|other)$/, 'header names the other charges'],
    ['amount', /^(current|total|bill) (charges?|amount|cost)$|^(amount|cost|total|charges?)( due)?$/, 'header names the bill total'],
    ['quantity', /^(consumption|usage|use|quantity)( (kwh|therms?|mmbtu|ccf|m3|gallons?))?$|^(kwh|therms?|mmbtu|ccf)( used)?$/, 'header names the quantity used'],
    ['unit', /^(units?|uom)$/, 'header names the unit'],
    ['estimated', /^estimated( read)?$/, 'header says whether the reading was estimated'],
    // A year's statement (SITE-1, the ITAC plants): each row a service or charge, totalled for a year with no dates.
    ['service', /^(service|stream|fuel|commodity|energy source|energy type|service type|utility type)( name)?$/, 'header names what each row is for'],
    ['year', /^(fiscal |calendar |reporting )?year$|^fy$/, 'header names the year each row totals'],
  ]
  const taken = new Set<string>()
  for (const h of headers) {
    const w = words(h)
    const hit = RULES.find(([role, re]) => !taken.has(role) && re.test(w))
    if (hit) { out[h] = { value: hit[0], reason: hit[2], sure: false }; taken.add(hit[0]) }
  }
  return out
}

/**
 * A production log (LNK-2): what was made, how much, and when (a year with no dates, or dates), as a plant keeps it in
 * a spreadsheet or a record states it (an ITAC plant's production level). Its unit may be a word or a code the file
 * does not explain; its place (a line) and hours when it gives them.
 */
export function productionRoles(headers: string[]): Record<string, Proposal<string>> {
  const out: Record<string, Proposal<string>> = {}
  const words = (h: string) => low(h).replace(/[^a-z0-9]+/g, ' ').trim()
  const RULES: Array<[string, RegExp, string]> = [
    ['product', /^(products?|items?|product name|item name|part name|what was made)$/, 'header names what was made'],
    ['quantity', /^(production( level)?|quantity( made| produced)?|units (made|produced)|produced|output|qty|total yearly production)$/, 'header names how much was made'],
    ['unit', /^(production level |production )?(units?|uom)( itac)?( code)?$/, 'header names the unit it was counted in'],
    ['year', /^(fiscal |calendar |reporting )?year$|^fy$/, 'header names the year it totals'],
    ['start', /^(date|production date|start|start date|from|month)$/, 'header names when'],
    ['end', /^(end|end date|to|through)$/, 'header names when it ended'],
    ['hours', /^(production |operating )?hours( of operation)?$/, 'header names the hours'],
    ['place', /^(line|production line|work ?cent(re|er)|department|place|area)$/, 'header names where it was made'],
  ]
  const taken = new Set<string>()
  for (const h of headers) {
    const w = words(h)
    const hit = RULES.find(([role, re]) => !taken.has(role) && re.test(w))
    if (hit) { out[h] = { value: hit[0], reason: hit[2], sure: false }; taken.add(hit[0]) }
  }
  return out
}

/**
 * Stage 5: an energy assessment's recommended cuts, one a row, as the DOE ITAC database's RECC sheet keeps them (a plant's
 * rows of it kept in Excel, `corpus/itac/<plant>-recommendations.xlsx`). Each column is known by RECC's own column code,
 * bare (SUPERID) or in brackets after its words ("Total implementation cost (IMPCOST)"); the four resource groups (P, S,
 * T, Q) each give a resource code, the units conserved and the cost saved. Nothing is read by header words alone.
 */
const RECC: Record<string, string> = {
  SUPERID: 'ref', ID: 'assessment', AR_NUMBER: 'number', ARC2: 'arc', IMPSTATUS: 'status', IMPCOST: 'cost',
  IC_CAPITAL: 'capital', IC_OTHER: 'other', REBATE: 'rebate', FY: 'fiscal_year', PAYBACK: 'payback',
}
const RECC_GROUP: Record<string, number> = { P: 1, S: 2, T: 3, Q: 4 }
export function recommendationRoles(headers: string[]): Record<string, Proposal<string>> {
  const out: Record<string, Proposal<string>> = {}
  for (const h of headers) {
    const code = (/\(([A-Z0-9_]+)\)\s*$/.exec(h.trim()) ?? /^([A-Z0-9_]+)$/.exec(h.trim()))?.[1]
    if (!code) continue
    const g = /^([PSTQ])(SOURCCODE|CONSERVED|SAVED)$/.exec(code)
    const role = g ? `${g[2] === 'SOURCCODE' ? 'resource' : g[2] === 'CONSERVED' ? 'conserved' : 'saved'}_${RECC_GROUP[g[1]]}` : RECC[code]
    if (role) out[h] = { value: role, reason: `DOE ITAC's RECC column ${code}`, sure: true }
  }
  return out
}

/** A header in plain words: lower case, punctuation as spaces. */
const plain = (h: string) => low(h).replace(/[^a-z0-9#]+/g, ' ').trim()
function rolesBy(headers: string[], rules: Array<[string, RegExp, string]>): Record<string, Proposal<string>> {
  const out: Record<string, Proposal<string>> = {}
  const taken = new Set<string>()
  for (const h of headers) {
    const w = plain(h)
    const hit = rules.find(([role, re]) => !taken.has(role) && re.test(w))
    if (hit) { out[h] = { value: hit[0], reason: hit[2], sure: false }; taken.add(hit[0]) }
  }
  return out
}

/**
 * Doc 14 item 3: a purchases ledger, one row a supplier bill line (QuickBooks' "Purchases by Vendor Detail", a bill line
 * export, a plant's own purchase book): who it was bought from, the account or item, and the line's amount, with a date
 * or bill number and a quantity or rate. Read only: the profit and loss already counts these dollars.
 */
export function purchaseRoles(headers: string[]): Record<string, Proposal<string>> {
  return rolesBy(headers, [
    ['date', /^(date|bill date|invoice date|txn date|transaction date|posting date)$/, 'header names the date of the bill'],
    ['bill_number', /^(no|num|bill no|bill number|bill #|invoice no|invoice number|invoice #|ref no|doc no)$/, "header names the supplier's bill number"],
    ['vendor', /^(vendor|supplier|vendor name|supplier name|payee)$/, 'header names who it was bought from'],
    ['account_name', /^(account name|account description|account title)$/, "header names the account's name"],
    ['account', /^(account|account (number|no|code|#)|acct( no)?|gl account|gl code|expense account)$/, 'header names the account'],
    ['item', /^(item|item name|product service|product|service|part|material)$/, 'header names what was bought'],
    ['description', /^(description|memo|memo description|line description)$/, 'header names what the line was for'],
    ['quantity', /^(qty|quantity|quantity bought)$/, 'header names how much was bought'],
    ['unit', /^(unit|uom|u m|unit of measure)$/, 'header names the unit bought in'],
    ['unit_price', /^(rate|price|unit price|unit cost|cost each)$/, 'header names the price of one unit'],
    ['amount', /^(amount|line amount|line total|extended|extended amount|net amount|total)$/, "header names the line's amount"],
  ])
}

/**
 * R5a: spend by account, read only (D-8): a profit and loss or trial balance (an account and its amount, or its debit
 * and credit), or journal items (a date, an account and debit and credit on every row; summed by account when read).
 */
export function spendRoles(headers: string[]): Record<string, Proposal<string>> {
  return rolesBy(headers, [
    ['account_name', /^(account name|account description|account title)$/, 'header names the account'],
    ['account', /^(account|account (number|no|code|#)|acct( no)?|gl account|gl code|account id)$/, 'header names the account'],
    ['type', /^(type|account type|section|category|class)$/, 'header names what kind of account'],
    ['debit', /^(debit|debits|dr)$/, 'header names the debit'],
    ['credit', /^(credit|credits|cr)$/, 'header names the credit'],
    ['amount', /^(amount|total|balance|net|net amount|ytd|year to date|value|actual)$/, 'header names the amount'],
    ['date', /^(date|posting date|entry date|accounting date)$/, 'header names when'],
    ['entry', /^(journal entry|entry|move|voucher|reference|journal)$/, 'header names the entry'],
    ['label', /^(label|memo|narration|description)$/, 'header names what the line was for'],
  ])
}

/** R5a: payroll by department (or class or cost centre): people, hours paid, wages and the employer's costs on them. */
export function payrollRoles(headers: string[]): Record<string, Proposal<string>> {
  return rolesBy(headers, [
    ['department', /^(department|dept|class|cost cent(re|er)|location|division)$/, 'header names the department'],
    ['employees', /^(employees|headcount|head count|staff|people|number of employees)$/, 'header names how many people'],
    ['hours', /^(hours|hours paid|paid hours|hours worked|total hours)$/, 'header names the hours paid'],
    ['wages', /^(gross wages|gross pay|wages|salaries( and wages)?|wages and salaries|gross)$/, 'header names the wages'],
    // R6.14 item 5: "Labor burden" is the employer's costs on wages as many payroll reports head it.
    ['benefits', /^(benefits.*|employer (taxes|contributions).*|payroll taxes.*|fringe.*|(labou?r )?burden.*)$/, "header names the employer's costs on wages"],
  ])
}

/** R5a: a fixed-asset list as IRS Form 4562 Part III lays it out: each asset, when in service, its basis, and this year's depreciation. */
export function assetRoles(headers: string[]): Record<string, Proposal<string>> {
  return rolesBy(headers, [
    ['description', /^(description( of property)?|asset|asset name|property|classification of property)$/, 'header names the asset'],
    ['placed', /^((date|month and year) placed in service|placed in service|in service( date)?|date acquired|acquisition date)$/, 'header names when it was placed in service'],
    ['basis', /^(cost( or other basis)?|basis( for depreciation)?|cost basis|depreciable basis)$/, 'header names its basis'],
    ['recovery', /^(recovery period|life|useful life|years)$/, 'header names its recovery period'],
    ['method', /^method$/, 'header names the method'],
    ['convention', /^convention$/, 'header names the convention'],
    ['depreciation', /^(depreciation( deduction| this year| expense| for the year)?|current (year )?depreciation)$/, "header names this year's depreciation"],
    // Plan item 2: where each machine sits, its power and its maintenance plan, when the list has them (optional).
    ['place', /^(location|department|cost cent(er|re)|work cent(er|re)|place)$/, 'header names where it sits'],
    ['power_kw', /^(rated power|connected load|power|rated load)( kw)?$/, 'header names its rated power'],
    ['load_factor', /^(load factor|average load( factor)?)$/, 'header names its load factor'],
    ['hours_share', /^(share of (its|the) place s hours|share of hours|hours share)$/, "header names its share of the place's hours"],
    ['maintenance_plan', /^(maintenance plan|preventive maintenance( plan)?|pm plan|service plan)$/, 'header names its maintenance plan'],
    ['maintenance_year', /^(planned maintenance|maintenance plan cost|planned maintenance cost)( a year| per year)?$/, 'header names what its maintenance plan costs a year'],
  ])
}

/** Odoo's journal items export (account.move.line), its field labels as headers: read as Odoo wrote it (C2.11). */
const ODOO_JOURNAL = ['date', 'journal entry', 'journal', 'account', 'partner', 'label', 'debit', 'credit', 'balance']
export const isOdooJournal = (t: Table) => { const hs = t.headers.map(low); return hs.length === ODOO_JOURNAL.length && ODOO_JOURNAL.every((h) => hs.includes(h)) }

function spendKind(t: Table): Proposal<Kind> | null {
  if (isOdooJournal(t)) return { value: 'spend_by_account', reason: "Odoo's journal items export (Date, Journal Entry, Account, Debit, Credit)", sure: true }
  const has = (roles: Record<string, Proposal<string>>, ...r: string[]) => { const v = new Set(Object.values(roles).map((x) => x.value)); return r.every((x) => v.has(x)) }
  const asset = assetRoles(t.headers)
  if (has(asset, 'description', 'basis', 'depreciation') && (has(asset, 'placed') || has(asset, 'recovery'))) {
    return { value: 'asset_list', reason: "a fixed-asset list: each asset, its basis and this year's depreciation (IRS Form 4562's columns)", sure: false }
  }
  const pay = payrollRoles(t.headers)
  if (has(pay, 'department', 'wages')) return { value: 'payroll_summary', reason: 'payroll by department: each department and its wages', sure: false }
  const spend = spendRoles(t.headers)
  if ((has(spend, 'account') || has(spend, 'account_name')) && (has(spend, 'amount') || has(spend, 'debit', 'credit'))) {
    return { value: 'spend_by_account', reason: has(spend, 'date', 'debit', 'credit') ? 'journal items: a date, an account, debit and credit on every row' : 'spend by account: each account and its amount (a profit and loss or trial balance)', sure: false }
  }
  // T9: a ledger whose headers the rules above do not name (a general ledger's signed amounts by fund and agency).
  const ledger = ledgerRoles(t)
  if (ledger) return { value: 'spend_by_account', reason: has(ledger, 'debit', 'credit') ? 'it has an account and a debit and a credit column' : 'it has an account and one amount a row, with debits above zero and credits below', sure: false }
  return null
}
/** T9: a ledger's columns: those the spend rules name, and what else a ledger is read by (its fund, its company or agency). */
function spendOrLedgerRoles(t: Table): Record<string, Proposal<string>> {
  const named = spendRoles(t.headers), taken = new Set(Object.values(named).map((r) => r.value))
  const more = Object.entries(ledgerRoles(t) ?? {}).filter(([h, r]) => !(h in named) && !taken.has(r.value))
  return { ...named, ...Object.fromEntries(more) }
}

export function proposeKind(t: Table, profiles: ColumnProfile[]): Proposal<Kind> {
  const hs = new Set(t.headers.map(low))
  const has = (...names: string[]) => names.every((n) => hs.has(n))
  if (isOdooFormat(t)) {
    if ([...hs].some((h) => h.startsWith('bom lines/'))) return { value: 'bom', reason: "Odoo's bill-of-materials export (BoM Lines/... field paths)", sure: true }
    if (has('operation') && (hs.has('manual duration') || hs.has('work center/work center'))) return { value: 'routing', reason: "Odoo's operations export (Operation, Work Center, Manual Duration)", sure: true }
    if (has('work center', 'cost per hour')) return { value: 'work_centers', reason: "Odoo's work centres export (Work Center, Cost per hour)", sure: true }
    if (has('work center', 'duration', 'loss reason')) return { value: 'work_center_time', reason: "Odoo's work-centre time tracking export (Work Center, Loss Reason, Duration)", sure: true }
    if (hs.has('quantity to produce')) return { value: 'production_orders', reason: "Odoo's manufacturing orders export (Quantity To Produce, State)", sure: true }
    if (has('internal reference', 'name') && (hs.has('cost') || hs.has('weight'))) return { value: 'item_master', reason: "Odoo's products export (Internal Reference, Name, Cost, Weight)", sure: true }
  }
  // An assessment's recommendations (Stage 5): RECC's own columns, the cut's id, its ARC code, its cost and a resource saved.
  const recc = new Set(Object.values(recommendationRoles(t.headers)).map((r) => r.value))
  if (['ref', 'arc', 'cost', 'resource_1', 'saved_1'].every((r) => recc.has(r))) {
    return { value: 'recommendations', reason: "an energy assessment's recommended cuts in DOE ITAC's own columns (SUPERID, ARC2, IMPCOST, PSOURCCODE, PSAVED)", sure: true }
  }
  // Doc 14 item 3: a purchases ledger (who from, the account or item, each line's amount, how much or a rate, and when)
  // is asked about before the spend rules, which would read its account and amount columns as a profit and loss (and
  // pool the same dollars twice).
  const bought = new Set(Object.values(purchaseRoles(t.headers)).map((r) => r.value))
  if (bought.has('vendor') && bought.has('amount') && (bought.has('account') || bought.has('item')) && (bought.has('quantity') || bought.has('unit_price') || bought.has('item')) && (bought.has('date') || (bought.has('bill_number') && bought.has('account')))) {
    return { value: 'purchases', reason: 'a purchases ledger: a supplier, what was bought and its amount on every line', sure: false }
  }
  // R5a: a spend file (accounts, payroll by department, a fixed-asset list), read only.
  const spend = spendKind(t)
  if (spend) return spend
  // A distributor's order: per-line availability or backorders, an order index, extended prices.
  const orderSignals = ['backorder', 'available', 'customer reference', 'index'].filter((n) => hs.has(n))
  const distributorCode = profiles.find((p) => p.samples.some((s) => /-ND$/i.test(s)))
  if (orderSignals.length >= 2 || (orderSignals.length >= 1 && distributorCode)) {
    return {
      value: 'distributor_order',
      reason: `an order export, not a recipe: it has ${orderSignals.map((s) => `"${s}"`).join(', ')}${distributorCode ? ` and distributor part numbers (${distributorCode.samples[0]})` : ''}`,
      sure: true,
    }
  }
  // T4, C1: a refrigerant, freight or travel log: a day on every row, and the gas put in, the load and distance, or the trip.
  const activity = activityLogOf(Object.values(activityRoles(t.headers)).map((r) => r.value))
  if (activity) {
    const said = { refrigerant: 'it has the columns of a refrigerant log: the day, the gas and how much was put in', freight: 'it has the columns of a freight log: the day, the weight and the distance', travel: 'it has the columns of a travel log: the day, the distance and how' }[activity]
    return { value: 'activity_log', reason: `${said}, on every row`, sure: false }
  }
  // A production log: what was made, how much, and a year or dates; no cost on the row (that is a bill or an order).
  const made = new Set(Object.values(productionRoles(t.headers)).map((r) => r.value))
  const billish = Object.values(billLogRoles(t.headers)).some((r) => ['amount', 'energy_amount'].includes(r.value))
  if (made.has('product') && made.has('quantity') && (made.has('year') || made.has('start')) && !billish) {
    return { value: 'production_log', reason: 'a production log: what was made, how much, and when, on every row', sure: false }
  }
  const roles = namedRoles(t, profiles, 'bom')
  const named = new Set(Object.values(roles).map((r) => r.value))
  if (named.has('part_number') && named.has('quantity')) {
    return { value: 'bom', reason: 'a parts list: it has a column of part numbers and a column of quantities', sure: named.has('unit_price') || named.has('group') }
  }
  if (named.has('product') && named.has('name') && named.has('quantity') && !named.has('minutes')) {
    return { value: 'bom', reason: 'a parts list by product: the product made, each part and how much of it goes into one', sure: false }
  }
  if (named.has('operation') && (named.has('minutes') || named.has('work_centre'))) return { value: 'routing', reason: 'operations with times or work centres', sure: false }
  const bill = new Set(Object.values(billLogRoles(t.headers)).map((r) => r.value))
  if ((bill.has('period_end') || bill.has('bill_date') || bill.has('year')) && bill.has('quantity') && (bill.has('amount') || bill.has('energy_amount'))) {
    return { value: 'utility_bill', reason: 'a log of bills: a service period or bill date, a quantity and charges on every row', sure: false }
  }
  // T3: last, so nothing the rules above know changes: how many of each part, with or without a price or part numbers.
  const ordinary = ordinaryPartsList(t, profiles, fillPartsList(t, profiles, roles))
  if (ordinary) return { value: 'bom', reason: ordinary, sure: false }
  if (t.beside) return { value: 'unknown', reason: `two lists stand side by side on this sheet ("${t.beside}" is the amount of the second). Put one under the other, or each on its own sheet, and drop the file again`, sure: false }
  return { value: 'unknown', reason: 'no rule recognised this table', sure: false }
}

/**
 * What a bill log's row is for, from its own words (SITE-1): the meter's service and the charge. "Total yearly
 * electricity demand" is electricity, demand; "fees" are a fee; a fuel is its energy. A diesel bill is read as
 * distillate fuel oil No. 2, the same fuel (EPA Hub 2025: 0.138 MMBtu/gal x 73.96 = 10.21 kg CO2 per gallon). Null when
 * no rule knows the words.
 */
/**
 * ITAC's production level units (PRODUNITS), decoded by discovery 2026-12-03 from DOE's IAC database pages, each matched
 * to the same record's production level in ITAC_Database_20260830.xlsx (15 records, all agree; answer set
 * research/v2/redesign/answer-sets/itac-tt0355-gt1003.md). Code 6 is thousand feet, and ITAC does not say whether linear
 * or square: the unit says "thousand feet", never square feet. A code not listed here stays a code.
 */
export const ITAC_PRODUCTION_UNITS: Record<string, { unit: string; note?: string }> = {
  '1': { unit: 'pieces' }, '2': { unit: 'pounds' }, '3': { unit: 'tons' }, '5': { unit: 'thousand gallons' },
  '6': { unit: 'thousand feet', note: 'ITAC does not say whether linear or square feet' },
}

/** A unit as a screen says it: "thousand feet" adds that the records do not say linear or square (never square feet). */
export function unitWords(unit: string | null | undefined): string | null {
  if (!unit) return null
  return unit === 'thousand feet' ? 'thousand feet (the records do not say linear or square)' : unit
}

export function serviceOf(text: string): { service_kind: string; charge: 'energy' | 'demand' | 'fee'; said: string } | null {
  const w = ` ${low(text).replace(/[^a-z0-9#.]+/g, ' ')} `
  // A charge that does not grow with use is a fee: a customer, service or meter charge, a utility's basic facilities
  // or base charge, a rider (Fayetteville PWC's utility line relocation rider), fees and taxes.
  const charge = / demand /.test(w) ? 'demand' : / (fees?|taxes|tax|fixed|customer charge|service charge|meter charge|basic facilit(y|ies)( charge)?|base charge|availability charge|minimum charge|rider) /.test(w) ? 'fee' : 'energy'
  const kinds: Array<[RegExp, string, string]> = [
    [/ (electricity|electric|power|kwh) /, 'electricity', 'electricity'],
    [/ (natural gas|natrual gas|gas) /, 'naturalGas', 'natural gas'],
    [/ (lpg|liquefied petroleum gas(es)?) /, 'lpg', 'LPG'],
    [/ propane /, 'propane', 'propane'],
    [/ diesel /, 'fuelOil2', 'diesel, read as fuel oil No. 2'],
    [/ (#2 fuel oil|no. 2 fuel oil|fuel oil no. 2|fuel oil #2|no 2 fuel oil|distillate|heating oil|fuel oil) /, 'fuelOil2', 'fuel oil No. 2'],
    [/ steam /, 'steam', 'steam'],
    [/ (sewer|sewerage|wastewater) /, 'sewerage', 'sewerage'],
    [/ water /, 'water', 'water'],
    [/ (refuse|trash|garbage|solid waste) /, 'refuse', 'refuse'],
  ]
  const hit = kinds.find(([re]) => re.test(w))
  if (!hit) return null
  return { service_kind: hit[1], charge: hit[1] === 'electricity' ? charge : charge === 'fee' ? 'fee' : 'energy', said: hit[2] }
}

/** Each column's role, with the reason; columns no rule names are left out (kept as data). */
export function proposeRoles(t: Table, profiles: ColumnProfile[], kind: Kind): Record<string, Proposal<string>> {
  const roles = namedRoles(t, profiles, kind)
  // A parts list for one product: the columns the rules left alone, by their words and values (T3). A sheet with a
  // product column, and Odoo's own export, keep what their rules gave.
  return kind === 'bom' && profiles.length && !isOdooExport(t) && !Object.values(roles).some((r) => r.value === 'product') ? fillPartsList(t, profiles, roles) : roles
}

function namedRoles(t: Table, profiles: ColumnProfile[], kind: Kind): Record<string, Proposal<string>> {
  if (kind === 'utility_bill') return billLogRoles(t.headers)
  if (kind === 'production_log') return productionRoles(t.headers)
  if (kind === 'recommendations') return recommendationRoles(t.headers)
  if (kind === 'activity_log') return activityRoles(t.headers)
  if (kind === 'spend_by_account') return isOdooJournal(t) ? Object.fromEntries(Object.entries(spendRoles(t.headers)).map(([h, p]) => [h, { ...p, reason: `Odoo export field "${h}"`, sure: true }])) : spendOrLedgerRoles(t)
  if (kind === 'payroll_summary') return payrollRoles(t.headers)
  if (kind === 'asset_list') return assetRoles(t.headers)
  if (kind === 'purchases') return purchaseRoles(t.headers)
  const out: Record<string, Proposal<string>> = {}
  // An Odoo export of these kinds: every header one of Odoo's labels, or Odoo's own field paths ("Work Center/Work Center")
  // beside an extra column. R5: one plain word Odoo also uses ("Operation") no longer makes a plant's own routing sheet
  // an Odoo export, which read only that column and dropped its product, step, work centre and minutes.
  const odooOwn = t.headers.every((h) => ODOO[low(h)]) || t.headers.some((h) => h.includes('/') && ODOO[low(h)])
  if (isOdooExport(t) || ['routing', 'work_centers', 'item_master', 'production_orders', 'work_center_time'].includes(kind) && odooOwn) {
    for (const h of t.headers) {
      let role = ODOO[low(h)]
      if (!role) continue
      // On a BOM export the header row's unit is the product's, not a line's.
      if (kind === 'bom' && low(h) === 'unit/unit name') role = 'product_unit'
      out[h] = { value: role, reason: `Odoo export field "${h}"`, sure: true }
    }
    return out
  }
  const byHeader = new Map(profiles.map((p) => [p.header, p]))
  const free = new Set(t.headers.filter((h) => h !== outlineColumn(t)))
  const take = (h: string, value: string, reason: string, sure = true) => {
    out[h] = { value, reason, sure }
    free.delete(h)
  }
  const find = (test: (h: string, p: ColumnProfile) => boolean) => [...free].find((h) => test(low(h), byHeader.get(h)!))

  const url = find((_, p) => share(p, p.url) > 0.8 && !(t.rows.length >= 200 && p.filled < 0.02 * t.rows.length))
  if (url) take(url, 'url', 'its values are web links')
  // Two part numbers side by side: the maker's and the seller's.
  const maker = find((h) => /manufacturer|mfr|mpn/.test(h) && /part|number|no|\bref/.test(h))
  if (maker) take(maker, 'manufacturer_part_number', 'header names the manufacturer\'s part number')
  // R5: a sheet with a product column lists parts for several products; there a "Part" of names is each line's part
  // (its name, below), not a key. A one-product list keeps "Part" as its key, codes or names, as before.
  const byProduct = t.headers.some((h) => /^(product|product name|finished (good|product)|item made|made item|parent( item)?)$/.test(low(h)))
  // Never the column that only numbers the lines ("Item no." 1, 2, 3), which hid the real part number beside it.
  const numbered = (h: string) => /part|sku|item/.test(h) && /#|no\b|num|number|code|^sku$/.test(h)
  // The list's own number for each part ("id", a different code on every line) goes before the number its seller gives it.
  const sellers = (h: string) => /dist|supplier|vendor|seller/.test(h) && numbered(h), sold = kind === 'bom' ? find(sellers) : undefined
  const own = sold ? find((h, p) => /^(part |item |component )?id$/.test(h) && !numbersItsLines(t, p.header) && p.filled >= 0.9 * t.rows.length && p.distinct === p.filled && t.rows.every((r) => !/\s/.test((r.cells[p.header] ?? '').trim()))) ?? find((h, p) => numbered(h) && !sellers(h) && !numbersItsLines(t, p.header) && p.filled >= 0.5 * t.rows.length) : undefined
  if (sold && own) { take(own, 'part_number', "the list's own number for each part, beside its supplier's"); take(sold, 'supplier_part_number', "header names the supplier's part number") }
  // On a long list, a heading for a number that hardly any line fills in names none of them.
  const first = own ? undefined : find((h, p) => !(t.rows.length >= 200 && p.filled < 0.1 * t.rows.length) && !numbersItsLines(t, p.header) && (numbered(h) || (h === 'part' && !byProduct) || (/^part/.test(h) && share(p, p.code) > 0.8)))
  // A plain "Part" may hold the kind or the value of each part ("C", "0.1uF"), several parts to each: beside it, a heading that
  // says number is the number; with none, such a column is no number at all.
  const plain = kind === 'bom' && !!first && A_PLAIN_PART.test(low(first))
  const part = (plain ? find((h, p) => numbered(h) && !/dist|supplier|vendor|seller/.test(h) && !numbersItsLines(t, p.header) && p.filled >= 0.5 * t.rows.length) : undefined) ?? (plain && onlyAKind(t, first!) ? undefined : first)
  // On a list with levels every line is a "product" of the system that printed it: its reference is its part number, and its name its own.
  const nested = kind === 'bom' && hasLevels(t)
  const ref = nested && !part && !own ? find((h, p) => /^(product|item|component|internal) (ref|reference|code)\.?$/.test(h) && p.filled >= 0.5 * t.rows.length) : undefined
  if (ref) take(ref, 'part_number', "header names each line's reference, on a list that gives its levels")
  if (part) {
    const seller = maker && byHeader.get(part)!.samples.some((s) => /-ND$/i.test(s))
    const coded = share(byHeader.get(part)!, byHeader.get(part)!.code) > 0.5
    take(part, seller ? 'supplier_part_number' : 'part_number', seller ? 'part numbers with the distributor\'s -ND suffix, beside the maker\'s' : coded ? 'header names a part number and its values are codes' : "header says Part: each line's part, as the sheet names it")
  }
  // R5: a plant's own routing or parts sheet, kept by hand: its plain headers name the product made, the step's number,
  // the operation (on a parts list, the one a part is used at), the work centre, minutes and the unit. Only Odoo's own
  // field paths named these before, so "Product" fell to the text guesses below (a description) and a routing sheet
  // was no kind at all. Each rule asks for the header's words and values of the right sort.
  const text = (p: ColumnProfile) => share(p, p.numeric) === 0 && p.filled > 0
  const product = find((h, p) => /^(product|product name|finished (good|product)|item made|made item|parent( item)?)$/.test(h) && text(p))
  const lineName = nested && product && /^product( name)?$/.test(low(product)) ? product : undefined
  if (lineName) take(lineName, 'name', "header names each line's part, on a list that gives its levels")
  else if (product) take(product, 'product', 'header names the product made, and every value is a name')
  const seq = find((h, p) => /^(step|step no\.?|step number|seq|seq\.|sequence|op no\.?|op #|operation no\.?|operation number)$/.test(h) && share(p, p.integer) === 1)
  if (seq) take(seq, 'sequence', "header names the step's number, and every value is a whole number")
  const wcCol = find((h, p) => /^work ?cent(er|re)s?$|^workcent(er|re)$/.test(h) && text(p))
  if (wcCol) take(wcCol, 'work_centre', 'header names the work centre')
  const opCol = find((h, p) => /^(operation|operation name|process|step name|used at|used in|consumed (at|in)( operation)?)$/.test(h) && text(p))
  if (opCol) take(opCol, 'operation', /used|consumed/.test(low(opCol)) ? 'header names the operation the part is used at' : 'header names the operation')
  const minCol = find((h, p) => /\bmin(ute)?s?\b|cycle time|run time/.test(h) && !/setup|set-up|clean|\((s|secs?|seconds?)\)|\bseconds?\b/.test(h) && share(p, p.numeric) === 1)
  if (minCol) take(minCol, 'minutes', 'header names minutes, and every value is a number')
  const unitCol = find((h, p) => /^(unit|units|uom|u\/m|unit of measure)$/.test(h) && text(p))
  const total = (h: string, p: ColumnProfile) => /extended|ext\b|line total|total/.test(h) && !/qty|quantity/.test(h) && !NO_MONEY.test(h) && share(p, p.numeric) > 0.9
  // Of several totals of cost, the one that is another of them and more: "Total mfg cost" is the direct cost and the indirect. A line
  // that gives neither of the two (the list's own total, said again under it) says nothing of it.
  const totals = [...free].filter((h) => total(low(h), byHeader.get(h)!)), amountOf = (h: string) => t.rows.map((r) => toNumber(r.cells[h] ?? '') ?? 0)
  const costs = totals.length > 2 ? totals.filter((h) => /cost/.test(low(h))).map((h) => ({ h, v: amountOf(h) })) : []
  const all = costs.find((c) => costs.some((a) => costs.some((b) => a !== b && a !== c && b !== c && a.v.some(Boolean) && b.v.some(Boolean) && c.v.every((x, i) => (!a.v[i] && !b.v[i]) || Math.abs(x - a.v[i] - b.v[i]) <= 0.005 + 1e-6 * Math.abs(x)))))
  const ext = all?.h ?? totals[0]
  if (ext) take(ext, 'extended_price', 'header says extended or total and its values are amounts')
  // A multiplier only beside a quantity: a sheet whose one number column is "Qty per unit" gives each part's quantity
  // (R6.14 item 5: renamed from "Quantity per piece", it was read as a multiplier with no quantity, so no kind at all).
  const isMult = (h: string, p: ColumnProfile) => /multiplier|assemblies|qty per (rover|product|unit)|per product/.test(h) && share(p, p.numeric) === 1
  const isQty = (h: string, p: ColumnProfile) => /qty|quantity|req|count|#|number of/.test(h) && share(p, p.numeric) === 1
  const mult = [...free].find((h) => isMult(low(h), byHeader.get(h)!) && [...free].some((o) => o !== h && isQty(low(o), byHeader.get(o)!) && !isMult(low(o), byHeader.get(o)!)))
  if (mult) take(mult, 'group_multiplier', 'header says multiplier: how many of the group the product has')
  // A price column: the header says price (any precision, as distributors quote 0.16400), or cost/each/pp with money values.
  // Of several, the one that says it is for one ("Unit Cost"); a cost paid once ("Fixed Cost", "Tooling cost") is the price of none (T6-closed-file-5.md).
  const isPrice = (h: string, p: ColumnProfile) => share(p, p.numeric) > 0.9 && (/price/.test(h) || (/cost|\bpp\b|each/.test(h) && !isNoMoney(h) && share(p, p.money) > 0.5))
  const price = find((h, p) => isPrice(h, p) && /\bunit\b|\beach\b|\bea\b|\bper\b|\bpp\b/.test(h)) ?? find((h, p) => isPrice(h, p) && !PAID_ONCE.test(h) && !(ext && manyCosts(t)))
  if (price) take(price, 'unit_price', 'header names a price or cost and its values are amounts')
  // A bare "#" is as often the line's own number, so any heading that says how many goes before it.
  const counts = (words: RegExp) => find((h, p) => words.test(h) && share(p, p.numeric) === 1 && (/qty|quantity/.test(h) || !numbersItsLines(t, p.header)))
  const qty = counts(/qty|quantity|req|count|number of/) ?? (t.headers.some((h) => /^(pcs|pieces|no\.? off)\.?$/.test(low(h))) ? undefined : counts(/#/))
  if (qty) take(qty, 'quantity', share(byHeader.get(qty)!, byHeader.get(qty)!.fractionLt1) > 0 ? 'header names a quantity; some are fractions of a purchase unit (0.5)' : 'header names a quantity and every value is a number')
  if (unitCol && free.has(unitCol)) take(unitCol, 'unit', "header names the unit each quantity is in")
  // A column of reference designators (C2.10): "Designator", "Reference", "Ref", "RefDes". It is never a name or a
  // description; with no quantity column the parts list counts one part for each designator in it.
  // By its values too: "Circuit Reference" over "R1, R2" is one, and "Reference" over "Line switch, Knobs" is not (T6-reader-batch.md).
  const marks = (h: string) => marksShare(t, h)
  const des = find((h, p) => /^(?:ref(?:erence)?\.?\s*)?designators?$|^ref(?:erence)?(?:s|\(s\))?\.?$|^ref\s*des$/.test(h.trim()) && (p.filled === 0 || marks(p.header) >= 0.2)) ??
    find((h, p) => /\b(ref(erence)?s?|designators?|locations?|positions?)\b/.test(h) && !/customer|client|order/.test(h) && marks(p.header) >= 0.6)
  if (des) take(des, 'reference_designators', 'header names the reference designators (R1, C3, SW5)')
  const group = find((h, p) => /assembly|assy|group|section|subassembly/.test(h) && !/\b(notes?|remarks?|comments?|process)\b/.test(h) && share(p, p.numeric) === 0 && p.distinct <= Math.max(2, p.filled / 3) && !t.rows.every((r) => saysIfFitted(r.cells[p.header] ?? '')))
  if (group) take(group, 'group', 'a few repeated names: the assembly each line belongs to')
  // R5: a parts list by product (no part numbers), "Part" or "Component" holding names: each line's part, by its name.
  if (product && !lineName) {
    const partName = find((h, p) => /^(part|parts|part name|component|component name|item|material)$/.test(h) && text(p))
    if (partName) take(partName, 'name', 'header names the part, and its values are names, not codes')
  }
  // Two text columns of names: the shorter is the name, the longer the description.
  const texts = [...free].map((h) => byHeader.get(h)!).filter((p) => share(p, p.numeric) === 0 && p.filled > 0 && p.url === 0 && t.rows.some((r) => told(r.cells[p.header])))
  // Who makes or sells a part, its footprint, or what is still to settle about it is never what it is (T6-reader-batch.md).
  const says = texts.filter((p) => !notItsName(p.header) && marks(p.header) < 0.5)
  const mostly = (p: ColumnProfile) => p.filled > 0 && p.url === 0 && share(p, p.numeric) <= 0.2
  const desc = texts.find((p) => /desc|long/.test(low(p.header))) ?? [...free].map((h) => byHeader.get(h)!).find((p) => /\bdesc/.test(low(p.header)) && mostly(p)) ?? (!lineName && texts.length >= 2 && says.length >= 2 ? [...says].sort((a, b) => b.meanLength - a.meanLength)[0] : undefined)
  if (desc) take(desc.header, 'description', /desc|long/.test(low(desc.header)) ? 'header says description' : 'the longer of the text columns')
  const nm = [...free].map((h) => byHeader.get(h)!).find((p) => share(p, p.numeric) === 0 && p.filled > 0 && /name|short/.test(low(p.header)) && !notItsName(p.header) && !/\b(num|no|number|code|id)\b|#/.test(low(p.header)))
  if (nm && !lineName) take(nm.header, 'name', 'header says name')
  return out
}
