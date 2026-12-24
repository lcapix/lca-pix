// POST /api/books/year-close/reopen: the owner reopens a closed year, with a
// reason (V2 Phase 9b). It posts the exact reversal of each closing entry.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { z } from 'zod';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { reopenYear } from '@/lib/ledger/year-close';

const Body = z.object({
  fiscal_year: z.number().int().min(1990).max(2100),
  reason: z.string().trim().min(1).max(500),
}).strict();

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    if (caller.org.org_role !== 'owner') return bad("Only the organisation's owner can reopen a closed year.", 403);
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(Body, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const out = await withBooks(
      caller.userId,
      caller.org.org_id,
      (conn) => reopenYear(conn, caller.org.org_id, parsed.data.fiscal_year, parsed.data.reason),
      { overrideReason: parsed.data.reason },
    );
    return NextResponse.json({ success: true, ...out });
  } catch (error: any) {
    return booksError(error, 'reopen the year');
  }
}
