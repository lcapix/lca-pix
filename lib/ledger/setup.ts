// Setting up an organisation's books (V2 Phases 2c and 2d), in one place since plan 08's P2: the starting chart of
// accounts (lib/ledger/starting-chart.ts), a first facility with a general cost centre, the control, stock and job
// accounts, the emission factor library, and the monthly periods of the fiscal year that holds today. POST /api/books
// calls it, and so does a /w company's first visit (lib/workspace/sql.ts), so every company's books start the same way.
// Setting up twice changes nothing.

import { booksStatus, fiscalYearOf, openFiscalYear, seedChart, type Conn } from './books'
import { seedSite } from './sites'
import { ensureControlAccounts } from './payables'
import { ensureStockAccounts } from '@/lib/costing/inventory'
import { ensureJobAccounts } from '@/lib/costing/jobs'
import { seedFactors } from '@/lib/carbon/emissions'

export async function setUpBooks(conn: Conn, orgId: number, today = new Date()) {
  const accounts = await seedChart(conn, orgId)
  const site = await seedSite(conn, orgId)
  await ensureControlAccounts(conn, orgId)
  await ensureStockAccounts(conn, orgId)
  await ensureJobAccounts(conn, orgId)
  await seedFactors(conn, orgId)
  const year = await fiscalYearOf(conn, orgId, today)
  const periods = await openFiscalYear(conn, orgId, year)
  return { added: { accounts, site, periods }, fiscal_year: year, books: await booksStatus(conn, orgId) }
}
