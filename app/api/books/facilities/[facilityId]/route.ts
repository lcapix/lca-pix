// PUT /api/books/facilities/[facilityId]: rename a site, set its NAICS code
// or grid region, or retire it (V2 Phase 2d). Another organisation's
// facility is not found.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseId } from '@/lib/ids';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { FacilityPatch, listFacilities } from '@/lib/ledger/sites';

const NOT_FOUND = 'Facility not found';

export async function PUT(request: NextRequest, { params }: { params: Promise<{ facilityId: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const id = parseId((await params).facilityId);
    if (!Number.isFinite(id)) return bad(NOT_FOUND, 404);
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(FacilityPatch, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const set = Object.entries(parsed.data).filter(([, v]) => v !== undefined);
    const row = await withBooks(caller.userId, orgId, async (conn) => {
      if (set.length) {
        await conn.query(`UPDATE facilities SET ${set.map(([k]) => `${k} = ?`).join(', ')} WHERE facility_id = ? AND org_id = ?`, [
          ...set.map(([, v]) => v),
          id,
          orgId,
        ]);
      }
      return (await listFacilities(conn, orgId, id))[0] ?? null;
    });
    if (!row) return bad(NOT_FOUND, 404);
    return NextResponse.json({ success: true, facility: row });
  } catch (error: any) {
    return booksError(error, 'change the facility');
  }
}
