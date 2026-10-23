// GET, POST /api/books/bills: vendors' bills and credit memos, with what is
// open on each, and entering one (V2 Phase 2e). A bill posts its lines (each
// on an account and, if named, a cost centre) against accounts payable; a
// credit memo the other way, applied to the bill it names. The same bill
// twice (vendor, number and total) is refused with the first one shown.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { BillBody, DuplicateDocument, enterBill, listDocuments } from '@/lib/ledger/payables';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const bills = await withBooks(caller.userId, caller.org.org_id, (conn) => listDocuments(conn, caller.org.org_id, 'bill'));
    return NextResponse.json({ success: true, bills });
  } catch (error: any) {
    return booksError(error, 'read the bills');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(BillBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const out = { findings: [] as unknown[] };
    const id = await withBooks(caller.userId, orgId, (conn) => enterBill(conn, orgId, caller.userId, parsed.data, undefined, out as any), {
      overrideReason: parsed.data.override_reason,
    });
    const [bill] = await withBooks(caller.userId, orgId, (conn) => listDocuments(conn, orgId, 'bill', id));
    // Budget findings that warn: the bill is in, and the person hears what it did to the budget.
    return NextResponse.json({ success: true, bill, budget_findings: out.findings }, { status: 201 });
  } catch (error: any) {
    if (error instanceof DuplicateDocument) return NextResponse.json({ error: error.message, duplicate_of: error.first }, { status: 409 });
    return booksError(error, 'enter the bill');
  }
}
