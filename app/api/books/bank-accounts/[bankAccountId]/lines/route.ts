// GET /api/books/bank-accounts/[bankAccountId]/lines: the account's imported
// bank transactions, newest first, each with what is matched (allocated) and
// what is not (V2 Phase 2e). Another organisation's account is not found.

import { NextRequest, NextResponse } from 'next/server';
import { parseId } from '@/lib/ids';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { listBankAccounts } from '@/lib/ledger/payables';
import { listStatementLines } from '@/lib/ledger/statements';

const NOT_FOUND = 'Bank account not found';

export async function GET(request: NextRequest, { params }: { params: Promise<{ bankAccountId: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const id = parseId((await params).bankAccountId);
    if (!Number.isFinite(id)) return bad(NOT_FOUND, 404);
    const orgId = caller.org.org_id;
    const lines = await withBooks(caller.userId, orgId, async (conn) =>
      (await listBankAccounts(conn, orgId, id)).length ? listStatementLines(conn, orgId, id) : null,
    );
    if (!lines) return bad(NOT_FOUND, 404);
    return NextResponse.json({ success: true, lines });
  } catch (error: any) {
    return booksError(error, 'read the bank lines');
  }
}
