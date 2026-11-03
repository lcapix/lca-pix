// Rate cards (V2 Phase 3a, migrate-207): what a utility, an hour of labour or
// an hour of a machine costs over a window of dates, by its parts. Pricing a
// month of use against a card gives the bill's lines by charge type, exact:
//
//   energy  quantity (kWh, therm, ...) x price per unit, by band where banded;
//   demand  the month's peak kW x price per kW;
//   fixed   months x price per month;
//   fee     a fraction of the energy charge (a rider), or per unit;
//   tax     a fraction of everything above it.
//
// Labour: a wage part per hour and a burden part as a fraction of it (what
// the employer pays on top, per hour worked), so loaded = wage x (1 + burden).
// The burden's published source is BLS Employer Costs for Employee
// Compensation: manufacturing, June 2026, $48.62 total compensation on $32.50
// of wages and salaries per hour worked (bls.gov ECEC table 4, modified
// 2026-09-09), a burden of 48.62 / 32.50 - 1.

import { z } from 'zod'
import { money, toDb, type Money } from '@/lib/exact-money'
import { BooksError, orgCurrency, type Conn } from '@/lib/ledger/books'

export interface CardPart {
  part_kind: 'energy' | 'demand' | 'fixed' | 'fee' | 'tax' | 'wage' | 'burden' | 'other'
  band: string | null
  price: string
  per_unit: string
  note?: string | null
}

export interface Usage {
  /** Quantity by band (null band: unbanded). */
  energy: Array<{ band: string | null; quantity: number }>
  /** The month's peak, kW. */
  peak_kw?: number | null
  /** Months the fixed charge covers. */
  months?: number
}

export interface PricedLine {
  charge_type: 'energy' | 'demand' | 'fixed' | 'fee' | 'tax' | 'other'
  description: string
  quantity: number | null
  unit: string | null
  /** Exact, eight places; rounded to cents only where a bill prints it. */
  amount: string
}

/** A fraction rate (per_unit "fraction" or "%"): 0.0853 or 8.53 %. */
function fraction(p: CardPart): Money {
  const m = money(p.price)!
  return p.per_unit === '%' ? m.div(100) : m
}

/** Price a month of use against one version's parts. Riders (fees per "fraction") apply to the energy charge; taxes to everything before them. */
export function priceUsage(parts: CardPart[], use: Usage): PricedLine[] {
  const out: PricedLine[] = []
  let energyTotal = money(0)!
  for (const e of use.energy) {
    const part = parts.find((p) => p.part_kind === 'energy' && (p.band ?? null) === (e.band ?? null))
    if (!part) throw new Error(`No energy price for band ${e.band ?? '(none)'} on this card.`)
    const amt = money(e.quantity)!.times(money(part.price)!)
    energyTotal = energyTotal.plus(amt)
    out.push({ charge_type: 'energy', description: part.note ?? `Energy${e.band ? `, ${e.band}` : ''}`, quantity: e.quantity, unit: part.per_unit, amount: toDb(amt)! })
  }
  for (const p of parts.filter((x) => x.part_kind === 'demand')) {
    if (use.peak_kw == null) continue
    out.push({ charge_type: 'demand', description: p.note ?? 'Demand', quantity: use.peak_kw, unit: p.per_unit, amount: toDb(money(use.peak_kw)!.times(money(p.price)!))! })
  }
  for (const p of parts.filter((x) => x.part_kind === 'fixed')) {
    const months = use.months ?? 1
    out.push({ charge_type: 'fixed', description: p.note ?? 'Fixed charge', quantity: months, unit: p.per_unit, amount: toDb(money(months)!.times(money(p.price)!))! })
  }
  for (const p of parts.filter((x) => x.part_kind === 'fee')) {
    const isFraction = p.per_unit === 'fraction' || p.per_unit === '%'
    const amt = isFraction ? energyTotal.times(fraction(p)) : money(use.energy.reduce((t, e) => t + e.quantity, 0))!.times(money(p.price)!)
    out.push({ charge_type: 'fee', description: p.note ?? 'Fee', quantity: null, unit: isFraction ? null : p.per_unit, amount: toDb(amt)! })
  }
  const beforeTax = out.reduce((t, l) => t.plus(money(l.amount)!), money(0)!)
  for (const p of parts.filter((x) => x.part_kind === 'tax')) {
    out.push({ charge_type: 'tax', description: p.note ?? 'Tax', quantity: null, unit: null, amount: toDb(beforeTax.times(fraction(p)))! })
  }
  return out
}

/** Loaded labour per hour worked: wage x (1 + burden), exact. */
export function loadedRate(parts: CardPart[]): { wage: string; burden: string; loaded: string } {
  const wage = parts.find((p) => p.part_kind === 'wage')
  if (!wage) throw new Error('A labour card has a wage part.')
  const burden = parts.find((p) => p.part_kind === 'burden')
  const b = burden ? fraction(burden) : money(0)!
  const w = money(wage.price)!
  return { wage: toDb(w)!, burden: toDb(b)!, loaded: toDb(w.times(money(1)!.plus(b)))! }
}

/** The ECEC burden for manufacturing, June 2026: total compensation over wages, less one, to eight places. */
export const ECEC_MANUFACTURING_2026_06 = {
  total: '48.62',
  wages: '32.50',
  burden: toDb(money('48.62')!.div(money('32.50')!).minus(1))!,
  source: 'BLS Employer Costs for Employee Compensation, June 2026, manufacturing (table 4)',
  url: 'https://www.bls.gov/news.release/ecec.t04.htm',
}

// ── stored cards ─────────────────────────────────────────────────────────


const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD')
const PartBody = z
  .object({
    part_kind: z.enum(['energy', 'demand', 'fixed', 'fee', 'tax', 'wage', 'burden', 'other']),
    band: z.string().trim().min(1).max(40).nullable().optional(),
    price: z.union([z.string().regex(/^-?\d+(\.\d+)?$/), z.number()]),
    per_unit: z.string().trim().min(1).max(20),
    note: z.string().trim().max(255).nullable().optional(),
  })
  .strict()

export const VersionBody = z
  .object({
    valid_from: date,
    valid_to: date.nullable().optional(),
    currency: z.string().regex(/^[A-Z]{3}$/).optional(),
    /** Where the prices are published: a tariff sheet, OpenEI URDB, BLS, the plant's payroll. */
    source: z.string().trim().min(1).max(255),
    source_url: z.string().url().max(500).nullable().optional(),
    parts: z.array(PartBody).min(1).max(100),
  })
  .strict()

export const RateCardBody = z
  .object({
    card_kind: z.enum(['electricity', 'naturalGas', 'water', 'sewerage', 'refuse', 'labor', 'machine', 'other']),
    card_name: z.string().trim().min(1).max(160),
    meter_id: z.number().int().positive().nullable().optional(),
    occupation_code: z.string().regex(/^\d{2}-\d{4}$/, 'an SOC code such as 51-4121').nullable().optional(),
    version: VersionBody,
  })
  .strict()

/** Add a version to a card; the database refuses one that overlaps another. Returns its id. */
export async function addVersion(conn: Conn, orgId: number, cardId: number, v: z.infer<typeof VersionBody>): Promise<number> {
  if (v.parts.filter((p) => p.part_kind === 'wage').length > 1) throw new BooksError('A labour card has one wage part.')
  const [r] = await conn.query(
    `INSERT INTO rate_card_versions (org_id, rate_card_id, valid_from, valid_to, currency, source, source_url) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [orgId, cardId, v.valid_from, v.valid_to ?? null, v.currency ?? (await orgCurrency(conn, orgId)), v.source, v.source_url ?? null],
  )
  const versionId = Number((r as any).insertId)
  for (const p of v.parts) {
    await conn.query(`INSERT INTO rate_card_parts (org_id, version_id, part_kind, band, price, per_unit, note) VALUES (?, ?, ?, ?, ?, ?, ?)`, [
      orgId, versionId, p.part_kind, p.band ?? null, toDb(money(p.price)), p.per_unit, p.note ?? null,
    ])
  }
  return versionId
}

export async function addRateCard(conn: Conn, orgId: number, c: z.infer<typeof RateCardBody>): Promise<number> {
  const [r] = await conn.query(`INSERT INTO rate_cards (org_id, card_kind, card_name, meter_id, occupation_code) VALUES (?, ?, ?, ?, ?)`, [
    orgId, c.card_kind, c.card_name, c.meter_id ?? null, c.occupation_code ?? null,
  ])
  const cardId = Number((r as any).insertId)
  await addVersion(conn, orgId, cardId, c.version)
  return cardId
}

/** Cards with their versions and parts, newest version first. */
export async function listRateCards(conn: Conn, orgId: number, cardId?: number) {
  const [cards] = (await conn.query(
    `SELECT rate_card_id, card_kind, card_name, meter_id, occupation_code FROM rate_cards
      WHERE org_id = ? AND (?::integer IS NULL OR rate_card_id = ?::integer) ORDER BY card_name`,
    [orgId, cardId ?? null, cardId ?? null],
  )) as any
  if (!(cards as any[]).length) return []
  const ids = (cards as any[]).map((c) => Number(c.rate_card_id))
  const [versions] = (await conn.query(
    `SELECT version_id, rate_card_id, valid_from::text AS valid_from, valid_to::text AS valid_to, currency, source, source_url
       FROM rate_card_versions WHERE org_id = ? AND rate_card_id = ANY(?::integer[]) ORDER BY valid_from DESC`,
    [orgId, ids],
  )) as any
  const [parts] = (await conn.query(
    `SELECT p.version_id, p.part_kind, p.band, p.price, p.per_unit, p.note FROM rate_card_parts p
       JOIN rate_card_versions v ON v.version_id = p.version_id AND v.org_id = p.org_id
      WHERE p.org_id = ? AND v.rate_card_id = ANY(?::integer[]) ORDER BY p.part_id`,
    [orgId, ids],
  )) as any
  return (cards as any[]).map((c) => ({
    ...c,
    rate_card_id: Number(c.rate_card_id),
    versions: (versions as any[])
      .filter((v) => Number(v.rate_card_id) === Number(c.rate_card_id))
      .map((v) => ({
        ...v,
        version_id: Number(v.version_id),
        rate_card_id: undefined,
        parts: (parts as any[])
          .filter((p) => Number(p.version_id) === Number(v.version_id))
          .map((p) => ({ part_kind: p.part_kind, band: p.band ?? null, price: toDb(money(p.price))!, per_unit: p.per_unit, note: p.note ?? null })),
      })),
  }))
}

/** The version of a card in force on `onDate`, with its parts; null when none holds that day. */
export async function versionOn(conn: Conn, orgId: number, cardId: number, onDate: string) {
  const [card] = await listRateCards(conn, orgId, cardId)
  return card?.versions.find((v: any) => v.valid_from <= onDate && (v.valid_to === null || v.valid_to >= onDate)) ?? null
}
