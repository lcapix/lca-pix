// GET, POST /api/books/accruals: costs set aside at a month end for bills
// that are late (T9, lib/ledger/accruals.ts). GET ?month_end= lists what is
// set aside and the vendors whose bill may be late. POST sets one aside and
// posts its reversal on the next day, together.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { AccrualBody, isMonthEnd, listSetAside, maybeLate, setAside } from '@/lib/ledger/accruals';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { parseBody } from '@/lib/ledger/requests';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const monthEnd = request.nextUrl.searchParams.get('month_end');
    if (!isDate(monthEnd) || !isMonthEnd(monthEnd)) return bad('month_end: the last day of a month as YYYY-MM-DD');
    const orgId = caller.org.org_id;
    const found = await withBooks(caller.userId, orgId, async (conn) => ({
      set_aside: await listSetAside(conn, orgId, monthEnd),
      maybe_late: await maybeLate(conn, orgId, monthEnd),
    }));
    return NextResponse.json({ success: true, month_end: monthEnd, ...found });
  } catch (error: any) {
    return booksError(error, 'read the costs set aside');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(AccrualBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const posted = await withBooks(caller.userId, orgId, (conn) => setAside(conn, orgId, parsed.data), { overrideReason: parsed.data.override_reason ?? null });
    return NextResponse.json({ success: true, ...posted }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'set the cost aside');
  }
}
