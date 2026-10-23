// GET /api/books/assets/{assetId}: one asset with both books (the management
// schedule, posted and to come; the MACRS tax schedule from Pub 946, or the
// mid-quarter flag), its usage and its maintenance (V2 Phase 3e). Another
// organisation's asset is not found.

import { NextRequest, NextResponse } from 'next/server';
import { parseId } from '@/lib/ids';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { assetDetail } from '@/lib/costing/assets';

const NOT_FOUND = 'Asset not found';

export async function GET(request: NextRequest, { params }: { params: Promise<{ assetId: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const assetId = parseId((await params).assetId);
    if (!Number.isFinite(assetId)) return bad(NOT_FOUND, 404);
    const asset = await withBooks(caller.userId, caller.org.org_id, (conn) => assetDetail(conn, caller.org.org_id, assetId));
    if (!asset) return bad(NOT_FOUND, 404);
    return NextResponse.json({ success: true, ...asset });
  } catch (error: any) {
    return booksError(error, 'read the asset');
  }
}
