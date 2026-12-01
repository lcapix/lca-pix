// GET, POST /api/books/stock-items: what the plant keeps in stock, in one
// stock unit with one stored conversion from the unit it is bought in, its
// accounts and a kg CO2e per unit with its source (or none: uncounted, never
// zero); or a customer's material, tracked and never valued (V2 Phase 3d).

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { addItem, ItemBody, listItems } from '@/lib/costing/inventory';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    // ?stocked=1: only what the plant keeps in stock (UI-1); without it, every item (a receipt can bring any into stock).
    const stockedOnly = new URL(request.url).searchParams.get('stocked') === '1';
    const items = await withBooks(caller.userId, caller.org.org_id, (conn) => listItems(conn, caller.org.org_id, undefined, { stockedOnly }));
    return NextResponse.json({ success: true, items });
  } catch (error: any) {
    return booksError(error, 'read the stock items');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(ItemBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const item = await withBooks(caller.userId, orgId, async (conn) => {
      const itemId = await addItem(conn, orgId, parsed.data);
      return (await listItems(conn, orgId, itemId))[0];
    });
    return NextResponse.json({ success: true, item }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'add the stock item');
  }
}
