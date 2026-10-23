// PUT /api/books/periods/[periodId]: close a period, or open it again (V2
// Phase 2c). A closed period refuses postings; only the organisation's named
// role may post into it, giving a reason the books log. Another
// organisation's period is not found (row-level security).

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseId } from '@/lib/ids';
import { parseBody, PeriodPatch } from '@/lib/ledger/requests';
import { listPeriods, withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';

const NOT_FOUND = 'Period not found';

export async function PUT(request: NextRequest, { params }: { params: Promise<{ periodId: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const periodId = parseId((await params).periodId);
    if (!Number.isFinite(periodId)) return bad(NOT_FOUND, 404);
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(PeriodPatch, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const period = await withBooks(caller.userId, caller.org.org_id, async (conn) => {
      if (parsed.data.closed) {
        await conn.query(`UPDATE fiscal_periods SET is_closed = true, closed_at = now(), closed_by = ? WHERE period_id = ? AND org_id = ? AND NOT is_closed`, [
          caller.userId,
          periodId,
          caller.org.org_id,
        ]);
      } else {
        await conn.query(`UPDATE fiscal_periods SET is_closed = false, closed_at = NULL, closed_by = NULL WHERE period_id = ? AND org_id = ?`, [periodId, caller.org.org_id]);
      }
      return (await listPeriods(conn, caller.org.org_id, periodId))[0] ?? null;
    });
    if (!period) return bad(NOT_FOUND, 404);
    return NextResponse.json({ success: true, period });
  } catch (error: any) {
    return booksError(error, 'change the period');
  }
}
