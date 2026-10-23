// GET /api/books/cost-reconciliation?run_id=N: for a cost run's period, the
// ledger's cost against job costs + unused capacity + overhead, by currency,
// to the cent (the Phase 3 gate's identity; V2 Phase 3f). A difference is a
// finding: the ledger changed after the run, or charges do not match it.

import { NextRequest, NextResponse } from 'next/server';
import { parseId } from '@/lib/ids';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { costReconciliation } from '@/lib/costing/jobs';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const runId = parseId(request.nextUrl.searchParams.get('run_id') ?? '');
    if (!Number.isFinite(runId)) return bad('run_id: an allocation run id');
    const result = await withBooks(caller.userId, caller.org.org_id, (conn) => costReconciliation(conn, caller.org.org_id, runId));
    if (!result) return bad('Allocation run not found', 404);
    return NextResponse.json({ success: true, ...result });
  } catch (error: any) {
    return booksError(error, 'reconcile the costs');
  }
}
