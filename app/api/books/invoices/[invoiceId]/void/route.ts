// POST /api/books/invoices/[invoiceId]/void: void a invoice (V2 Phase 2e). Its entry is
// reversed on posting_date and the invoice is marked void; nothing else about it
// changes. Refused while a payment or a credit sits on it. Another
// organisation's invoice is not found.

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { readJson } from '@/lib/http';
import { parseId } from '@/lib/ids';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { listDocuments, voidDocument } from '@/lib/ledger/payables';

const NOT_FOUND = 'Invoice not found';
const Body = z.object({ posting_date: z.string(), override_reason: z.string().trim().min(1).max(500).optional() }).strict();

export async function POST(request: NextRequest, { params }: { params: Promise<{ invoiceId: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const id = parseId((await params).invoiceId);
    if (!Number.isFinite(id)) return bad(NOT_FOUND, 404);
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(Body, json.body);
    if (!parsed.ok) return bad(parsed.error);
    if (!isDate(parsed.data.posting_date)) return bad('posting_date: a date as YYYY-MM-DD');
    const orgId = caller.org.org_id;
    const voided = await withBooks(caller.userId, orgId, (conn) => voidDocument(conn, orgId, 'invoice', id, parsed.data.posting_date), {
      overrideReason: parsed.data.override_reason,
    });
    if (voided === null) return bad(NOT_FOUND, 404);
    const [invoice] = await withBooks(caller.userId, orgId, (conn) => listDocuments(conn, orgId, 'invoice', id));
    return NextResponse.json({ success: true, invoice, reversal_entry_id: voided.reversal });
  } catch (error: any) {
    return booksError(error, 'void the invoice');
  }
}
