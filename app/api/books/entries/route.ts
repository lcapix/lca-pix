// GET, POST /api/books/entries: the current organisation's journal, and
// posting an entry (V2 Phase 2c). The database dates the entry into its
// period, refuses a closed one unless the organisation's named role gives a
// reason (override_reason, logged), and refuses it at commit unless its
// debits equal its credits in every currency. Amounts are cents exactly.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { EntryBody, parseBody } from '@/lib/ledger/requests';
import { listEntries, postEntry, withBooks } from '@/lib/ledger/books';
import { hideWageDetail } from '@/lib/ledger/settings';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const q = request.nextUrl.searchParams;
    const from = q.get('from');
    const to = q.get('to');
    if ((from && !isDate(from)) || (to && !isDate(to))) return bad('from, to: dates as YYYY-MM-DD');
    const orgId = caller.org.org_id;
    const entries = await withBooks(caller.userId, orgId, async (conn) => hideWageDetail(conn, orgId, caller.org.org_role, await listEntries(conn, orgId, { from, to })));
    return NextResponse.json({ success: true, entries });
  } catch (error: any) {
    return booksError(error, 'read the journal');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(EntryBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const e = parsed.data;
    if (!isDate(e.posting_date)) return bad('posting_date: a date as YYYY-MM-DD');
    const orgId = caller.org.org_id;
    const entryId = await withBooks(
      caller.userId,
      orgId,
      (conn) =>
        postEntry(conn, orgId, {
          postingDate: e.posting_date,
          memo: e.memo,
          documentId: e.document_id,
          isOpening: e.is_opening,
          lines: e.lines.map((l) => ({
            accountId: l.account_id,
            costCenterId: l.cost_center_id,
            jobId: l.job_id,
            initiativeId: l.initiative_id,
            debit: l.debit,
            credit: l.credit,
            currency: l.currency,
            quantity: l.quantity,
            unit: l.unit,
            kgCo2e: l.kg_co2e,
            memo: l.memo,
            sourceLineKey: l.source_line_key,
          })),
        }),
      { overrideReason: e.override_reason },
    );
    const [entry] = await withBooks(caller.userId, orgId, (conn) => listEntries(conn, orgId, { entryId }));
    return NextResponse.json({ success: true, entry }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'post the entry');
  }
}
