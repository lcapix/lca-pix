// GET /api/books/year-end?fiscal_year=YYYY[&file=NAME|&format=json]: the
// accountant's year-end set (V2 Phase 8): the fiscal year's books in the
// AICPA Audit Data Standards' General Ledger files (GL_Detail, Trial_Balance,
// Chart_Of_Accounts and the listings they refer to), with the fixed-asset
// schedule and the vendors' totals beside them, as one ZIP; one file of it
// by name; or, as JSON, the standard's control totals and the files' names.
// The owner, an admin or the accountant; payroll words only for the roles
// that see wages (D8).

import { NextRequest, NextResponse } from 'next/server';
import { enforceRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { yearEnd } from '@/lib/exports/year-end';
import { zip } from '@/lib/exports/zip';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    // Per person, a limit on exports (SECURITY_PLAN.md S7).
    const limited = await enforceRateLimit(RATE_LIMITS.exports, [caller.userId]);
    if (limited) return limited;
    const q = request.nextUrl.searchParams;
    const raw = q.get('fiscal_year') ?? '';
    if (!/^\d{4}$/.test(raw)) return bad('fiscal_year: a year such as 2025 (the calendar year the fiscal year starts in)');
    const out = await withBooks(caller.userId, caller.org.org_id, (conn) => yearEnd(conn, caller.org.org_id, caller.org.org_role, Number(raw)));
    if (q.get('format') === 'json') {
      return NextResponse.json({ success: true, fiscal_year: out.fiscal_year, from: out.from, to: out.to, files: out.files.map((f) => f.name), control: out.control });
    }
    const name = q.get('file');
    if (name !== null) {
      const f = out.files.find((x) => x.name === name);
      if (!f) return bad('No such file in the year-end set', 404);
      return new NextResponse(f.text, {
        status: 200,
        headers: { 'Content-Type': f.name.endsWith('.csv') ? 'text/csv; charset=utf-8' : 'text/plain; charset=utf-8', 'Content-Disposition': `attachment; filename="${f.name}"` },
      });
    }
    const body = zip(out.files.map((f) => ({ name: f.name, data: f.text })));
    return new NextResponse(new Uint8Array(body), {
      status: 200,
      headers: { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="year-end-${out.fiscal_year}.zip"` },
    });
  } catch (error: any) {
    return booksError(error, 'make the year-end export');
  }
}
