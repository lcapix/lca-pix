// GET, POST /api/books/scenarios: scenarios as layers of overrides on the
// forecast (a driver changed by so much a year or a month, a rate set, a
// volume factor), several drivers at once, never a copy (V2 Phase 6; R7).

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { addScenario, listScenarios, ScenarioBody } from '@/lib/forecast/plans';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const scenarios = await withBooks(caller.userId, caller.org.org_id, (conn) => listScenarios(conn, caller.org.org_id));
    return NextResponse.json({ success: true, scenarios });
  } catch (error: any) {
    return booksError(error, 'read the scenarios');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(ScenarioBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const scenario = await withBooks(caller.userId, orgId, async (conn) => (await listScenarios(conn, orgId, await addScenario(conn, orgId, caller.userId, parsed.data)))[0]);
    return NextResponse.json({ success: true, scenario }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'add the scenario');
  }
}
