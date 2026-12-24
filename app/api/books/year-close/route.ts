// GET, POST /api/books/year-close: preview a fiscal year's close, and close it
// (V2 Phase 9b). The owner or an admin closes. A month still open, an earlier
// year not closed, or a trial balance that does not balance refuses it. The
// closing entry is logged with the year.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { z } from 'zod';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { closeYear, previewYearClose } from '@/lib/ledger/year-close';

// reason (T9): kept in the books' history with the year, as reopening one keeps its own.
const Body = z.object({ fiscal_year: z.number().int().min(1990).max(2100), reason: z.string().trim().min(1).max(500).optional() }).strict();

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const raw = request.nextUrl.searchParams.get('fiscal_year') ?? '';
    if (!/^\d{4}$/.test(raw)) return bad('fiscal_year: a year such as 2024 (the calendar year the fiscal year starts in)');
    const year = Number(raw);
    if (year < 1990 || year > 2100) return bad('fiscal_year: a year such as 2024 (the calendar year the fiscal year starts in)');
    const preview = await withBooks(caller.userId, caller.org.org_id, (conn) => previewYearClose(conn, caller.org.org_id, year));
    return NextResponse.json({ success: true, ...preview });
  } catch (error: any) {
    return booksError(error, 'preview the year-end close');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request, ['owner', 'admin']);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(Body, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const closed = await withBooks(caller.userId, caller.org.org_id, (conn) => closeYear(conn, caller.org.org_id, parsed.data.fiscal_year), {
      overrideReason: parsed.data.reason,
    });
    return NextResponse.json({ success: true, ...closed });
  } catch (error: any) {
    return booksError(error, 'close the year');
  }
}
