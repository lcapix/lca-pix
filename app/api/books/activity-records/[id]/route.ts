// DELETE /api/books/activity-records/{id}: takes a row back. It is kept, marked ended, and counts nowhere.

import { NextRequest, NextResponse } from 'next/server';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { endRow } from '@/lib/carbon/activity';

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const { id } = await params;
    if (!/^\d{1,9}$/.test(id)) return bad('No such row', 404);
    const gone = await withBooks(caller.userId, caller.org.org_id, (conn) => endRow(conn, caller.org.org_id, caller.userId, 'activity_records', Number(id)));
    return gone ? NextResponse.json({ success: true }) : bad('No such row', 404);
  } catch (error: any) {
    return booksError(error, 'take the row back');
  }
}
