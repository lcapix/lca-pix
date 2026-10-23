// GET, POST /api/books/bank-accounts: the organisation's bank accounts (V2
// Phase 2e), each tied to an asset account of the books. A statement's
// account number is kept only as a hash (and its last four digits) to
// recognise the account on the next import.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { addBankAccount, BankAccountBody, listBankAccounts } from '@/lib/ledger/payables';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const bank_accounts = await withBooks(caller.userId, caller.org.org_id, (conn) => listBankAccounts(conn, caller.org.org_id));
    return NextResponse.json({ success: true, bank_accounts });
  } catch (error: any) {
    return booksError(error, 'read the bank accounts');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(BankAccountBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const bank_account = await withBooks(caller.userId, caller.org.org_id, (conn) => addBankAccount(conn, caller.org.org_id, parsed.data));
    return NextResponse.json({ success: true, bank_account }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'add the bank account');
  }
}
