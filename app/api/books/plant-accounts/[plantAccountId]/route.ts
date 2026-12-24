// PUT /api/books/plant-accounts/[plantAccountId]: map one of the plant's own
// accounts onto an account of these books, or clear the mapping (V2 Phase
// 2d). Mapping to another organisation's account is refused (a composite
// key); another organisation's plant account is not found.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseId } from '@/lib/ids';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { listPlantAccounts, PlantAccountPatch } from '@/lib/ledger/sites';

const NOT_FOUND = 'Plant account not found';

export async function PUT(request: NextRequest, { params }: { params: Promise<{ plantAccountId: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const id = parseId((await params).plantAccountId);
    if (!Number.isFinite(id)) return bad(NOT_FOUND, 404);
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(PlantAccountPatch, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const row = await withBooks(caller.userId, orgId, async (conn) => {
      const mapped = parsed.data.account_id;
      await conn.query(
        `UPDATE plant_accounts SET account_id = ?, mapped_by = ?, mapped_at = CASE WHEN ?::integer IS NULL THEN NULL ELSE now() END
          WHERE plant_account_id = ? AND org_id = ?`,
        [mapped, mapped === null ? null : caller.userId, mapped, id, orgId],
      );
      return (await listPlantAccounts(conn, orgId, id))[0] ?? null;
    });
    if (!row) return bad(NOT_FOUND, 404);
    return NextResponse.json({ success: true, plant_account: row });
  } catch (error: any) {
    return booksError(error, 'map the account');
  }
}
