// Which commodity each expense account buys (V2 Phase 12.3; pilot step 4).
// A person maps an account to a 2017 NAICS code; its bill lines are then
// counted in scope 3 category 1 from their spend, at EPA's Supply Chain GHG
// Emission Factors v1.3 (lib/carbon/emissions.ts runEmissions).
//
// G3-2 (Stage 3 gate, 2026-12-02): a starting-chart account whose name is one
// industry's carries that industry as its default, so a purchase on it is
// counted from its spend (secondary data) as soon as it is confirmed, with no
// visit to Site > Carbon. The default is shown with its NAICS title and
// EPA's factor and a person changes it there; what a person sets wins. An
// account whose name is several industries, or none, has no default and is
// listed with its spend, never guessed.

import { z } from 'zod'
import type { Conn } from '@/lib/ledger/books'
import { BooksError } from '@/lib/ledger/books'
import { STARTING_CHART } from '@/lib/ledger/starting-chart'

/**
 * The starting chart's purchase accounts whose name is one 2017 NAICS industry (the titles are EPA v1.3's, in
 * spend_factors). Only while the account keeps the starting chart's name: a renamed account may buy something else.
 * Left out on purpose: 5000 (chemicals, metal anodes and supplies: three industries), 5600 (a permit fee goes to a
 * government, a lab test to a testing laboratory), 6300 (lawyers and accountants), 6400 ("and other"), the energy
 * accounts 5200 to 5300 (counted from the bill's kWh or therms, scope 1 and 2, never from spend), and the accounts
 * that are not purchases (labour, depreciation, interest, tax, transfers).
 */
export const DEFAULT_INDUSTRY: Readonly<Record<string, string>> = {
  // Water Supply and Irrigation Systems; Sewage Treatment Facilities (221320) has the same factor.
  '5400': '221310',
  '5500': '562211', // Hazardous Waste Treatment and Disposal
  // Commercial and Industrial Machinery and Equipment (except Automotive and Electronic) Repair and Maintenance.
  '5700': '811310',
  '6100': '531120', // Lessors of Nonresidential Buildings (except Miniwarehouses)
  // Direct Property and Casualty Insurance Carriers: a business's property, liability and workers' compensation cover.
  '6200': '524126',
  '6600': '522110', // Commercial Banking
}

const startingName = new Map(STARTING_CHART.map((a) => [a.number, a.name.trim().toLowerCase()]))

/** The default industry of an account: its starting-chart number's, while it keeps the starting chart's name. */
export function defaultIndustry(accountNumber: string, accountName: string): string | null {
  const naics = DEFAULT_INDUSTRY[accountNumber]
  if (!naics) return null
  return startingName.get(accountNumber) === accountName.trim().toLowerCase() ? naics : null
}

/** The industry each expense account is counted at: the one a person set, else its default. */
export async function accountIndustries(conn: Conn, orgId: number): Promise<Map<number, { naics: string; isDefault: boolean }>> {
  const out = new Map<number, { naics: string; isDefault: boolean }>()
  for (const r of await rowsOf(
    conn,
    `SELECT a.account_id, a.account_number, a.account_name, an.naics_code FROM gl_accounts a
       LEFT JOIN account_naics an ON an.account_id = a.account_id AND an.org_id = a.org_id
      WHERE a.org_id = ? AND (an.naics_code IS NOT NULL OR a.account_type = 'expense')`,
    [orgId],
  )) {
    if (r.naics_code != null) out.set(Number(r.account_id), { naics: String(r.naics_code).trim(), isDefault: false })
    else {
      const d = defaultIndustry(String(r.account_number), String(r.account_name))
      if (d) out.set(Number(r.account_id), { naics: d, isDefault: true })
    }
  }
  return out
}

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
    `SELECT a.account_id, a.account_number, a.account_name, an.naics_code,
            (SELECT coalesce(SUM(bl.amount), 0)::text FROM bill_lines bl JOIN bills b ON b.bill_id = bl.bill_id AND b.org_id = bl.org_id
              WHERE bl.org_id = a.org_id AND bl.account_id = a.account_id AND NOT b.is_void AND b.meter_id IS NULL
                AND (?::date IS NULL OR b.bill_date >= ?::date) AND (?::date IS NULL OR b.bill_date <= ?::date)) AS bill_spend
       FROM gl_accounts a
       LEFT JOIN account_naics an ON an.account_id = a.account_id AND an.org_id = a.org_id
      WHERE a.org_id = ? AND a.account_type = 'expense' AND a.is_active
      ORDER BY a.account_number`,
    [opts.from ?? null, opts.from ?? null, opts.to ?? null, opts.to ?? null, orgId],
  )
  const codes = [...new Set(accounts.flatMap((a) => [a.naics_code, defaultIndustry(String(a.account_number), String(a.account_name))]).filter((c) => c != null).map((c) => String(c).trim()))]
  const factorOf = new Map(
    (codes.length ? await rowsOf(conn, `SELECT naics_code, naics_title, kg_per_usd::text AS kg_per_usd FROM spend_factors WHERE naics_code IN (${codes.map(() => '?').join(', ')})`, codes) : [])
      .map((f) => [String(f.naics_code).trim(), f]),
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
    accounts: accounts.map((a) => {
      const set = a.naics_code === null ? null : String(a.naics_code).trim()
      const byDefault = defaultIndustry(String(a.account_number), String(a.account_name))
      const naics = set ?? byDefault
      const f = naics ? factorOf.get(naics) : undefined
      const d = byDefault ? factorOf.get(byDefault) : undefined
      return {
        account_id: Number(a.account_id),
        account_number: String(a.account_number),
        account_name: String(a.account_name),
        naics_code: naics,
        naics_title: f ? String(f.naics_title) : null,
        kg_co2e_per_usd_2022: f ? String(f.kg_per_usd) : null,
        // The account's default (G3-2), and whether the industry above is it rather than one a person set.
        default_naics: byDefault,
        default_title: d ? String(d.naics_title) : null,
        is_default: set === null && byDefault !== null,
        bill_spend: String(a.bill_spend),
      }
    }),
    matches: matches.map((m) => ({ naics_code: String(m.naics_code).trim(), naics_title: String(m.naics_title), kg_co2e_per_usd_2022: String(m.kg_per_usd) })),
    source: 'EPA Supply Chain GHG Emission Factors v1.3 (2024-07-05), kg CO2e per 2022 USD purchaser price, with margins (AR5)',
  }
}

/** Map an expense account to a NAICS code, or take the mapping off (an account with a default goes back to it). */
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
