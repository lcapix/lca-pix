// Which commodity each expense account buys (V2 Phase 12.3; pilot step 4).
// A person maps an account to a 2017 NAICS code; its bill lines are then
// counted in scope 3 category 1 from their spend, at EPA's Supply Chain GHG
// Emission Factors v1.3 (lib/carbon/emissions.ts runEmissions). An account
// left unmapped is listed with its spend, never guessed.

import { z } from 'zod'
import type { Conn } from '@/lib/ledger/books'
import { BooksError } from '@/lib/ledger/books'

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}

export const SpendMapBody = z
  .object({
    account_id: z.number().int().positive(),
    // null takes the mapping off.
    naics_code: z.string().regex(/^\d{6}$/, 'a six-digit 2017 NAICS code').nullable(),
  })
  .strict()

/** Expense accounts with what they are mapped to and their bill spend in the period; and NAICS codes matching `q`, for the picker. */
export async function spendMap(conn: Conn, orgId: number, opts: { from?: string | null; to?: string | null; q?: string | null } = {}) {
  const accounts = await rowsOf(
    conn,
    `SELECT a.account_id, a.account_number, a.account_name, an.naics_code, sf.naics_title, sf.kg_per_usd::text AS kg_per_usd,
            (SELECT coalesce(SUM(bl.amount), 0)::text FROM bill_lines bl JOIN bills b ON b.bill_id = bl.bill_id AND b.org_id = bl.org_id
              WHERE bl.org_id = a.org_id AND bl.account_id = a.account_id AND NOT b.is_void AND b.meter_id IS NULL
                AND (?::date IS NULL OR b.bill_date >= ?::date) AND (?::date IS NULL OR b.bill_date <= ?::date)) AS bill_spend
       FROM gl_accounts a
       LEFT JOIN account_naics an ON an.account_id = a.account_id AND an.org_id = a.org_id
       LEFT JOIN spend_factors sf ON sf.naics_code = an.naics_code
      WHERE a.org_id = ? AND a.account_type = 'expense' AND a.is_active
      ORDER BY a.account_number`,
    [opts.from ?? null, opts.from ?? null, opts.to ?? null, opts.to ?? null, orgId],
  )
  const q = (opts.q ?? '').trim()
  const matches = q.length >= 2
    ? await rowsOf(
        conn,
        `SELECT naics_code, naics_title, kg_per_usd::text AS kg_per_usd FROM spend_factors
          -- ci is a nondeterministic collation, which LIKE refuses: the search compares under C.
          WHERE (naics_code COLLATE "C") LIKE ? OR (naics_title COLLATE "C") ILIKE ? ORDER BY naics_code LIMIT 25`,
        [`${q.replace(/\D/g, '') || '~'}%`, `%${q.replace(/[%_]/g, '')}%`],
      )
    : []
  return {
    accounts: accounts.map((a) => ({
      account_id: Number(a.account_id),
      account_number: String(a.account_number),
      account_name: String(a.account_name),
      naics_code: a.naics_code === null ? null : String(a.naics_code).trim(),
      naics_title: a.naics_title ?? null,
      kg_co2e_per_usd_2022: a.kg_per_usd ?? null,
      bill_spend: String(a.bill_spend),
    })),
    matches: matches.map((m) => ({ naics_code: String(m.naics_code).trim(), naics_title: String(m.naics_title), kg_co2e_per_usd_2022: String(m.kg_per_usd) })),
    source: 'EPA Supply Chain GHG Emission Factors v1.3 (2024-07-05), kg CO2e per 2022 USD purchaser price, with margins (AR5)',
  }
}

/** Map an expense account to a NAICS code, or take the mapping off. */
export async function setSpendMap(conn: Conn, orgId: number, userId: number, b: z.infer<typeof SpendMapBody>) {
  const [a] = await rowsOf(conn, `SELECT account_type FROM gl_accounts WHERE org_id = ? AND account_id = ?`, [orgId, b.account_id])
  if (!a) throw new BooksError('The account is not in these books.')
  if (String(a.account_type) !== 'expense') throw new BooksError('Only an expense account buys goods or services to count from spend.')
  if (b.naics_code === null) {
    await conn.query(`DELETE FROM account_naics WHERE org_id = ? AND account_id = ?`, [orgId, b.account_id])
    return
  }
  const [sf] = await rowsOf(conn, `SELECT naics_code FROM spend_factors WHERE naics_code = ?`, [b.naics_code])
  if (!sf) throw new BooksError(`NAICS ${b.naics_code} is not in EPA's supply chain factors.`)
  await conn.query(
    `INSERT INTO account_naics (org_id, account_id, naics_code, set_by) VALUES (?, ?, ?, ?)
     ON CONFLICT (org_id, account_id) DO UPDATE SET naics_code = EXCLUDED.naics_code, set_by = EXCLUDED.set_by, set_at = now()`,
    [orgId, b.account_id, b.naics_code, userId],
  )
}
