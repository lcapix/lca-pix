// POST /api/books/initiatives/{initiativeId}/budgets: a new budget revision: capital, other cost, rebates and financing,
// with its source; approved on a date (now or later), never edited after (V2 Phase 5).
// Another organisation's initiative is not found.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseId } from '@/lib/ids';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { BudgetBody, addBudget, initiativeSummary } from '@/lib/projects/initiatives';

const NOT_FOUND = 'Initiative not found';

export async function POST(request: NextRequest, { params }: { params: Promise<{ initiativeId: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const id = parseId((await params).initiativeId);
    if (!Number.isFinite(id)) return bad(NOT_FOUND, 404);
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(BudgetBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const initiative = await withBooks(caller.userId, orgId, async (conn) => {
      const found = await addBudget(conn, orgId, caller.userId, id, parsed.data);
      if (found === null) return null;
      return initiativeSummary(conn, orgId, id);
    });
    if (!initiative) return bad(NOT_FOUND, 404);
    return NextResponse.json({ success: true, initiative }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'add the budget revision');
  }
}
