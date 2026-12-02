// GET, PUT /api/books/settings: the books' settings (V2 Phases 3d, 3e, 8):
// whether stock may go below zero (off unless the organisation turns it on;
// RIGOUR.md 3); the accounts stock posts to (goods received not billed,
// inventory adjustments, work in process; set-up points them at the starting
// chart's 2110, 5010, 1210); and the capitalisation threshold ($2,500 by
// default, the IRS de minimis safe harbor without an applicable financial
// statement). Phase 8: who posts into a closed period; which roles see
// wage-level detail and whether payroll is kept as totals (D8), which only
// the owner changes. The accountant reads the settings; the owner or an admin
// changes them.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { booksSettings, setBooksSettings, SettingsBody } from '@/lib/ledger/settings';
import { ensureStockAccounts } from '@/lib/costing/inventory';
import { ledgerActivity } from '@/lib/ledger/payables';
import { billYears } from '@/lib/activity/bills';
import { runEmissions } from '@/lib/carbon/emissions';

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
    const caller = await booksCaller(request, ['owner', 'admin']);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(SettingsBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    if ((parsed.data.wage_roles !== undefined || parsed.data.payroll_detail !== undefined) && caller.org.org_role !== 'owner') {
      return bad("Only the organisation's owner decides who sees wages and how payroll is kept", 403);
    }
    const orgId = caller.org.org_id;
    let entered: number[] = [];
    const settings = await withBooks(caller.userId, orgId, async (conn) => {
      await setBooksSettings(conn, orgId, parsed.data);
      // ACT-1: books turned on here (or read from an ERP): the bills kept as activity are entered in the ledger, and
      // their years run again so their carbon is in the carbon entries too.
      if (parsed.data.books_kept_in === 'lcapix' || parsed.data.books_kept_in === 'erp') {
        entered = await ledgerActivity(conn, orgId);
        for (const y of await billYears(conn, orgId, entered)) {
          await runEmissions(conn, orgId, caller.userId, { period_from: `${y}-01-01`, period_to: `${y}-12-31` });
        }
      }
      return booksSettings(conn, orgId);
    });
    // entered: how many bills kept as activity were entered in the ledger as the books were turned on here.
    return NextResponse.json({ success: true, settings, entered: entered.length });
  } catch (error: any) {
    return booksError(error, 'change the books settings');
  }
}
