// GET, POST /api/books/facilities: the current organisation's sites (V2
// Phase 2d). A facility holds its cost centres and meters; its NAICS code and
// grid region are what peer benchmarks and electricity carbon read.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { FacilityBody, listFacilities } from '@/lib/ledger/sites';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const facilities = await withBooks(caller.userId, caller.org.org_id, (conn) => listFacilities(conn, caller.org.org_id));
    return NextResponse.json({ success: true, facilities });
  } catch (error: any) {
    return booksError(error, 'read the facilities');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(FacilityBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const b = parsed.data;
    const orgId = caller.org.org_id;
    const row = await withBooks(caller.userId, orgId, async (conn) => {
      const [r]: any = await conn.query(
        `INSERT INTO facilities (org_id, facility_name, naics_code, region_code) VALUES (?, ?, ?, ?)`,
        [orgId, b.facility_name, b.naics_code ?? null, b.region_code ?? null],
      );
      return (await listFacilities(conn, orgId, r.insertId))[0];
    });
    return NextResponse.json({ success: true, facility: row }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'add the facility');
  }
}
