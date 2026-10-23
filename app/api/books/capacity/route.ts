// GET, POST /api/books/capacity: each cost centre's practical capacity in its
// driver (labour or machine hours, kWh, units), over windows of dates that
// never overlap, with where the figure comes from (V2 Phase 3b). The activity
// rate is the centre's pool over it; what goes unused is its own line.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { addCapacity, CapacityBody, listCapacity } from '@/lib/costing/runs';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const capacity = await withBooks(caller.userId, caller.org.org_id, (conn) => listCapacity(conn, caller.org.org_id));
    return NextResponse.json({ success: true, capacity });
  } catch (error: any) {
    return booksError(error, 'read the capacities');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(CapacityBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const capacity = await withBooks(caller.userId, orgId, async (conn) => {
      await addCapacity(conn, orgId, parsed.data);
      return listCapacity(conn, orgId);
    });
    return NextResponse.json({ success: true, capacity }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'add the capacity');
  }
}
