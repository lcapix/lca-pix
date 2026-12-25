// GET, POST /api/books/activity-records: travel, commuting, freight and chemicals used (sprint V2, T4, C1; migrate-303). Each row comes
// back with its carbon worked out at the published factor, and the sum in words.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { listFacilities } from '@/lib/ledger/sites';
import { activityRows, addActivity } from '@/lib/carbon/activity';
import { ActivityBody } from '@/lib/site/bodies';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const p = request.nextUrl.searchParams;
    const from = p.get('from') ?? '1900-01-01', to = p.get('to') ?? '2999-12-31', site = p.get('facility_id');
    if (!isDate(from) || !isDate(to)) return bad('from and to are dates as YYYY-MM-DD');
    if (site !== null && !/^\d{1,9}$/.test(site)) return bad('facility_id is a number');
    const rows = await withBooks(caller.userId, caller.org.org_id, (conn) => activityRows(conn, caller.org.org_id, { from, to, facilityId: site === null ? null : Number(site) }));
    return NextResponse.json({ success: true, rows });
  } catch (error: any) {
    return booksError(error, 'read the activity');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody<any>(ActivityBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const b = parsed.data, orgId = caller.org.org_id;
    const id = await withBooks(caller.userId, orgId, async (conn) => {
      if (!(await listFacilities(conn, orgId, b.facility_id)).length) return null;
      return addActivity(conn, orgId, caller.userId, { facilityId: b.facility_id, kind: b.kind, day: b.happened_on, what: b.description, mode: b.mode, distance: b.distance, distanceUnit: b.distance_unit, times: b.times, quantity: b.quantity, quantityUnit: b.quantity_unit, cas: b.cas_number, chemicalUse: b.chemical_use, inAlloy: b.in_alloy, source: b.source, sourceKind: 'typed' });
    });
    return id === null ? bad('No such site in this company', 404) : NextResponse.json({ success: true, id }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'add the activity');
  }
}
