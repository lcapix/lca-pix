/**
 * Two record questions (02): S6, which records do we have for each centre and month, and what is missing; R2, does the
 * model tie to what was paid and metered, by item, by centre and for the whole plant, with a named "not explained"
 * line. Both read only what the company dropped and confirmed: the site's ITAC record, Odoo's manufacturing orders,
 * work-centre time logs, work centres and products, and dated bills. Nothing is filled in where a record is missing;
 * the gap is named with what it blocks and what would fill it.
 */
import Decimal from 'decimal.js'
import type { ProductResult } from '@/lib/model/types'
import { fileState, linesLoaded } from './files'
import { madeCount, productAnswer, savedOrWhy } from './products'
import { productCheck, siteCheck, withheld } from '@/lib/checks/verdict'
import { siteAnswer } from './site'
import type { Product, Workspace, WsFile } from './types'

const D = (x: Decimal.Value) => new Decimal(x)
const SITE = 'Whole site'
const stated = (ws: Workspace, kind: string): WsFile[] => ws.files.filter((f) => f.result.status === 'stated' && f.result.kind.value === kind && fileState(f) === 'stated')
const month = (v: unknown) => { const m = /^(\d{4})-(\d{2})/.exec(String(v ?? '')); return m ? `${m[1]}-${m[2]}` : null }
const DATE_KEYS = ['issue_date', 'invoice_date', 'period_start', 'period_end', 'statement_date', 'shipped_date']
/** A bill longer than this many days is not a month's bill: a year's total (the ITAC record, a yearly log) has no months. */
const MONTHLY_DAYS = 35
const isoDay = (v: unknown) => (/^\d{4}-\d{2}-\d{2}/.test(String(v ?? '')) ? String(v).slice(0, 10) : null)
const spanDays = (a: string, b: string) => Math.round((Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10)) - Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10))) / -86400000) + 1
/** Every month a period touches, first to last ("2024-01" to "2024-12"). */
const monthsOf = (a: string, b: string) => {
  const out: string[] = []
  for (let y = +a.slice(0, 4), m = +a.slice(5, 7); y < +b.slice(0, 4) || (y === +b.slice(0, 4) && m <= +b.slice(5, 7)); m === 12 ? (y++, m = 1) : m++) out.push(`${y}-${String(m).padStart(2, '0')}`)
  return out
}

interface Order { product: string; quantity: number; month: string | null; ref: string; file: string }
interface Log { centre: string; minutes: number; productive: boolean; loss: string; month: string | null; workOrder: string | null; ref: string; file: string }

function ordersDone(ws: Workspace): Order[] {
  return stated(ws, 'production_orders').flatMap((f) => f.result.read.lines
    .filter((l) => String(l.fields.state ?? '').toLowerCase() === 'done')
    .map((l) => ({ product: String(l.fields.product ?? ''), quantity: Number(l.fields.quantity), month: month(l.fields.start), ref: String(l.fields.reference ?? l.ref), file: f.name })))
}
function timeLogs(ws: Workspace): Log[] {
  return stated(ws, 'work_center_time').flatMap((f) => f.result.read.lines.map((l) => ({
    centre: String(l.fields.work_centre), minutes: Number(l.fields.minutes), productive: String(l.fields.category ?? '').toLowerCase() === 'productive',
    loss: String(l.fields.loss ?? ''), month: month(l.fields.start), workOrder: l.fields.work_order ? String(l.fields.work_order) : null, ref: l.ref, file: f.name,
  })))
}
function centreRates(ws: Workspace): Map<string, { rate: Decimal; ref: string }> {
  const m = new Map<string, { rate: Decimal; ref: string }>()
  for (const f of stated(ws, 'work_centers')) for (const l of f.result.read.lines) {
    // An export that carries the centre's rate (Odoo's Cost per hour); else SAP's centre (WorkCenterHeader), rated by the
    // person on its Library item (SAP prices activities in cost accounting, not in the work-centre API).
    if (l.fields.rate_per_hour != null && l.fields.rate_per_hour !== '') { m.set(String(l.fields.work_centre), { rate: D(String(l.fields.rate_per_hour)), ref: l.ref }); continue }
    const lib = l.fields.WorkCenterInternalID != null ? ws.library[`wc-${String(l.fields.WorkCenterInternalID).trim()}`] : undefined
    const hourly = lib?.prices.find((p) => p.perUnit === 'h')
    if (lib && hourly) m.set(String(l.fields.WorkCenterDesc || l.fields.WorkCenter), { rate: D(hourly.value), ref: `${lib.name}: ${hourly.source.label}` })
  }
  return m
}

/** Minutes per one of the product at each centre (the operation's line), made parts opened and scaled. */
function minutesByCentre(res: ProductResult, scale = D(1), out = new Map<string, Decimal>()): Map<string, Decimal> {
  for (const o of res.operations) for (const i of o.inputs) {
    if (i.made) { minutesByCentre(i.made, scale.times(madeCount(i)), out); continue }
    if (i.quantity == null || !o.group) continue
    const per = i.unit === 'min' ? D(1) : i.unit === 'h' ? D(60) : null
    if (!per) continue
    out.set(o.group, (out.get(o.group) ?? D(0)).plus(D(i.quantity).times(per).times(scale)))
  }
  return out
}
/** An order names its product by name (an export) or by its material number (SAP). */
const productNamed = (ws: Workspace, name: string) => ws.products.find((p) => p.name === name) ?? ws.products.find((p) => p.itemId === name)

// ── S6: coverage by centre and month ───────────────────────────────────────

const SERVICE_WORDS: Record<string, string> = { electricity: 'Electricity', naturalGas: 'Natural gas', propane: 'Propane', fuelOil2: 'Fuel oil', lpg: 'LPG', water: 'Water', sewerage: 'Sewerage', refuse: 'Refuse', steam: 'Steam', heat: 'Heat', air: 'Compressed air', other: 'Other' }

export function coverageGrid(ws: Workspace) {
  const cells = new Map<string, Map<string, string[]>>()
  const put = (centre: string, m: string | null, what: string) => {
    if (!m) return
    if (!cells.has(centre)) cells.set(centre, new Map())
    const row = cells.get(centre)!
    row.set(m, [...(row.get(m) ?? []), what])
  }
  const centres = new Set<string>([SITE, ...centreRates(ws).keys()])
  const rec = ws.site.record
  // CHK-1: a site whose year comes from posted bills has its days from the check service (Site, Readiness and the
  // ledger checks say the same); "total only" is the DOE ITAC workbook's, a year's energy with no months.
  const fromBills = (ws.site.periodBills?.length ?? 0) > 0
  const annual = new Set<string>()
  if (rec && !fromBills) {
    const fy = Number(rec.plant.fiscalYear.value)
    for (let k = 1; k <= 12; k++) { const m = `${fy}-${String(k).padStart(2, '0')}`; annual.add(m); put(SITE, m, `energy: FY${fy} total only`) }
  }
  const monthlyEnergy = new Set<string>()
  // A line whose service period runs longer than a month (a year's total) is in every month it covers, said to be a
  // total only, and those months still miss energy by month: it is never filed under the month it starts in.
  const totalOnly = new Set<string>()
  for (const kind of ['utility_bill', 'invoice', 'credit_note', 'waste_manifest']) for (const f of stated(ws, kind)) {
    const ms = new Set(DATE_KEYS.map((k) => month(f.result.read.values[k])).filter(Boolean) as string[])
    const long = new Map<string, Set<string>>()
    for (const l of f.result.read.lines) {
      const a = isoDay(l.fields.period_start ?? l.fields.start), b = isoDay(l.fields.period_end ?? l.fields.end)
      if (a && b && spanDays(a, b) > MONTHLY_DAYS) { for (const m of monthsOf(a, b)) long.set(m, new Set([...(long.get(m) ?? []), `${a} to ${b}`])); continue }
      for (const k of ['start', 'date', 'period_start']) { const m = month(l.fields[k]); if (m) ms.add(m) }
    }
    if (long.size) for (const k of ['period_start', 'period_end']) { const m = month(f.result.read.values[k]); if (m && long.has(m)) ms.delete(m) }
    for (const m of ms) { put(SITE, m, `${kind.replace('_', ' ')}: ${f.name}`); if (kind === 'utility_bill') monthlyEnergy.add(m) }
    for (const [m, spans] of long) {
      put(SITE, m, `${kind.replace('_', ' ')}: ${f.name}, ${[...spans].join(', ')}, total only`)
      if (kind === 'utility_bill') { annual.add(m); totalOnly.add(m) }
    }
  }
  // The same for bills in the books that no dropped bill file gave (the ITAC record's year, posted as the year's bills):
  // one entry a month for the bills that share a period, by service.
  if (fromBills) {
    const spans = new Map<string, Set<string>>()
    for (const b of ws.site.periodBills!) if (b.start && b.end && spanDays(b.start, b.end) > MONTHLY_DAYS) {
      const k = `${b.start} to ${b.end}`
      spans.set(k, new Set([...(spans.get(k) ?? []), ((w) => (w === w.toUpperCase() ? w : w.toLowerCase()))(SERVICE_WORDS[b.service] ?? b.service)]))
    }
    for (const [k, services] of spans) for (const m of monthsOf(k.slice(0, 10), k.slice(-10))) {
      annual.add(m)
      if (!totalOnly.has(m)) put(SITE, m, `energy: the ${[...services].join(', ')} bills for ${k}, total only`)
    }
  }
  // Orders by product, centre and month (UI-4): "214 orders of MZ-FG-C990 (2,140 made)", not a line per order; the
  // orders whose product cannot be counted yet say why once, for the product.
  const orders = ordersDone(ws)
  const grouped = new Map<string, { centre: string; month: string | null; product: string; n: number; qty: Decimal; why: string | null }>()
  for (const o of orders) {
    const p = productNamed(ws, o.product)
    const s = p ? savedOrWhy(p) : null
    const at = s?.res ? [...minutesByCentre(s.res).keys()] : []
    const why = at.length ? null : s?.why ? `its product cannot be computed: ${s.why}` : 'no product with its routing yet'
    for (const c of at.length ? at : [SITE]) {
      if (at.length) centres.add(c)
      const k = `${c}|${o.month}|${o.product}`
      const g = grouped.get(k) ?? { centre: c, month: o.month, product: o.product, n: 0, qty: D(0), why }
      g.n++
      if (Number.isFinite(o.quantity)) g.qty = g.qty.plus(D(o.quantity))
      grouped.set(k, g)
    }
  }
  for (const g of grouped.values()) put(g.centre, g.month, `production: ${g.n === 1 ? '1 order' : `${g.n.toLocaleString('en-US')} orders`} of ${g.product} (${g.qty.toNumber().toLocaleString('en-US')} made)${g.why ? `; ${g.why}` : ''}`)
  const logs = timeLogs(ws)
  for (const l of logs) { centres.add(l.centre); put(l.centre, l.month, `time: ${D(l.minutes).toNumber().toLocaleString('en-US', { maximumFractionDigits: 0 })} min ${l.productive ? 'productive' : `lost (${l.loss})`}`) }
  const months = [...new Set([...cells.values()].flatMap((r) => [...r.keys()]))].sort()

  const gaps: Array<{ centre: string; month: string | null; what: string; blocks: string; fix: string }> = []
  const siteMonths = [...annual].filter((m) => !monthlyEnergy.has(m))
  if (siteMonths.length) gaps.push({ centre: SITE, month: `${siteMonths[0]} to ${siteMonths[siteMonths.length - 1]}`, what: 'energy by month', blocks: 'month-by-month carbon and the forecast backtest (it needs 24 months)', fix: 'the monthly utility bills, or the utility\'s Green Button download' })
  if (fromBills) for (const d of siteCheck(ws).days) for (const [i, g] of d.gapRanges.entries()) {
    gaps.push({ centre: SITE, month: `${d.gaps[i]} ${g.from.slice(0, 4)}`, what: `${SERVICE_WORDS[d.service] ?? d.service} bills`, blocks: 'those days in the month-by-month view, the site\'s year and its carbon', fix: g.after && g.before ? 'the bill between the two the books hold' : g.after ? 'the next bill' : 'the bill before the first the books hold' })
  }
  if (!rec && !monthlyEnergy.size && !annual.size) gaps.push({ centre: SITE, month: null, what: 'energy', blocks: 'scope 1 and 2, the site\'s cost, the plan and the forecast', fix: 'the DOE ITAC workbook (and which plant), or the utility bills' })
  for (const c of centres) {
    if (c === SITE) continue
    const row = cells.get(c)
    if (!row) { gaps.push({ centre: c, month: null, what: 'any record', blocks: 'the centre check', fix: 'the centre\'s time logs and the manufacturing orders that used it' }); continue }
    for (const [m, xs] of row) {
      const prod = xs.some((x) => x.startsWith('production')), time = xs.some((x) => x.startsWith('time') && x.includes('productive'))
      if (prod && !time) gaps.push({ centre: c, month: m, what: 'time logged', blocks: 'the centre check for the month', fix: 'the centre\'s time tracking export for the month' })
      if (time && !prod) gaps.push({ centre: c, month: m, what: 'production', blocks: 'explaining the time logged that month', fix: 'the month\'s done manufacturing orders' })
    }
  }
  return {
    question: 'Which records do we have for each centre and month, and what is missing?',
    months,
    rows: [...centres].map((c) => ({ centre: c, cells: Object.fromEntries(months.map((m) => [m, cells.get(c)?.get(m) ?? []])) })),
    gaps,
  }
}

// ── The company's own cost for a product (R2's item tie, MOD-7's gate) ────────

/**
 * What the records say one of each item costs: SAP's standard price per price unit (A_ProductValuation), by material
 * and valuation area (SAP values stock per plant) and by the material alone (its first valuation); an export's stored
 * cost by name.
 */
export function recordedCosts(ws: Workspace): Map<string, { cost: number; ref: string }> {
  const recorded = new Map<string, { cost: number; ref: string }>()
  // Only files whose lines this request loaded: SAP's item master runs to tens of megabytes, so the product screens do
  // not load it and their gate leaves the tie to Ties, which does (lib/workspace/sql.ts linesFor).
  for (const f of stated(ws, 'item_master')) if (linesLoaded(f)) for (const l of f.result.read.lines) {
    if (f.result.read.values.sap_entity === 'A_ProductValuation') {
      if (Number(l.fields.PriceUnitQty) > 0) {
        const v = { cost: Number(new Decimal(String(l.fields.StandardPrice)).div(String(l.fields.PriceUnitQty))), ref: `${l.ref}, SAP standard price at valuation area ${String(l.fields.ValuationArea ?? '')}` }
        recorded.set(`${l.fields.Product}@${l.fields.ValuationArea ?? ''}`, v)
        if (!recorded.has(String(l.fields.Product))) recorded.set(String(l.fields.Product), v)
      }
    } else if (f.result.read.values.sap_entity == null) recorded.set(String(l.fields.name), { cost: Number(l.fields.unit_cost), ref: l.ref })
  }
  return recorded
}

/** A product's own recorded cost: at the plant whose BOM makes it, else by name, else by material. */
export function recordedFor(recorded: Map<string, { cost: number; ref: string }>, p: Product): { cost: number; ref: string } | null {
  const plant = typeof p.answers?.sap_plant === 'string' ? p.answers.sap_plant : null
  return (plant ? recorded.get(`${p.itemId}@${plant}`) : undefined) ?? recorded.get(p.name) ?? recorded.get(p.itemId) ?? null
}

// ── R2: ties by item, centre and plant ─────────────────────────────────────

export function ties(ws: Workspace) {
  const rates = centreRates(ws)
  const orders = ordersDone(ws)
  const logs = timeLogs(ws)

  // Item: what the records say one costs, against the model's roll.
  const recorded = recordedCosts(ws)
  const site = ws.site.record ? siteAnswer(ws) : null
  // Prices carry 8 places: a remainder under half the last place shown is no difference.
  const gap = (a: Decimal, b: Decimal) => { const d = a.minus(b); return d.abs().lt('0.00005') ? '0.0000' : d.toFixed(4) }
  const items = ws.products.map((p) => {
    const s = savedOrWhy(p)
    if (!s.res) return { item: p.name, model: null, recorded: null, notExplained: null, basis: `cannot be computed: ${s.why}` }
    const r = recordedFor(recorded, p)
    // CHK-1: a product whose verdict holds its cost back (the mass check fails; no input priced, G3-3) has no model
    // figure to tie. Its carbon is not the tie's.
    const v = productCheck(ws, p, s.res, recorded)
    const held = withheld(v, 'cost')
    if (held) return { item: p.name, model: null, recorded: r ? D(r.cost).toFixed(4) : null, notExplained: null, basis: `no model figure: ${held.said}` }
    const model = D(s.res.cost)
    if (r) return { item: p.name, model: model.toFixed(4), recorded: D(r.cost).toFixed(4), notExplained: gap(D(r.cost), model), basis: `the item's stored cost (${r.ref}) against the model's roll` }
    if (p.unitsPerYear && site?.perUnit) return { item: p.name, model: model.toFixed(4), recorded: D(site.perUnit.paid.value).toFixed(4), notExplained: gap(D(site.perUnit.paid.value), model), basis: 'energy paid per unit in the site record against the model' }
    return { item: p.name, model: model.toFixed(4), recorded: null, notExplained: null, basis: 'no separate record of what one cost: the model\'s prices are the ones on its files' }
  })

  // Centre: productive time logged against the time the done orders need, at the centre's rate.
  const need = new Map<string, Decimal>(), used: string[] = []
  for (const o of orders) {
    const p = productNamed(ws, o.product)
    const s = p ? savedOrWhy(p) : null
    if (!s?.res) continue
    used.push(`${o.ref} (${o.quantity} ${o.product})`)
    for (const [c, mins] of minutesByCentre(s.res)) need.set(c, (need.get(c) ?? D(0)).plus(mins.times(o.quantity)))
  }
  const logged = new Map<string, Decimal>(), lost = new Map<string, Decimal>()
  for (const l of logs) (l.productive ? logged : lost).set(l.centre, ((l.productive ? logged : lost).get(l.centre) ?? D(0)).plus(l.minutes))
  const names = [...new Set([...need.keys(), ...logged.keys(), ...rates.keys()])]
  const centres = names.map((c) => {
    const rate = rates.get(c)?.rate ?? null
    const m = need.get(c) ?? D(0), lg = logged.get(c) ?? null
    const money = (mins: Decimal | null) => (mins && rate ? mins.div(60).times(rate).toFixed(2) : null)
    return {
      centre: c, ratePerHour: rate?.toFixed(2) ?? null,
      modelMinutes: m.toFixed(0), loggedMinutes: lg?.toFixed(0) ?? null, lostMinutes: lost.get(c)?.toFixed(2) ?? '0',
      model: money(m), logged: money(lg), notExplained: lg ? money(lg.minus(m)) : null, notExplainedMinutes: lg ? lg.minus(m).toFixed(0) : null,
    }
  }).filter((c) => c.modelMinutes !== '0' || c.loggedMinutes)

  // Plant: every record against what the products carry.
  const plant: Array<{ what: string; records: string; model: string; notExplained: string; basis: string }> = []
  // CHK-1: the same bill twice holds the site's energy back, so it is not tied either.
  if (site && !site.withheld.includes('energy')) plant.push({ what: 'Energy', records: site.reconciliation.records, model: site.reconciliation.allocated, notExplained: site.reconciliation.notAllocated, basis: `${ws.site.record!.source.file} against what the products carry for the year` })
  const withRates = centres.filter((c) => c.logged != null && c.model != null)
  if (withRates.length) {
    const sum = (k: 'logged' | 'model') => withRates.reduce((a, c) => a.plus(c[k] ?? 0), D(0))
    plant.push({ what: 'Work-centre time', records: sum('logged').toFixed(2), model: sum('model').toFixed(2), notExplained: sum('logged').minus(sum('model')).toFixed(2), basis: `productive time logged at the centres' rates against the done orders' time (${used.join(', ') || 'no done orders'})` })
  }
  return {
    question: 'Does the model tie to what was paid and metered, by item, by centre and for the whole plant?',
    items, centres, plant,
    notes: [
      logs.length && logs.every((l) => !l.workOrder) ? 'The time logs name no work order, so time is tied by centre over the whole period, not order by order.' : null,
      !orders.length ? 'No done manufacturing orders: the model needs no centre time to compare.' : null,
    ].filter(Boolean),
  }
}
