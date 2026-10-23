// POST /api/books/purchase-orders/{poId}/close: close an order, short when
// not all of it is billed; what it did not spend is no longer committed
// (V2 Phase 5). Another organisation's order is not found.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseId } from '@/lib/ids';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { ClosePoBody, closePurchaseOrder, listPurchaseOrders } from '@/lib/projects/initiatives';

const NOT_FOUND = 'Purchase order not found';

export async function POST(request: NextRequest, { params }: { params: Promise<{ poId: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const poId = parseId((await params).poId);
    if (!Number.isFinite(poId)) return bad(NOT_FOUND, 404);
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(ClosePoBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    if (!isDate(parsed.data.closed_on)) return bad('closed_on: a date as YYYY-MM-DD');
    const orgId = caller.org.org_id;
    const po = await withBooks(caller.userId, orgId, async (conn) => ((await closePurchaseOrder(conn, orgId, poId, parsed.data)) ? (await listPurchaseOrders(conn, orgId, poId))[0] : null));
    if (!po) return bad(NOT_FOUND, 404);
    return NextResponse.json({ success: true, purchase_order: po });
  } catch (error: any) {
    return booksError(error, 'close the purchase order');
  }
}
