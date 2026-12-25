// POST /api/books/accruals/[entryId]/take-back: a cost set aside taken back
// (the bill came before the close, or the amount was wrong). The journal
// keeps every entry (T9, lib/ledger/accruals.ts).

import { NextRequest, NextResponse } from 'next/server';
import { takeBack } from '@/lib/ledger/accruals';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';

export async function POST(request: NextRequest, { params }: { params: Promise<{ entryId: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const { entryId } = await params;
    if (!/^\d{1,9}$/.test(entryId)) return bad('No cost set aside with that number', 404);
    const orgId = caller.org.org_id;
    const done = await withBooks(caller.userId, orgId, (conn) => takeBack(conn, orgId, Number(entryId)));
    if (!done) return bad('No cost set aside with that number', 404);
    return NextResponse.json({ success: true, ...done }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'take the cost back');
  }
}
