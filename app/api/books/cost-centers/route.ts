// GET, POST /api/books/cost-centers: the parts of each facility that gather
// cost (V2 Phase 2d): production centres take products' costs, service
// centres are allocated to them (Phase 3). A centre belongs to one facility
// of the caller's organisation; another organisation's facility is refused.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { CostCenterBody, listCostCenters } from '@/lib/ledger/sites';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const cost_centers = await withBooks(caller.userId, caller.org.org_id, (conn) => listCostCenters(conn, caller.org.org_id));
    return NextResponse.json({ success: true, cost_centers });
  } catch (error: any) {
    return booksError(error, 'read the cost centres');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(CostCenterBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const b = parsed.data;
    const orgId = caller.org.org_id;
    const row = await withBooks(caller.userId, orgId, async (conn) => {
      const [r]: any = await conn.query(
        `INSERT INTO cost_centers (org_id, facility_id, code, center_name, center_kind) VALUES (?, ?, ?, ?, ?)`,
        [orgId, b.facility_id, b.code, b.center_name, b.center_kind ?? 'production'],
      );
      return (await listCostCenters(conn, orgId, r.insertId))[0];
    });
    return NextResponse.json({ success: true, cost_center: row }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'add the cost centre');
  }
}
