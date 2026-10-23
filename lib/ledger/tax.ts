// Sales tax (V2 Phase 2f, migrate-205): tracked as a liability, filed by the
// accountant. A tax code is a rate as its authority publishes it, with the
// source and the dates it holds; an invoice line names its code, and the
// invoice carries one tax line per code: the base (its lines under that
// code), the rate in force on the invoice date, and the amount, rounded half
// up to the cent once per code (as EN 16931 computes a VAT breakdown).

import { z } from 'zod'
import { money, toDb, type Money } from '@/lib/exact-money'
import { BooksError, type Conn } from './books'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD')

export const TaxCodeBody = z
  .object({
    code: z.string().trim().min(1).max(20),
    tax_name: z.string().trim().min(1).max(120),
    jurisdiction: z.string().trim().min(1).max(120).nullable().optional(),
    /** A 0 to 1 fraction (RIGOUR.md 2.8): "0.06" for 6%. */
    rate: z.union([z.string().regex(/^0(\.\d{1,6})?$/, 'a fraction such as 0.06'), z.number().min(0).lt(1)]),
    /** Where the rate is published (a tax authority's page, a standard's example). */
    source: z.string().trim().min(1).max(255),
    valid_from: date,
    valid_to: date.nullable().optional(),
    /** The liability it accrues to (2300 Sales tax payable). */
    account_id: z.number().int().positive(),
  })
  .strict()

export async function listTaxCodes(conn: Conn, orgId: number, id?: number) {
  const rows = await rowsOf(
    conn,
    `SELECT tax_code_id, code, tax_name, jurisdiction, rate, source, valid_from::text AS valid_from, valid_to::text AS valid_to, account_id
       FROM tax_codes WHERE org_id = ? AND (?::integer IS NULL OR tax_code_id = ?::integer) ORDER BY code, valid_from`,
    [orgId, id ?? null, id ?? null],
  )
  return rows.map((r) => ({ ...r, tax_code_id: Number(r.tax_code_id), account_id: Number(r.account_id), rate: toDb(money(r.rate), 6)! }))
}

export async function addTaxCode(conn: Conn, orgId: number, t: z.infer<typeof TaxCodeBody>) {
  const [acc] = await rowsOf(conn, `SELECT account_type FROM gl_accounts WHERE account_id = ? AND org_id = ?`, [t.account_id, orgId])
  if (!acc) throw new BooksError('The account is not in these books.')
  if (acc.account_type !== 'liability') throw new BooksError('Sales tax accrues to a liability account (such as 2300 Sales tax payable).')
  const [r] = await conn.query(
    `INSERT INTO tax_codes (org_id, code, tax_name, jurisdiction, rate, source, valid_from, valid_to, account_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [orgId, t.code, t.tax_name, t.jurisdiction ?? null, toDb(money(t.rate), 6), t.source, t.valid_from, t.valid_to ?? null, t.account_id],
  )
  return (await listTaxCodes(conn, orgId, Number((r as any).insertId)))[0]
}

export interface TaxDue {
  tax_code_id: number
  account_id: number
  base: Money
  rate: Money
  amount: Money
}

/**
 * The tax an invoice carries: per code named on its lines, the base (the sum
 * of those lines), the rate in force on `onDate`, and base x rate rounded
 * half up to the cent. A code with no rate in force that day is refused.
 */
export async function taxDue(conn: Conn, orgId: number, onDate: string, lines: Array<{ tax_code_id?: number | null; money: Money }>): Promise<TaxDue[]> {
  const bases = new Map<number, Money>()
  for (const l of lines) if (l.tax_code_id) bases.set(l.tax_code_id, (bases.get(l.tax_code_id) ?? money(0)!).plus(l.money))
  const out: TaxDue[] = []
  for (const [id, base] of bases) {
    const [t] = await rowsOf(
      conn,
      `SELECT tax_code_id, code, rate, account_id FROM tax_codes
        WHERE tax_code_id = ? AND org_id = ? AND valid_from <= ?::date AND (valid_to IS NULL OR valid_to >= ?::date)`,
      [id, orgId, onDate, onDate],
    )
    if (!t) throw new BooksError(`Tax code ${id} has no rate in force on ${onDate} in these books.`)
    const rate = money(t.rate)!
    out.push({ tax_code_id: id, account_id: Number(t.account_id), base, rate, amount: base.times(rate).toDecimalPlaces(2) })
  }
  return out
}
