// GET, POST /api/books/tax-codes: the sales tax rates the organisation
// charges (V2 Phase 2f), each as its authority publishes it, with the source
// and the dates it holds, accruing to a liability account. Two rates for one
// code may not hold on the same day.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { addTaxCode, listTaxCodes, TaxCodeBody } from '@/lib/ledger/tax';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const tax_codes = await withBooks(caller.userId, caller.org.org_id, (conn) => listTaxCodes(conn, caller.org.org_id));
    return NextResponse.json({ success: true, tax_codes });
  } catch (error: any) {
    return booksError(error, 'read the tax codes');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(TaxCodeBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const tax_code = await withBooks(caller.userId, caller.org.org_id, (conn) => addTaxCode(conn, caller.org.org_id, parsed.data));
    return NextResponse.json({ success: true, tax_code }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'add the tax code');
  }
}
