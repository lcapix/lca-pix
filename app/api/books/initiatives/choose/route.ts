// POST /api/books/initiatives/choose: the best set of initiatives under a
// cash budget, by a year's savings or by NPV, exact, among those named or
// every one not completed or cancelled (V2 Phase 6; finding 4).

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { ChooseBody, chooseInitiatives } from '@/lib/forecast/economics';

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(ChooseBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const choice = await withBooks(caller.userId, orgId, (conn) => chooseInitiatives(conn, orgId, parsed.data));
    return NextResponse.json({ success: true, choice });
  } catch (error: any) {
    return booksError(error, 'choose the initiatives');
  }
}
