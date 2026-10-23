// GET, POST /api/books/operating-budgets: the plant's own budget by month,
// account and cost centre, in revisions approved on dates (frozen once
// approved); the forecast sets itself beside the revision approved strictly
// before its date (V2 Phase 6).

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { addOperatingBudget, listOperatingBudgets, OperatingBudgetBody } from '@/lib/forecast/plans';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const budgets = await withBooks(caller.userId, caller.org.org_id, (conn) => listOperatingBudgets(conn, caller.org.org_id));
    return NextResponse.json({ success: true, budgets });
  } catch (error: any) {
    return booksError(error, 'read the budgets');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(OperatingBudgetBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const budgets = await withBooks(caller.userId, orgId, async (conn) => {
      await addOperatingBudget(conn, orgId, caller.userId, parsed.data);
      return listOperatingBudgets(conn, orgId);
    });
    return NextResponse.json({ success: true, budgets }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'add the budget');
  }
}
