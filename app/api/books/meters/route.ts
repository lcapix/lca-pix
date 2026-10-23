// GET, POST /api/books/meters: utility meters at each facility (V2 Phase 2d),
// by the IEC CIM ServiceKind names Green Button uses, with the account and
// meter numbers as the utility's bill prints them, and the unit it reads in.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { MeterBody, listMeters } from '@/lib/ledger/sites';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const meters = await withBooks(caller.userId, caller.org.org_id, (conn) => listMeters(conn, caller.org.org_id));
    return NextResponse.json({ success: true, meters });
  } catch (error: any) {
    return booksError(error, 'read the meters');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(MeterBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const b = parsed.data;
    const orgId = caller.org.org_id;
    const row = await withBooks(caller.userId, orgId, async (conn) => {
      const [r]: any = await conn.query(
        `INSERT INTO meters (org_id, facility_id, cost_center_id, service_kind, utility_name, account_number, meter_number, unit) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [orgId, b.facility_id, b.cost_center_id ?? null, b.service_kind, b.utility_name ?? null, b.account_number ?? null, b.meter_number ?? null, b.unit],
      );
      return (await listMeters(conn, orgId, r.insertId))[0];
    });
    return NextResponse.json({ success: true, meter: row }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'add the meter');
  }
}
