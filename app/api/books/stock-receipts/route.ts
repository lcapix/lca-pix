// POST /api/books/stock-receipts: stock received, one line per item with its
// value and kg CO2e (the lot's own figure, the item's factor, or uncounted),
// freight-in spread over the lines by value or quantity; one entry, inventory
// against goods received not billed (V2 Phase 3d). A receipt dated before
// later moves revalues them, each change its own entry.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { ReceiptBody, receiveStock } from '@/lib/costing/inventory';

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(ReceiptBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    if (!isDate(parsed.data.move_date)) return bad('move_date: a date as YYYY-MM-DD');
    const orgId = caller.org.org_id;
    const receipt = await withBooks(caller.userId, orgId, (conn) => receiveStock(conn, orgId, caller.userId, parsed.data), {
      overrideReason: parsed.data.override_reason,
    });
    return NextResponse.json({ success: true, receipt }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'receive the stock');
  }
}
