// GET /api/books/should-cost/{sheetId}/csv: a should-cost sheet as CSV (RFC
// 4180), a row per line with its source (V2 Phase 7). Another organisation's
// sheet is not found.

import { NextRequest, NextResponse } from 'next/server';
import { enforceRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { parseId } from '@/lib/ids';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { listSheets } from '@/lib/costing/should-cost-sheets';
import { shouldCostCsv } from '@/lib/exports/should-cost-csv';

const NOT_FOUND = 'Should-cost sheet not found';

export async function GET(request: NextRequest, { params }: { params: Promise<{ sheetId: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    // Per person, a limit on exports (SECURITY_PLAN.md S7).
    const limited = await enforceRateLimit(RATE_LIMITS.exports, [caller.userId]);
    if (limited) return limited;
    const id = parseId((await params).sheetId);
    if (!Number.isFinite(id)) return bad(NOT_FOUND, 404);
    const [sheet] = await withBooks(caller.userId, caller.org.org_id, (conn) => listSheets(conn, caller.org.org_id, id));
    if (!sheet) return bad(NOT_FOUND, 404);
    return new NextResponse(shouldCostCsv(sheet), {
      status: 200,
      headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="should-cost-${id}.csv"` },
    });
  } catch (error: any) {
    return booksError(error, 'export the sheet');
  }
}
