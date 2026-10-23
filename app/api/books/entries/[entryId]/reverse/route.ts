// POST /api/books/entries/[entryId]/reverse: correct a posted entry the only
// way the books allow (V2 Phase 2c): a new entry with every debit and credit
// swapped, dated posting_date; the original and its lines are marked
// cancelled and nothing else about them changes. Another organisation's
// entry is not found (row-level security).

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseId } from '@/lib/ids';
import { parseBody, ReverseBody } from '@/lib/ledger/requests';
import { listEntries, reverseEntry, withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';

const NOT_FOUND = 'Entry not found';

export async function POST(request: NextRequest, { params }: { params: Promise<{ entryId: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const entryId = parseId((await params).entryId);
    if (!Number.isFinite(entryId)) return bad(NOT_FOUND, 404);
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(ReverseBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    if (!isDate(parsed.data.posting_date)) return bad('posting_date: a date as YYYY-MM-DD');
    const orgId = caller.org.org_id;
    const reversalId = await withBooks(
      caller.userId,
      orgId,
      (conn) => reverseEntry(conn, orgId, entryId, parsed.data.posting_date, parsed.data.memo),
      { overrideReason: parsed.data.override_reason },
    );
    if (reversalId === null) return bad(NOT_FOUND, 404);
    const [entry] = await withBooks(caller.userId, orgId, (conn) => listEntries(conn, orgId, { entryId: reversalId }));
    return NextResponse.json({ success: true, entry }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'reverse the entry');
  }
}
