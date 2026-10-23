// GET /api/books/utility-bills/[billId]/split: a utility bill's cost across
// the months of its service period, by service days, exact to the cent and
// adding to the bill (V2 Phase 2g; RIGOUR.md 3). Another organisation's bill
// is not found; a bill without a service period has nothing to split.

import { NextRequest, NextResponse } from 'next/server';
import { parseId } from '@/lib/ids';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { listUtilityBills, serviceDaySplit } from '@/lib/ledger/utility-bills';

const NOT_FOUND = 'Utility bill not found';

export async function GET(request: NextRequest, { params }: { params: Promise<{ billId: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const id = parseId((await params).billId);
    if (!Number.isFinite(id)) return bad(NOT_FOUND, 404);
    const [bill] = await withBooks(caller.userId, caller.org.org_id, (conn) => listUtilityBills(conn, caller.org.org_id, id));
    if (!bill) return bad(NOT_FOUND, 404);
    if (!bill.service_start || !bill.service_end) return bad('This bill has no service period to split.');
    return NextResponse.json({
      success: true,
      bill_id: bill.bill_id,
      service_start: bill.service_start,
      service_end: bill.service_end,
      months: serviceDaySplit(bill.total, bill.service_start, bill.service_end),
    });
  } catch (error: any) {
    return booksError(error, 'split the bill');
  }
}
