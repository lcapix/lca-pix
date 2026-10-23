// GET /api/books/margins: margin by customer over their jobs, by currency,
// with how many jobs are still open (their margin not final) and revenue
// invoiced to them on no job (V2 Phase 3f).

import { NextRequest, NextResponse } from 'next/server';
import { withBooks } from '@/lib/ledger/books';
import { booksCaller, booksError } from '@/lib/ledger/http';
import { margins } from '@/lib/costing/jobs';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const customers = await withBooks(caller.userId, caller.org.org_id, (conn) => margins(conn, caller.org.org_id));
    return NextResponse.json({ success: true, customers });
  } catch (error: any) {
    return booksError(error, 'read the margins');
  }
}
