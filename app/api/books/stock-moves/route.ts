// GET, POST /api/books/stock-moves: the moves of an item, a location or a job
// with the stock after each (quantity, value, kg CO2e, averages, uncounted
// quantity, below zero); and recording an issue to a job or a cost centre,
// scrap, a count, a return to the vendor, or a customer's material in or out,
// each valued at the chain's average on its date (V2 Phase 3d).

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { listMoves, MoveBody, recordMove } from '@/lib/costing/inventory';

const idParam = (v: string | null) => (v === null ? null : /^[1-9]\d{0,9}$/.test(v) ? Number(v) : NaN);

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const q = request.nextUrl.searchParams;
    const f = { item_id: idParam(q.get('item_id')), location_id: idParam(q.get('location_id')), job_id: idParam(q.get('job_id')) };
    if (Object.values(f).some((v) => Number.isNaN(v))) return bad('item_id, location_id, job_id: ids');
    const moves = await withBooks(caller.userId, caller.org.org_id, (conn) => listMoves(conn, caller.org.org_id, f));
    return NextResponse.json({ success: true, moves });
  } catch (error: any) {
    return booksError(error, 'read the stock moves');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(MoveBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    if (!isDate(parsed.data.move_date)) return bad('move_date: a date as YYYY-MM-DD');
    const orgId = caller.org.org_id;
    const move = await withBooks(caller.userId, orgId, (conn) => recordMove(conn, orgId, caller.userId, parsed.data), {
      overrideReason: parsed.data.override_reason,
    });
    return NextResponse.json({ success: true, move }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'record the stock move');
  }
}
