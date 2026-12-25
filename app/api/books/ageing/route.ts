// GET /api/books/ageing?as_of=YYYY-MM-DD: who owes the company and what it
// owes at the end of a day, by how late each is, with the total beside the
// ledger's own balance (T9, lib/ledger/ageing.ts).

import { NextRequest, NextResponse } from 'next/server';
import { ageing } from '@/lib/ledger/ageing';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const asOf = request.nextUrl.searchParams.get('as_of');
    if (!isDate(asOf)) return bad('as_of: a date as YYYY-MM-DD');
    const orgId = caller.org.org_id;
    const sides = await withBooks(caller.userId, orgId, async (conn) => ({
      receivable: await ageing(conn, orgId, 'receivable', asOf),
      payable: await ageing(conn, orgId, 'payable', asOf),
    }));
    return NextResponse.json({ success: true, as_of: asOf, ...sides });
  } catch (error: any) {
    return booksError(error, 'read the balances by age');
  }
}
