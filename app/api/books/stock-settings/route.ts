// GET, PUT /api/books/stock-settings: whether stock may go below zero (off
// unless the organisation turns it on; RIGOUR.md 3), and the accounts stock
// posts to: goods received not billed, inventory adjustments, work in process
// (V2 Phase 3d). Set-up points them at the starting chart's 2110, 5010, 1210.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { ensureStockAccounts, setStockSettings, stockSettings, StockSettingsBody } from '@/lib/costing/inventory';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const orgId = caller.org.org_id;
    const settings = await withBooks(caller.userId, orgId, async (conn) => {
      await ensureStockAccounts(conn, orgId);
      return stockSettings(conn, orgId);
    });
    return NextResponse.json({ success: true, settings });
  } catch (error: any) {
    return booksError(error, 'read the stock settings');
  }
}

export async function PUT(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(StockSettingsBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const settings = await withBooks(caller.userId, orgId, async (conn) => {
      await setStockSettings(conn, orgId, parsed.data);
      return stockSettings(conn, orgId);
    });
    return NextResponse.json({ success: true, settings });
  } catch (error: any) {
    return booksError(error, 'change the stock settings');
  }
}
