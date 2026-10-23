// GET, POST /api/books/customers: the current organisation's customers (V2 Phase 2e).
// A name is used once per organisation.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { addParty, listParties, PartyBody } from '@/lib/ledger/payables';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const customers = await withBooks(caller.userId, caller.org.org_id, (conn) => listParties(conn, caller.org.org_id, 'customer'));
    return NextResponse.json({ success: true, customers });
  } catch (error: any) {
    return booksError(error, 'read the customers');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(PartyBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const customer = await withBooks(caller.userId, caller.org.org_id, (conn) => addParty(conn, caller.org.org_id, 'customer', parsed.data));
    return NextResponse.json({ success: true, customer }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'add the customer');
  }
}
