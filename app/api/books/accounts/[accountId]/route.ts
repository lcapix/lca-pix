// PUT /api/books/accounts/[accountId]: rename an account, change the US GAAP
// element or Form 1125-A line it reports under, or retire it (V2 Phase 2c).
// Its number and type stay: entries already posted to it keep their meaning.
// Another organisation's account is not found (row-level security).

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseId } from '@/lib/ids';
import { AccountPatch, parseBody } from '@/lib/ledger/requests';
import { listAccounts, withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';

const NOT_FOUND = 'Account not found';

export async function PUT(request: NextRequest, { params }: { params: Promise<{ accountId: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const accountId = parseId((await params).accountId);
    if (!Number.isFinite(accountId)) return bad(NOT_FOUND, 404);
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(AccountPatch, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const set = Object.entries(parsed.data).filter(([, v]) => v !== undefined);
    const account = await withBooks(caller.userId, caller.org.org_id, async (conn) => {
      if (set.length) {
        await conn.query(`UPDATE gl_accounts SET ${set.map(([k]) => `${k} = ?`).join(', ')} WHERE account_id = ? AND org_id = ?`, [
          ...set.map(([, v]) => v),
          accountId,
          caller.org.org_id,
        ]);
      }
      return (await listAccounts(conn, caller.org.org_id, accountId))[0] ?? null;
    });
    if (!account) return bad(NOT_FOUND, 404);
    return NextResponse.json({ success: true, account });
  } catch (error: any) {
    return booksError(error, 'change the account');
  }
}
