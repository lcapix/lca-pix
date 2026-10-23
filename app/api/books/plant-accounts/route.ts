// GET, POST /api/books/plant-accounts: the plant's own chart of accounts as
// its accounting system exports it (V2 Phase 2d). QuickBooks Online's chart
// export and import use Account Name, Type, Detail Type and an optional
// Number; each account is then mapped once onto these books' accounts (PUT
// .../[plantAccountId]), so an import from that system posts where it
// belongs. Adding the same account again changes nothing.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { addPlantAccounts, listPlantAccounts, PlantAccountsBody } from '@/lib/ledger/sites';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const orgId = caller.org.org_id;
    const plant_accounts = await withBooks(caller.userId, orgId, (conn) => listPlantAccounts(conn, orgId));
    return NextResponse.json({ success: true, plant_accounts, unmapped: plant_accounts.filter((a) => a.account_id === null).length });
  } catch (error: any) {
    return booksError(error, "read the plant's accounts");
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(PlantAccountsBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const out = await withBooks(caller.userId, orgId, async (conn) => ({
      added: await addPlantAccounts(conn, orgId, parsed.data),
      plant_accounts: await listPlantAccounts(conn, orgId),
    }));
    return NextResponse.json({ success: true, ...out }, { status: 201 });
  } catch (error: any) {
    return booksError(error, "add the plant's accounts");
  }
}
