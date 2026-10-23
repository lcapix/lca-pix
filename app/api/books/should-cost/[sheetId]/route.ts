// GET /api/books/should-cost/{sheetId}: one should-cost sheet as it came out
// (V2 Phase 3g). Another organisation's sheet is not found.

import { NextRequest, NextResponse } from 'next/server';
import { parseId } from '@/lib/ids';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { listSheets } from '@/lib/costing/should-cost-sheets';

const NOT_FOUND = 'Should-cost sheet not found';

export async function GET(request: NextRequest, { params }: { params: Promise<{ sheetId: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const sheetId = parseId((await params).sheetId);
    if (!Number.isFinite(sheetId)) return bad(NOT_FOUND, 404);
    const [sheet] = await withBooks(caller.userId, caller.org.org_id, (conn) => listSheets(conn, caller.org.org_id, sheetId));
    if (!sheet) return bad(NOT_FOUND, 404);
    return NextResponse.json({ success: true, sheet });
  } catch (error: any) {
    return booksError(error, 'read the should-cost sheet');
  }
}
