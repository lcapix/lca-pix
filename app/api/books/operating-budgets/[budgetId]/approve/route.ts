// POST /api/books/operating-budgets/{budgetId}/approve: approve a budget
// revision on a date; from then on its lines never change (V2 Phase 6).
// Another organisation's budget is not found.

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { readJson } from '@/lib/http';
import { parseId } from '@/lib/ids';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { approveOperatingBudget, listOperatingBudgets } from '@/lib/forecast/plans';

const NOT_FOUND = 'Budget not found';
const Body = z.object({ approved_on: z.string() }).strict();

export async function POST(request: NextRequest, { params }: { params: Promise<{ budgetId: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const budgetId = parseId((await params).budgetId);
    if (!Number.isFinite(budgetId)) return bad(NOT_FOUND, 404);
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(Body, json.body);
    if (!parsed.ok) return bad(parsed.error);
    if (!isDate(parsed.data.approved_on)) return bad('approved_on: a date as YYYY-MM-DD');
    const orgId = caller.org.org_id;
    const budgets = await withBooks(caller.userId, orgId, async (conn) =>
      (await approveOperatingBudget(conn, orgId, caller.userId, budgetId, parsed.data.approved_on)) ? listOperatingBudgets(conn, orgId) : null,
    );
    if (!budgets) return bad(NOT_FOUND, 404);
    return NextResponse.json({ success: true, budgets });
  } catch (error: any) {
    return booksError(error, 'approve the budget');
  }
}
