// POST /api/books/payments/[paymentId]/allocations: allocate what is left of a
// payment (a prepayment, a deposit) to a bill or an invoice (V2 Phase 2e).
// The database refuses more than the payment has left or the document has
// open, and a party, currency or direction that does not fit. Another
// organisation's payment is not found.

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { readJson } from '@/lib/http';
import { parseId } from '@/lib/ids';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { allocate, listPayments } from '@/lib/ledger/payables';

const NOT_FOUND = 'Payment not found';
const Body = z
  .object({
    bill_id: z.number().int().positive().optional(),
    invoice_id: z.number().int().positive().optional(),
    amount: z.union([z.string(), z.number()]),
  })
  .strict();

export async function POST(request: NextRequest, { params }: { params: Promise<{ paymentId: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const id = parseId((await params).paymentId);
    if (!Number.isFinite(id)) return bad(NOT_FOUND, 404);
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(Body, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const payment = await withBooks(caller.userId, orgId, async (conn) => {
      if (!(await listPayments(conn, orgId, id)).length) return null;
      await allocate(conn, orgId, id, parsed.data);
      return (await listPayments(conn, orgId, id))[0];
    });
    if (!payment) return bad(NOT_FOUND, 404);
    return NextResponse.json({ success: true, payment }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'allocate the payment');
  }
}
