// PUT /api/books/cost-centers/[costCenterId]: rename a cost centre, change
// its kind, retire it, or make it the default a line takes when it names no
// centre (V2 Phase 2d). Its facility and code stay. Another organisation's
// centre is not found.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseId } from '@/lib/ids';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { CostCenterPatch, listCostCenters } from '@/lib/ledger/sites';

const NOT_FOUND = 'Cost centre not found';

export async function PUT(request: NextRequest, { params }: { params: Promise<{ costCenterId: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const id = parseId((await params).costCenterId);
    if (!Number.isFinite(id)) return bad(NOT_FOUND, 404);
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(CostCenterPatch, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const { is_default, ...fields } = parsed.data;
    const set = Object.entries(fields).filter(([, v]) => v !== undefined);
    const row = await withBooks(caller.userId, orgId, async (conn) => {
      const [found] = await listCostCenters(conn, orgId, id);
      if (!found) return null;
      if (set.length) {
        await conn.query(`UPDATE cost_centers SET ${set.map(([k]) => `${k} = ?`).join(', ')} WHERE cost_center_id = ? AND org_id = ?`, [
          ...set.map(([, v]) => v),
          id,
          orgId,
        ]);
      }
      if (is_default) await conn.query(`UPDATE org_settings SET default_cost_center_id = ? WHERE org_id = ?`, [id, orgId]);
      return (await listCostCenters(conn, orgId, id))[0];
    });
    if (!row) return bad(NOT_FOUND, 404);
    return NextResponse.json({ success: true, cost_center: row });
  } catch (error: any) {
    return booksError(error, 'change the cost centre');
  }
}
