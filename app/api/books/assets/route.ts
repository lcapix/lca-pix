// GET, POST /api/books/assets: fixed assets at or above the capitalisation
// threshold, with depreciation so far, net book value and a machine-hour rate
// where the practical hours are given; and the register against the ledger,
// account by account (V2 Phase 3e). Making an asset posts nothing: its bill
// (a line on the asset's cost account) or an opening entry carries the cost.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { addAsset, AssetBody, assetDetail, listAssets } from '@/lib/costing/assets';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const asOf = request.nextUrl.searchParams.get('as_of');
    if (asOf !== null && !isDate(asOf)) return bad('as_of: a date as YYYY-MM-DD');
    const result = await withBooks(caller.userId, caller.org.org_id, (conn) => listAssets(conn, caller.org.org_id, asOf));
    return NextResponse.json({ success: true, ...result });
  } catch (error: any) {
    return booksError(error, 'read the assets');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(AssetBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    for (const d of [parsed.data.acquired_on, parsed.data.placed_in_service]) if (d !== undefined && !isDate(d)) return bad('acquired_on, placed_in_service: dates as YYYY-MM-DD');
    const orgId = caller.org.org_id;
    const asset = await withBooks(caller.userId, orgId, async (conn) => {
      const assetId = await addAsset(conn, orgId, caller.userId, parsed.data);
      return assetDetail(conn, orgId, assetId);
    });
    return NextResponse.json({ success: true, ...asset }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'add the asset');
  }
}
