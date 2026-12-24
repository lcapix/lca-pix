/**
 * T9: turning the ledger on or off never changes a product's cost or carbon. The same plant (CC0015, a public DOE
 * assessment; tests/journeys/cc0015.ts) built from the same files and clicks by three companies: books elsewhere, books
 * here from the first bill, and books elsewhere turned on afterwards. The first two answer the same on Site, on every
 * product and on Products, to the cent and the gram; and a cost set aside, a payroll journal and a closed month in the
 * ledger move none of it.
 */
import { describe, expect, it } from 'vitest'
import { company, query, request, type Company } from './support'
import { withBooks, postEntry } from '@/lib/ledger/books'
import { setBooksSettings } from '@/lib/ledger/settings'
import { setAside } from '@/lib/ledger/accruals'
import { billYears } from '@/lib/activity/bills'
import { ledgerActivity } from '@/lib/ledger/payables'
import { runEmissions } from '@/lib/carbon/emissions'
import { buildCC0015, call, ok } from './cc0015'

/** An answer without what differs by company and not by figure: row ids and times. */
function figures(v: any): any {
  if (Array.isArray(v)) return v.map(figures)
  if (v && typeof v === 'object') {
    // Keyed by row id: the rows, in an order of their own.
    if (Object.keys(v).length && Object.keys(v).every((k) => /^\d+$/.test(k))) return Object.values(v).map(figures).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1))
    return Object.fromEntries(Object.entries(v).filter(([k]) => !/(^|_)ids?$|Ids?$|^(at|when|href|updated|created|version|books|meter)$|At$|_at$/.test(k)).map(([k, x]) => [k, figures(x)]))
  }
  return v
}
async function answers(co: Company) {
  const site = figures(ok(await call(co, 'GET', '/site')))
  const list = ok(await call(co, 'GET', '/products'))
  const each = []
  for (const p of list.products as any[]) each.push(figures(ok(await call(co, 'GET', `/products/${p.id}`))))
  return { site, products: figures(list), each }
}

describe('where the books are kept changes no product cost and no carbon', () => {
  it('CC0015, three ways', { timeout: 600_000 }, async () => {
    const away = await company('Books elsewhere')
    const here = await company('Books here', { books: 'lcapix' })
    await buildCC0015(away)
    await buildCC0015(here)
    // The setting is what differs: here the bills are in the ledger, elsewhere none is.
    const entries = async (co: Company) => Number((await query<any>(co, `SELECT count(*) AS n FROM journal_entries WHERE org_id = ?`, [co.orgId]))[0].n)
    expect(await entries(away)).toBe(0)
    expect(await entries(here)).toBeGreaterThan(0)
    const a = await answers(away)
    // What is compared holds the figures: the site's carbon and ledger, and a cost and a carbon on each product.
    expect(JSON.stringify(a.site)).toContain('245070.17')
    expect(a.each).toHaveLength(2)
    const h = await answers(here)
    expect(h).toEqual(a)

    // The ledger's own work moves none of it: a cost set aside, a payroll journal, a month closed.
    await withBooks(here.userId, here.orgId, async (conn: any) => {
      const [accts] = await conn.query(`SELECT account_id, account_number FROM gl_accounts WHERE org_id = ?`, [here.orgId])
      const acct = (n: string) => Number(accts.find((x: any) => x.account_number === n).account_id)
      const [[vendor]] = await conn.query(`SELECT vendor_id FROM vendors WHERE org_id = ? LIMIT 1`, [here.orgId])
      await setAside(conn, here.orgId, { month_end: '2023-11-30', vendor_id: Number(vendor.vendor_id), account_id: acct('5200'), amount: '9100.00', basis: 'made up for this check' })
      await postEntry(conn, here.orgId, { postingDate: '2023-06-30', memo: 'Payroll (made up for this check)', lines: [{ accountId: acct('5100'), debit: '6889.60', credit: '0' }, { accountId: acct('2200'), debit: '0', credit: '6889.60' }] })
      await conn.query(`UPDATE fiscal_periods SET is_closed = true WHERE org_id = ? AND ends_on = '2023-06-30'`, [here.orgId])
    })
    expect(await answers(here)).toEqual(a)

    // Turned on afterwards, as Settings does it: the confirmed bills enter the ledger, and nothing else moves.
    await withBooks(away.userId, away.orgId, async (conn) => {
      await setBooksSettings(conn, away.orgId, { books_kept_in: 'lcapix' } as any)
      const entered = await ledgerActivity(conn, away.orgId)
      for (const y of await billYears(conn, away.orgId, entered)) await runEmissions(conn, away.orgId, away.userId, { period_from: `${y}-01-01`, period_to: `${y}-12-31` })
    })
    expect(await entries(away)).toBeGreaterThan(0)
    expect(await answers(away)).toEqual(a)
  })
})
