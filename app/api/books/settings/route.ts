// GET, PUT /api/books/settings: the books' settings (V2 Phases 3d and 3e):
// whether stock may go below zero (off unless the organisation turns it on;
// RIGOUR.md 3); the accounts stock posts to (goods received not billed,
// inventory adjustments, work in process; set-up points them at the starting
// chart's 2110, 5010, 1210); and the capitalisation threshold ($2,500 by
// default, the IRS de minimis safe harbor without an applicable financial
// statement).

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { booksSettings, setBooksSettings, SettingsBody } from '@/lib/ledger/settings';
import { ensureStockAccounts } from '@/lib/costing/inventory';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const orgId = caller.org.org_id;
    const settings = await withBooks(caller.userId, orgId, async (conn) => {
      await ensureStockAccounts(conn, orgId);
      return booksSettings(conn, orgId);
    });
    return NextResponse.json({ success: true, settings });
  } catch (error: any) {
    return booksError(error, 'read the books settings');
  }
}

export async function PUT(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(SettingsBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const settings = await withBooks(caller.userId, orgId, async (conn) => {
      await setBooksSettings(conn, orgId, parsed.data);
      return booksSettings(conn, orgId);
    });
    return NextResponse.json({ success: true, settings });
  } catch (error: any) {
    return booksError(error, 'change the books settings');
  }
}
