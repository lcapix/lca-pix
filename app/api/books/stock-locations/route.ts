// GET, POST /api/books/stock-locations: where stock sits, each held by a cost
// centre (its facility comes with it); the organisation's default centre when
// none is named (V2 Phase 3d).

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { addLocation, listLocations, LocationBody } from '@/lib/costing/inventory';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const locations = await withBooks(caller.userId, caller.org.org_id, (conn) => listLocations(conn, caller.org.org_id));
    return NextResponse.json({ success: true, locations });
  } catch (error: any) {
    return booksError(error, 'read the stock locations');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(LocationBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const locations = await withBooks(caller.userId, orgId, async (conn) => {
      await addLocation(conn, orgId, parsed.data);
      return listLocations(conn, orgId);
    });
    return NextResponse.json({ success: true, locations }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'add the stock location');
  }
}
