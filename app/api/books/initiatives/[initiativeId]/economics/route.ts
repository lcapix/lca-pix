// GET /api/books/initiatives/{initiativeId}/economics?rate=0.05&years=10[&discount=annual|continuous]
// [&tax_rate=&depreciation_years=][&loan_share=&loan_rate=&loan_years=][&as_of=][&sensitivity=0.1]:
// NPV (with tax and a loan when asked), payback, ROI, annualised cost, carbon
// avoided and cost per tonne, and the inputs ranked by how far they move NPV
// (V2 Phase 6). Another organisation's initiative is not found.

import { NextRequest, NextResponse } from 'next/server';
import { parseId } from '@/lib/ids';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { EconomicsQuery, initiativeEconomics } from '@/lib/forecast/economics';

const NOT_FOUND = 'Initiative not found';
const INTS = new Set(['years', 'depreciation_years', 'loan_years']);

export async function GET(request: NextRequest, { params }: { params: Promise<{ initiativeId: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const id = parseId((await params).initiativeId);
    if (!Number.isFinite(id)) return bad(NOT_FOUND, 404);
    const raw: Record<string, unknown> = {};
    for (const [k, v] of request.nextUrl.searchParams.entries()) {
      // The screen's client adds _t to every read so no cache answers it (lib/api-client.ts); it is not an input.
      if (k === '_t') continue;
      raw[k] = INTS.has(k) ? (/^\d{1,2}$/.test(v) ? Number(v) : v) : v;
    }
    const parsed = parseBody(EconomicsQuery, raw);
    if (!parsed.ok) return bad(parsed.error);
    const economics = await withBooks(caller.userId, caller.org.org_id, (conn) => initiativeEconomics(conn, caller.org.org_id, id, parsed.data));
    if (!economics) return bad(NOT_FOUND, 404);
    return NextResponse.json({ success: true, economics });
  } catch (error: any) {
    return booksError(error, 'weigh the initiative');
  }
}
