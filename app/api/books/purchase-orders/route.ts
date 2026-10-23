// GET, POST /api/books/purchase-orders: orders by line (capital or other),
// each line's ordered, billed and still committed amounts, and what was
// billed over the order (its own finding, never added to a budget overrun);
// a new order on an initiative runs the purchase-order budget check (stop,
// warn or ignore, per the books' settings) (V2 Phase 5).

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { addPurchaseOrder, listPurchaseOrders, PoBody } from '@/lib/projects/initiatives';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const purchase_orders = await withBooks(caller.userId, caller.org.org_id, (conn) => listPurchaseOrders(conn, caller.org.org_id));
    return NextResponse.json({ success: true, purchase_orders });
  } catch (error: any) {
    return booksError(error, 'read the purchase orders');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(PoBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    if (!isDate(parsed.data.po_date)) return bad('po_date: a date as YYYY-MM-DD');
    const orgId = caller.org.org_id;
    const result = await withBooks(caller.userId, orgId, async (conn) => {
      const { po_id, findings } = await addPurchaseOrder(conn, orgId, caller.userId, parsed.data);
      return { purchase_order: (await listPurchaseOrders(conn, orgId, po_id))[0], budget_findings: findings };
    });
    return NextResponse.json({ success: true, ...result }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'add the purchase order');
  }
}
