// POST /api/books/assets/{assetId}/maintenance: preventive or corrective work,
// or an inspection, with the downtime and the vendor's bill that carried its
// cost (V2 Phase 3e).

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseId } from '@/lib/ids';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { addMaintenance, assetDetail, MaintenanceBody } from '@/lib/costing/assets';

const NOT_FOUND = 'Asset not found';

export async function POST(request: NextRequest, { params }: { params: Promise<{ assetId: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const assetId = parseId((await params).assetId);
    if (!Number.isFinite(assetId)) return bad(NOT_FOUND, 404);
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(MaintenanceBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    if (!isDate(parsed.data.performed_on)) return bad('performed_on: a date as YYYY-MM-DD');
    const orgId = caller.org.org_id;
    const asset = await withBooks(caller.userId, orgId, async (conn) =>
      (await addMaintenance(conn, orgId, caller.userId, assetId, parsed.data)) === null ? null : assetDetail(conn, orgId, assetId),
    );
    if (!asset) return bad(NOT_FOUND, 404);
    return NextResponse.json({ success: true, ...asset }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'record the maintenance');
  }
}
