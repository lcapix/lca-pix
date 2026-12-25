// GET /api/books/waste-checks?year=&facility_id=: one site's hazardous waste by month against EPA's generator sizes, and
// its chemicals against EPA's TRI limits, each with the page the rule is on (sprint V2, T4, C2). A check, not legal advice.

import { NextRequest, NextResponse } from 'next/server';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { listFacilities } from '@/lib/ledger/sites';
import { wasteChecks } from '@/lib/site/waste';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const p = request.nextUrl.searchParams, year = p.get('year') ?? String(new Date().getUTCFullYear()), site = p.get('facility_id');
    if (!/^(19|20)\d{2}$/.test(year)) return bad('year is four digits');
    if (site !== null && !/^\d{1,9}$/.test(site)) return bad('facility_id is a number');
    const orgId = caller.org.org_id;
    const checks = await withBooks(caller.userId, orgId, async (conn) => {
      const id = site === null ? Number((await listFacilities(conn, orgId))[0]?.facility_id ?? 0) : Number(site);
      return id ? wasteChecks(conn, orgId, { year: Number(year), facilityId: id }) : null;
    });
    return checks || site === null ? NextResponse.json({ success: true, checks }) : bad('No such site in this company', 404);
  } catch (error: any) {
    return booksError(error, 'check the waste');
  }
}
