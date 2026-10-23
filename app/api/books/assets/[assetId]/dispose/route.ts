// POST /api/books/assets/{assetId}/dispose: sold or scrapped. One entry: the
// part month's depreciation, the cost and its accumulated depreciation taken
// off, the proceeds in, and the gain or loss (V2 Phase 3e). Depreciation must
// be posted up to the disposal month first.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseId } from '@/lib/ids';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { DisposeBody, disposeAsset } from '@/lib/costing/assets';

const NOT_FOUND = 'Asset not found';

export async function POST(request: NextRequest, { params }: { params: Promise<{ assetId: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const assetId = parseId((await params).assetId);
    if (!Number.isFinite(assetId)) return bad(NOT_FOUND, 404);
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(DisposeBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    if (!isDate(parsed.data.disposed_on)) return bad('disposed_on: a date as YYYY-MM-DD');
    const orgId = caller.org.org_id;
    const disposal = await withBooks(caller.userId, orgId, (conn) => disposeAsset(conn, orgId, assetId, parsed.data), { overrideReason: parsed.data.override_reason });
    if (!disposal) return bad(NOT_FOUND, 404);
    return NextResponse.json({ success: true, disposal }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'dispose of the asset');
  }
}
