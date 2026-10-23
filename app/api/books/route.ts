// GET, POST /api/books: whether the current organisation's books are set up,
// and setting them up (V2 Phases 2c and 2d): the starting chart of accounts
// for a plating shop (lib/ledger/starting-chart.ts), a first facility with a
// general cost centre (both renamed later), and the monthly periods of the
// fiscal year that holds today. Setting up twice changes nothing.

import { NextRequest, NextResponse } from 'next/server';
import { booksCaller, booksError } from '@/lib/ledger/http';
import { booksStatus, fiscalYearOf, openFiscalYear, seedChart, withBooks } from '@/lib/ledger/books';
import { seedSite } from '@/lib/ledger/sites';
import { ensureControlAccounts } from '@/lib/ledger/payables';
import { ensureStockAccounts } from '@/lib/costing/inventory';
import { ensureJobAccounts } from '@/lib/costing/jobs';
import { seedFactors } from '@/lib/carbon/emissions';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const books = await withBooks(caller.userId, caller.org.org_id, (conn) => booksStatus(conn, caller.org.org_id));
    return NextResponse.json({ success: true, org: caller.org, books });
  } catch (error: any) {
    return booksError(error, 'read the books');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request, ['owner', 'admin']);
    if ('response' in caller) return caller.response;
    const orgId = caller.org.org_id;
    const result = await withBooks(caller.userId, orgId, async (conn) => {
      const accounts = await seedChart(conn, orgId);
      const site = await seedSite(conn, orgId);
      await ensureControlAccounts(conn, orgId);
      await ensureStockAccounts(conn, orgId);
      await ensureJobAccounts(conn, orgId);
      await seedFactors(conn, orgId);
      const year = await fiscalYearOf(conn, orgId, new Date());
      const periods = await openFiscalYear(conn, orgId, year);
      return { added: { accounts, site, periods }, fiscal_year: year, books: await booksStatus(conn, orgId) };
    });
    return NextResponse.json({ success: true, org: caller.org, ...result });
  } catch (error: any) {
    return booksError(error, 'set up the books');
  }
}
