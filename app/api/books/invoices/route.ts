// GET, POST /api/books/invoices: the plant's invoices and credit notes to its
// customers, with what is open on each, and entering one (V2 Phase 2e). An
// invoice posts receivables against its lines (revenue, each on a cost
// centre if named); a credit note the other way. A number is used once.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { enterInvoice, InvoiceBody, listDocuments } from '@/lib/ledger/payables';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const invoices = await withBooks(caller.userId, caller.org.org_id, (conn) => listDocuments(conn, caller.org.org_id, 'invoice'));
    return NextResponse.json({ success: true, invoices });
  } catch (error: any) {
    return booksError(error, 'read the invoices');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(InvoiceBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const id = await withBooks(caller.userId, orgId, (conn) => enterInvoice(conn, orgId, caller.userId, parsed.data), {
      overrideReason: parsed.data.override_reason,
    });
    const [invoice] = await withBooks(caller.userId, orgId, (conn) => listDocuments(conn, orgId, 'invoice', id));
    return NextResponse.json({ success: true, invoice }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'enter the invoice');
  }
}
