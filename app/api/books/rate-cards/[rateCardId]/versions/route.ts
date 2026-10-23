// POST /api/books/rate-cards/[rateCardId]/versions: a new version of a rate
// card, from a date (V2 Phase 3a): a tariff change, a new wage. Refused when
// it overlaps a version already in force (end the old one first). Another
// organisation's card is not found.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseId } from '@/lib/ids';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { addVersion, listRateCards, VersionBody } from '@/lib/costing/rate-cards';

const NOT_FOUND = 'Rate card not found';

export async function POST(request: NextRequest, { params }: { params: Promise<{ rateCardId: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const id = parseId((await params).rateCardId);
    if (!Number.isFinite(id)) return bad(NOT_FOUND, 404);
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(VersionBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const rate_card = await withBooks(caller.userId, orgId, async (conn) => {
      if (!(await listRateCards(conn, orgId, id)).length) return null;
      await addVersion(conn, orgId, id, parsed.data);
      return (await listRateCards(conn, orgId, id))[0];
    });
    if (!rate_card) return bad(NOT_FOUND, 404);
    return NextResponse.json({ success: true, rate_card }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'add the version');
  }
}
