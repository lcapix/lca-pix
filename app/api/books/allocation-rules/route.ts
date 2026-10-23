// GET, POST /api/books/allocation-rules: how a cost centre's cost (all of it, or
// named accounts such as demand charges) moves to other centres, by a key per
// receiving centre, each rule for cost or for carbon, in its order (V2 Phase
// 3c; D11). Every rule names where its keys come from.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { addRule, listRules, RuleBody } from '@/lib/costing/runs';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const rules = await withBooks(caller.userId, caller.org.org_id, (conn) => listRules(conn, caller.org.org_id));
    return NextResponse.json({ success: true, rules });
  } catch (error: any) {
    return booksError(error, 'read the allocation rules');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(RuleBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const rules = await withBooks(caller.userId, orgId, async (conn) => {
      await addRule(conn, orgId, parsed.data);
      return listRules(conn, orgId);
    });
    return NextResponse.json({ success: true, rules }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'add the rule');
  }
}
