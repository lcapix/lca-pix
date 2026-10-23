// GET, POST /api/books/periods: the current organisation's fiscal periods,
// and opening a fiscal year's twelve months (V2 Phase 2c). A posting needs an
// open period that covers its date.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody, YearBody } from '@/lib/ledger/requests';
import { listPeriods, openFiscalYear, withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const periods = await withBooks(caller.userId, caller.org.org_id, (conn) => listPeriods(conn, caller.org.org_id));
    return NextResponse.json({ success: true, periods });
  } catch (error: any) {
    return booksError(error, 'read the periods');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(YearBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const out = await withBooks(caller.userId, orgId, async (conn) => ({
      added: await openFiscalYear(conn, orgId, parsed.data.year),
      periods: await listPeriods(conn, orgId),
    }));
    return NextResponse.json({ success: true, fiscal_year: parsed.data.year, ...out });
  } catch (error: any) {
    return booksError(error, 'open the fiscal year');
  }
}
