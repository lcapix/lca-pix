// POST /api/books/opening/check: the opening's tie report without posting
// (V2 Phase 8, D17): whether the trial balance balances, every row reaches an
// account of these books, each control account equals the records behind it,
// and nothing else is in the books on or before the cut-over. Nothing is
// written.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { checkOpening, OpeningBody } from '@/lib/ledger/opening';

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(OpeningBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const report = await withBooks(caller.userId, caller.org.org_id, (conn) => checkOpening(conn, caller.org.org_id, parsed.data));
    return NextResponse.json({ success: true, report });
  } catch (error: any) {
    return booksError(error, 'check the opening');
  }
}
