// POST /api/books/exports/pcf: a job's product carbon footprint in PACT's
// exchange format (Technical Specifications 3.0.3, ProductFootprint; ISO
// 14067). What the books hold comes from the books; the product's mass, its
// fossil carbon content and what is exempted are asked for with their
// sources, never filled in (V2 Phase 7).

import { NextRequest, NextResponse } from 'next/server';
import { enforceRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { PcfBody, pcfForJob } from '@/lib/exports/pact';

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    // Per person, a limit on exports (SECURITY_PLAN.md S7).
    const limited = await enforceRateLimit(RATE_LIMITS.exports, [caller.userId]);
    if (limited) return limited;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(PcfBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const footprint = await withBooks(caller.userId, caller.org.org_id, (conn) => pcfForJob(conn, caller.org.org_id, parsed.data));
    if (!footprint) return bad('Job not found', 404);
    return NextResponse.json(footprint);
  } catch (error: any) {
    return booksError(error, 'export the footprint');
  }
}
