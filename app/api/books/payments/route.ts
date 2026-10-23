// GET, POST /api/books/payments: payments made or received at the bank and
// recorded here (V2 Phase 2e; D1: V2 never moves money). Each posts against
// the bank's account and the vendor's payable or the customer's receivable,
// and is allocated to the bills or invoices it settles, in parts or whole;
// what is not allocated is a prepayment (or a deposit). The database refuses
// an allocation over what the payment holds or the document has open.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { listPayments, PaymentBody, recordPayment } from '@/lib/ledger/payables';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const payments = await withBooks(caller.userId, caller.org.org_id, (conn) => listPayments(conn, caller.org.org_id));
    return NextResponse.json({ success: true, payments });
  } catch (error: any) {
    return booksError(error, 'read the payments');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(PaymentBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    if (!isDate(parsed.data.payment_date)) return bad('payment_date: a date as YYYY-MM-DD');
    const orgId = caller.org.org_id;
    const id = await withBooks(caller.userId, orgId, (conn) => recordPayment(conn, orgId, caller.userId, parsed.data), {
      overrideReason: parsed.data.override_reason,
    });
    const [payment] = await withBooks(caller.userId, orgId, (conn) => listPayments(conn, orgId, id));
    return NextResponse.json({ success: true, payment }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'record the payment');
  }
}
