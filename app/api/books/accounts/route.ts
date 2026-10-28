// GET, POST /api/books/accounts: the current organisation's chart of
// accounts, and adding one (V2 Phase 2c). Each account keeps the US GAAP
// element it reports under and, for a cost of goods account, its Form 1125-A
// line; an account is renamed or retired, never deleted (PUT .../[accountId]).

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { listAccounts, withBooks } from '@/lib/ledger/books';
import { AccountBody, parseBody } from '@/lib/ledger/requests';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const accounts = await withBooks(caller.userId, caller.org.org_id, (conn) => listAccounts(conn, caller.org.org_id));
    return NextResponse.json({ success: true, accounts });
  } catch (error: any) {
    return booksError(error, 'read the chart of accounts');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(AccountBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const a = parsed.data;
    const normal = a.normal_balance ?? (a.account_type === 'asset' || a.account_type === 'expense' ? 'debit' : 'credit');
    const account = await withBooks(caller.userId, caller.org.org_id, async (conn) => {
      const [r]: any = await conn.query(
        `INSERT INTO gl_accounts (org_id, account_number, account_name, account_type, normal_balance, gaap_element, form_1125a_line, cost_category)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [caller.org.org_id, a.account_number, a.account_name, a.account_type, normal, a.gaap_element ?? null, a.form_1125a_line ?? null, a.cost_category ?? null],
      );
      return (await listAccounts(conn, caller.org.org_id, r.insertId))[0];
    });
    return NextResponse.json({ success: true, account }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'add the account');
  }
}
