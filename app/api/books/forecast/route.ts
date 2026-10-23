// GET /api/books/forecast?as_of=YYYY-MM-DD[&facility_id=N][&scenario_id=N]:
// the next twelve months of spend after the date, by month and for the year,
// per facility, cost centre and account, with the carbon on the same drivers,
// an interval, the budget beside it (the revision approved strictly before
// the date), and every figure labelled a projection with its reason; a
// scenario's overrides applied when one is named (V2 Phase 6). Beside it,
// the readiness of the 24 months before the date for a forecast model
// (Phase 8, RIGOUR.md 4): a plant that fails it gets the data-gap report.

import { NextRequest, NextResponse } from 'next/server';
import { parseId } from '@/lib/ids';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { forecast } from '@/lib/forecast/project';
import { readinessFor } from '@/lib/checks/readiness';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const q = request.nextUrl.searchParams;
    const asOf = q.get('as_of') ?? new Date().toISOString().slice(0, 10);
    if (!isDate(asOf)) return bad('as_of: a date as YYYY-MM-DD');
    const ids: Record<string, number | null> = {};
    for (const k of ['facility_id', 'scenario_id']) {
      const raw = q.get(k);
      ids[k] = raw === null ? null : parseId(raw);
      if (ids[k] !== null && !Number.isFinite(ids[k])) return bad(`${k}: an id`);
    }
    const orgId = caller.org.org_id;
    const result = await withBooks(caller.userId, orgId, async (conn) => {
      if (ids.scenario_id !== null) {
        const [found] = (await conn.query(`SELECT 1 AS x FROM scenarios WHERE scenario_id = ? AND org_id = ?`, [ids.scenario_id, orgId]))[0] as any[];
        if (!found) return null;
      }
      const projection = await forecast(conn, orgId, { as_of: asOf, facility_id: ids.facility_id, scenario_id: ids.scenario_id });
      const [y, m, d] = asOf.split('-').map(Number);
      const from = new Date(Date.UTC(y - 2, m - 1, d + 1)).toISOString().slice(0, 10);
      return { ...projection, model: await readinessFor(conn, orgId, 'forecast_model', { from, to: asOf }) };
    });
    if (!result) return bad('Scenario not found', 404);
    return NextResponse.json({ success: true, forecast: result });
  } catch (error: any) {
    return booksError(error, 'make the forecast');
  }
}
