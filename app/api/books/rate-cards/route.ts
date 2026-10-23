// GET, POST /api/books/rate-cards: what a utility, an hour of labour or of a
// machine costs, by its parts, over windows of dates (V2 Phase 3a). Each
// version names where its prices are published; two versions of one card
// never hold on the same day.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { addRateCard, listRateCards, RateCardBody } from '@/lib/costing/rate-cards';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const rate_cards = await withBooks(caller.userId, caller.org.org_id, (conn) => listRateCards(conn, caller.org.org_id));
    return NextResponse.json({ success: true, rate_cards });
  } catch (error: any) {
    return booksError(error, 'read the rate cards');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(RateCardBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const rate_card = await withBooks(caller.userId, orgId, async (conn) => (await listRateCards(conn, orgId, await addRateCard(conn, orgId, parsed.data)))[0]);
    return NextResponse.json({ success: true, rate_card }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'add the rate card');
  }
}
