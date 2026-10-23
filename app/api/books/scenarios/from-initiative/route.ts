// POST /api/books/scenarios/from-initiative: a scenario from an initiative's
// planned savings: each saved quantity lowers its driver on the utility lines
// that carry it, so every bill part it touches moves; what cannot be modelled
// is listed (V2 Phase 6).

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { FromInitiativeBody, scenarioFromInitiative } from '@/lib/forecast/plans';

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(FromInitiativeBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const scenario = await withBooks(caller.userId, orgId, (conn) => scenarioFromInitiative(conn, orgId, caller.userId, parsed.data));
    if (!scenario) return bad('Initiative not found', 404);
    return NextResponse.json({ success: true, scenario }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'make the scenario');
  }
}
