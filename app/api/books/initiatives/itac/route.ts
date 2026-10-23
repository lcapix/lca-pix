// POST /api/books/initiatives/itac: an ITAC assessment's recommendations as
// candidate initiatives, each with a budget revision of its real capital and
// other split and its planned savings by resource; with `actuals`, what the
// plant implemented is posted against its initiative (V2 Phase 5). Nothing
// is approved for the plant.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { ItacLoadBody, loadItac } from '@/lib/projects/initiatives';

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(ItacLoadBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const loaded = await withBooks(caller.userId, orgId, (conn) => loadItac(conn, orgId, caller.userId, parsed.data));
    return NextResponse.json({ success: true, loaded }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'load the recommendations');
  }
}
