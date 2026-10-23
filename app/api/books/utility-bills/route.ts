// GET, POST /api/books/utility-bills: bills from the utilities, each for a
// meter over a service period, with charges by type (energy, demand, fixed,
// fee, tax, credit) (V2 Phase 2g). A line without an account goes to the
// default for its meter's service kind and charge type (electricity energy
// 5200, demand 5210, the rest 5220; gas 5300; water and sewer 5400; waste
// 5500), on the meter's cost centre. Posted as a bill (payable).

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { DuplicateDocument } from '@/lib/ledger/payables';
import { enterUtilityBill, listUtilityBills, UtilityBillBody } from '@/lib/ledger/utility-bills';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const utility_bills = await withBooks(caller.userId, caller.org.org_id, (conn) => listUtilityBills(conn, caller.org.org_id));
    return NextResponse.json({ success: true, utility_bills });
  } catch (error: any) {
    return booksError(error, 'read the utility bills');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(UtilityBillBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const id = await withBooks(caller.userId, orgId, (conn) => enterUtilityBill(conn, orgId, caller.userId, parsed.data), {
      overrideReason: parsed.data.override_reason,
    });
    const [utility_bill] = await withBooks(caller.userId, orgId, (conn) => listUtilityBills(conn, orgId, id));
    return NextResponse.json({ success: true, utility_bill }, { status: 201 });
  } catch (error: any) {
    if (error instanceof DuplicateDocument) return NextResponse.json({ error: error.message, duplicate_of: error.first }, { status: 409 });
    return booksError(error, 'enter the utility bill');
  }
}
