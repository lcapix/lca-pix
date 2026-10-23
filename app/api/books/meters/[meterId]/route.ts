// PUT /api/books/meters/[meterId]: change a meter's utility, account or meter
// number, unit or cost centre, or retire it (V2 Phase 2d). Its facility and
// service kind stay. Another organisation's meter is not found.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseId } from '@/lib/ids';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { MeterPatch, listMeters } from '@/lib/ledger/sites';

const NOT_FOUND = 'Meter not found';

export async function PUT(request: NextRequest, { params }: { params: Promise<{ meterId: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const id = parseId((await params).meterId);
    if (!Number.isFinite(id)) return bad(NOT_FOUND, 404);
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(MeterPatch, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const set = Object.entries(parsed.data).filter(([, v]) => v !== undefined);
    const row = await withBooks(caller.userId, orgId, async (conn) => {
      if (set.length) {
        await conn.query(`UPDATE meters SET ${set.map(([k]) => `${k} = ?`).join(', ')} WHERE meter_id = ? AND org_id = ?`, [
          ...set.map(([, v]) => v),
          id,
          orgId,
        ]);
      }
      return (await listMeters(conn, orgId, id))[0] ?? null;
    });
    if (!row) return bad(NOT_FOUND, 404);
    return NextResponse.json({ success: true, meter: row });
  } catch (error: any) {
    return booksError(error, 'change the meter');
  }
}
