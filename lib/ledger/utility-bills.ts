// Utility bills (V2 Phase 2g, migrate-206). A utility bill is a bill from the
// utility for one meter over a service period, and each line keeps its
// charge type (energy, demand, fixed, fee, tax, credit), because each has its
// own driver: a kWh price moves the energy line, a peak moves the demand line,
// and the fixed charge moves with neither. The service period keeps both
// dates and the cost splits across months by service days.
//
// Green Button (NAESB ESPI) is the standard a utility exports a bill in: a
// UsageSummary gives the billing period (start in epoch seconds, duration in
// seconds), the bill total (billLastPeriod), the currency (ISO 4217 numeric,
// 840 for USD), the consumption, and one costAdditionalDetailLastPeriod per
// bill line, with its amount and unit cost in hundred-thousandths of the
// currency, the digits it rounds to, its item period and its itemKind. The
// Green Button Alliance's bill-mapping guide (read 2026-10-23) gives itemKind
// 1 energy generation fee, 2 energy delivery fee, 3 energy usage fee, 4
// administrative fee, 5 tax; UtilityAPI's Green Button documentation adds 6
// to 8 credits, 9 payment, 10 information. Lines from an earlier item period
// (the previous balance, the payment against it) are not this bill's charges.

import { z } from 'zod'
import { money, sum, toDb, type Money } from '@/lib/exact-money'
import { BooksError, type Conn } from './books'
import { enterBill } from './payables'

export const CHARGE_TYPES = ['energy', 'demand', 'fixed', 'fee', 'tax', 'credit', 'other'] as const
export type ChargeType = (typeof CHARGE_TYPES)[number]

// ── Green Button ──────────────────────────────────────────────────────────

/** ISO 4217 numeric codes for the currencies the books take. */
const ISO_4217: Record<string, string> = { '840': 'USD', '978': 'EUR', '124': 'CAD', '826': 'GBP', '036': 'AUD' }
export const BOOK_CURRENCIES = new Set(Object.values(ISO_4217))

export interface GreenButtonLine {
  note: string | null
  item_kind: number
  charge_type: ChargeType | null
  /** Dollars as billed: the item's amount rounded to its digits. */
  amount: string
  unit_cost: string | null
}

export interface GreenButtonBill {
  service_start: string
  service_end: string
  service_days: number
  currency: string
  total: string
  consumption: { value: number; unit: string } | null
  lines: GreenButtonLine[]
  /** Items of an earlier period (previous balance, payment), kept out of this bill. */
  left_out: Array<{ note: string | null; item_kind: number; amount: string }>
}

const tag = (name: string) => `<(?:[A-Za-z0-9_]+:)?${name}(?:\\s[^>]*)?>`
const close = (name: string) => `</(?:[A-Za-z0-9_]+:)?${name}>`
function block(text: string, name: string): string | null {
  return new RegExp(`${tag(name)}([\\s\\S]*?)${close(name)}`).exec(text)?.[1] ?? null
}
function blocks(text: string, name: string): string[] {
  return [...text.matchAll(new RegExp(`${tag(name)}([\\s\\S]*?)${close(name)}`, 'g'))].map((m) => m[1])
}
function value(text: string | null, name: string): string | null {
  if (!text) return null
  return new RegExp(`${tag(name)}\\s*([^<]*?)\\s*${close(name)}`).exec(text)?.[1] ?? null
}

/** An ESPI cost (hundred-thousandths of the currency) in the currency's units, rounded to `digits`. */
export function espiCost(raw: string, digits = 2): Money {
  return money(raw)!.div(100000).toDecimalPlaces(digits)
}

const isoDate = (d: Date) => d.toISOString().slice(0, 10)

export function chargeTypeOfItemKind(kind: number): ChargeType | null {
  if (kind >= 1 && kind <= 3) return 'energy'
  if (kind === 4) return 'fee'
  if (kind === 5) return 'tax'
  if (kind >= 6 && kind <= 8) return 'credit'
  return null // 9 payment, 10 information: not a charge
}

/**
 * Read a Green Button UsageSummary. The service period's first day is the
 * start's date at the feed's time offset (LocalTimeParameters tzOffset, in
 * seconds, when the file carries it; else UTC), and it runs for the
 * duration's whole days. The current lines must add up to the bill's total.
 */
export function parseUsageSummary(xml: string): GreenButtonBill {
  const summary = block(xml, 'UsageSummary')
  if (!summary) throw new BooksError('This is not a Green Button usage summary (no UsageSummary).')
  const period = block(summary, 'billingPeriod')
  const start = Number(value(period, 'start'))
  const duration = Number(value(period, 'duration'))
  if (!Number.isFinite(start) || !Number.isFinite(duration) || duration <= 0) throw new BooksError('The usage summary has no billing period.')
  const tzOffset = Number(value(block(xml, 'LocalTimeParameters'), 'tzOffset') ?? 0)
  const first = new Date((start + (Number.isFinite(tzOffset) ? tzOffset : 0)) * 1000)
  const firstDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), first.getUTCDate()))
  const days = Math.round(duration / 86400)
  const lastDay = new Date(firstDay.getTime() + (days - 1) * 86400000)
  const currencyCode = value(summary, 'currency') ?? '840'
  const currency = ISO_4217[currencyCode]
  if (!currency) throw new BooksError(`Currency ${currencyCode} (ISO 4217) is not one these books take.`)
  const totalRaw = value(summary, 'billLastPeriod')
  if (!totalRaw) throw new BooksError('The usage summary has no bill total (billLastPeriod).')
  const total = espiCost(totalRaw)
  const consumptionBlock = block(summary, 'overallConsumptionLastPeriod')
  let consumption: GreenButtonBill['consumption'] = null
  if (consumptionBlock) {
    const v = Number(value(consumptionBlock, 'value'))
    const p = Number(value(consumptionBlock, 'powerOfTenMultiplier') ?? 0)
    const uom = value(consumptionBlock, 'uom')
    // uom 72 is watt-hours (the guide's example: 347 at multiplier 3 is 347 kWh).
    consumption = uom === '72' ? { value: (v * 10 ** p) / 1000, unit: 'kWh' } : { value: v * 10 ** p, unit: `uom ${uom}` }
  }
  const lines: GreenButtonLine[] = []
  const leftOut: GreenButtonBill['left_out'] = []
  for (const item of blocks(summary, 'costAdditionalDetailLastPeriod')) {
    const kind = Number(value(item, 'itemKind'))
    const digits = Number(value(item, 'rounding') ?? 2)
    const amount = espiCost(value(item, 'amount') ?? '0', Number.isFinite(digits) ? digits : 2)
    const note = value(item, 'note')
    const itemStart = Number(value(block(item, 'itemPeriod'), 'start'))
    const type = chargeTypeOfItemKind(kind)
    if (itemStart !== start || type === null) {
      leftOut.push({ note, item_kind: kind, amount: toDb(amount, 2)! })
      continue
    }
    const unitCost = value(item, 'unitCost')
    lines.push({
      note,
      item_kind: kind,
      charge_type: type,
      amount: toDb(type === 'credit' ? amount.negated() : amount, 2)!,
      unit_cost: unitCost ? toDb(money(unitCost)!.div(100000), 5)! : null,
    })
  }
  const sumLines = sum(lines.map((l) => l.amount)) ?? money(0)!
  if (!sumLines.equals(total)) {
    throw new BooksError(`The bill's lines come to ${toDb(sumLines, 2)}, not its total ${toDb(total, 2)}: it cannot be read as it is.`)
  }
  return {
    service_start: isoDate(firstDay),
    service_end: isoDate(lastDay),
    service_days: days,
    currency,
    total: toDb(total, 2)!,
    consumption,
    lines,
    left_out: leftOut,
  }
}

// ── the service-day split ─────────────────────────────────────────────────

/**
 * A bill's amount across the months of its service period, by service days
 * (RIGOUR.md 3), exact to the cent: each month takes its share rounded half
 * up, and the last month takes what rounding left, so the parts add to the
 * whole. Both dates are inclusive.
 */
export function serviceDaySplit(amount: string, start: string, end: string): Array<{ month: string; days: number; amount: string }> {
  const s = new Date(`${start}T00:00:00Z`)
  const e = new Date(`${end}T00:00:00Z`)
  const total = Math.round((e.getTime() - s.getTime()) / 86400000) + 1
  if (total <= 0) throw new BooksError('The service period ends before it starts.')
  const months: Array<{ month: string; days: number }> = []
  for (let d = new Date(s); d <= e; d = new Date(d.getTime() + 86400000)) {
    const m = d.toISOString().slice(0, 7)
    const last = months[months.length - 1]
    if (last?.month === m) last.days++
    else months.push({ month: m, days: 1 })
  }
  const whole = money(amount)!
  let given = money(0)!
  return months.map((m, i) => {
    const part = i === months.length - 1 ? whole.minus(given) : whole.times(m.days).div(total).toDecimalPlaces(2)
    given = given.plus(part)
    return { month: m.month, days: m.days, amount: toDb(part, 2)! }
  })
}

// ── entering a utility bill ───────────────────────────────────────────────

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD')
export const UtilityBillBody = z
  .object({
    vendor_id: z.number().int().positive(),
    meter_id: z.number().int().positive(),
    bill_number: z.string().trim().min(1).max(60),
    bill_date: date,
    due_date: date.nullable().optional(),
    service_start: date.nullable().optional(),
    service_end: date.nullable().optional(),
    estimated_read: z.boolean().optional(),
    document_id: z.number().int().positive().nullable().optional(),
    memo: z.string().max(500).nullable().optional(),
    override_reason: z.string().trim().min(1).max(500).optional(),
    lines: z
      .array(
        z
          .object({
            charge_type: z.enum(CHARGE_TYPES),
            amount: z.union([z.string().regex(/^-?\d+(\.\d+)?$/), z.number()]),
            quantity: z.number().finite().nullable().optional(),
            unit: z.string().trim().min(1).max(20).nullable().optional(),
            description: z.string().trim().max(500).nullable().optional(),
            /** Default: by the meter's service kind and the charge type. */
            account_id: z.number().int().positive().optional(),
            cost_center_id: z.number().int().positive().nullable().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(200),
  })
  .strict()

/** The books' account a charge goes to by default, by the meter's service kind (the starting chart's numbers). */
export function defaultAccountNumber(serviceKind: string, charge: ChargeType): string | null {
  switch (serviceKind) {
    case 'electricity':
      return charge === 'energy' ? '5200' : charge === 'demand' ? '5210' : '5220'
    case 'naturalGas':
    case 'propane':
    case 'fuelOil2':
    case 'lpg':
      return '5300'
    case 'water':
    case 'sewerage':
      return '5400'
    case 'refuse':
      return '5500'
    default:
      return null
  }
}

/** Enter a utility bill for a meter: lines by charge type, posted to the meter's cost centre unless a line names one. */
export async function enterUtilityBill(conn: Conn, orgId: number, userId: number, b: z.infer<typeof UtilityBillBody>, how: { ledger?: boolean } = {}): Promise<number> {
  const [[meter]] = (await conn.query(`SELECT meter_id, service_kind, cost_center_id FROM meters WHERE meter_id = ? AND org_id = ?`, [b.meter_id, orgId])) as any
  if (!meter) throw new BooksError('The meter is not in these books.')
  if ((b.service_start == null) !== (b.service_end == null)) throw new BooksError('A service period has both dates, or neither.')
  const [accounts] = (await conn.query(`SELECT account_id, account_number FROM gl_accounts WHERE org_id = ?`, [orgId])) as any
  const byNumber = new Map<string, number>((accounts as any[]).map((a) => [String(a.account_number), Number(a.account_id)]))
  const lines = b.lines.map((l, i) => {
    const number = l.account_id ? null : defaultAccountNumber(String(meter.service_kind), l.charge_type)
    const accountId = l.account_id ?? (number ? byNumber.get(number) : undefined)
    if (!accountId) throw new BooksError(`Line ${i + 1}: name its account (no default for a ${meter.service_kind} ${l.charge_type} charge).`)
    return {
      account_id: accountId,
      cost_center_id: l.cost_center_id ?? (meter.cost_center_id === null ? null : Number(meter.cost_center_id)),
      description: l.description ?? `${l.charge_type} charge`,
      amount: l.amount,
      quantity: l.quantity ?? null,
      unit: l.unit ?? null,
      charge_type: l.charge_type,
    }
  })
  return enterBill(
    conn,
    orgId,
    userId,
    {
      vendor_id: b.vendor_id,
      bill_number: b.bill_number,
      bill_date: b.bill_date,
      due_date: b.due_date ?? null,
      document_id: b.document_id ?? null,
      memo: b.memo ?? null,
      lines: lines.map(({ charge_type: _c, ...l }) => l),
    },
    {
      meter_id: b.meter_id,
      service_start: b.service_start ?? null,
      service_end: b.service_end ?? null,
      estimated_read: b.estimated_read ?? false,
      charge_types: lines.map((l) => l.charge_type),
    },
    undefined,
    how,
  )
}

/** Utility bills with their meter, service period and charges by type. */
export async function listUtilityBills(conn: Conn, orgId: number, billId?: number) {
  const [rows] = (await conn.query(
    `SELECT b.bill_id, b.bill_number, b.bill_date::text AS bill_date, b.service_start::text AS service_start, b.service_end::text AS service_end,
            b.estimated_read, b.currency, b.total, b.is_void, m.meter_id, m.service_kind, m.meter_number,
            l.charge_type, sum(l.amount) AS amount, sum(l.quantity) AS quantity, max(l.unit) AS unit
       FROM bills b JOIN meters m ON m.meter_id = b.meter_id AND m.org_id = b.org_id
       JOIN bill_lines l ON l.bill_id = b.bill_id AND l.org_id = b.org_id
      WHERE b.org_id = ? AND (?::integer IS NULL OR b.bill_id = ?::integer)
      GROUP BY b.bill_id, m.meter_id, l.charge_type
      ORDER BY b.bill_date DESC, b.bill_id DESC, l.charge_type`,
    [orgId, billId ?? null, billId ?? null],
  )) as any
  const out = new Map<number, any>()
  for (const r of rows as any[]) {
    const id = Number(r.bill_id)
    const bill = out.get(id) ?? {
      bill_id: id,
      bill_number: r.bill_number,
      bill_date: r.bill_date,
      service_start: r.service_start ?? null,
      service_end: r.service_end ?? null,
      estimated_read: r.estimated_read === true || Number(r.estimated_read) === 1,
      currency: r.currency,
      total: toDb(money(r.total), 2),
      is_void: r.is_void === true || Number(r.is_void) === 1,
      meter: { meter_id: Number(r.meter_id), service_kind: r.service_kind, meter_number: r.meter_number ?? null },
      charges: [] as any[],
    }
    bill.charges.push({ charge_type: r.charge_type ?? 'other', amount: toDb(money(r.amount), 2), quantity: r.quantity === null ? null : Number(r.quantity), unit: r.unit ?? null })
    out.set(id, bill)
  }
  return [...out.values()]
}
