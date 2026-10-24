// GET /api/books/events?from=YYYY-MM-DD&to=YYYY-MM-DD&action=&before=&limit=:
// the books' history, newest first (V2 Phase 9a): postings, reversals, voids,
// bank matches, months closed and reopened, accounts and settings changed,
// each with who and when, and the reason when one was given.

import { NextRequest, NextResponse } from 'next/server';
import { parseId } from '@/lib/ids';
import { withBooks } from '@/lib/ledger/books';
import { EVENT_ACTIONS, listEvents, type EventAction } from '@/lib/ledger/events';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const q = request.nextUrl.searchParams;
    const from = q.get('from');
    const to = q.get('to');
    const action = q.get('action');
    const before = q.get('before');
    const limit = q.get('limit');
    if ((from !== null && !isDate(from)) || (to !== null && !isDate(to))) return bad('from, to: dates as YYYY-MM-DD');
    if (action !== null && !(EVENT_ACTIONS as readonly string[]).includes(action)) return bad(`action: one of ${EVENT_ACTIONS.join(', ')}`);
    if (before !== null && !Number.isFinite(parseId(before))) return bad('before: an event id');
    if (limit !== null && !(/^\d{1,3}$/.test(limit) && Number(limit) >= 1 && Number(limit) <= 500)) return bad('limit: 1 to 500');
    const events = await withBooks(caller.userId, caller.org.org_id, (conn) =>
      listEvents(conn, caller.org.org_id, {
        from,
        to,
        action: action as EventAction | null,
        before: before === null ? null : parseId(before),
        limit: limit === null ? undefined : Number(limit),
      }),
    );
    return NextResponse.json({ success: true, events });
  } catch (error: any) {
    return booksError(error, "read the books' history");
  }
}
