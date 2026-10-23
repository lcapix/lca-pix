// GET, POST /api/books/ghg-factors: the organisation's greenhouse gas factors,
// gas by gas per unit (or one CO2e figure where the source gives only that),
// by activity, scope, grid region and dates in force, never two in force at
// once for one activity, region and unit (V2 Phase 4). EPA's hub 2025 fuels
// and eGRID2023's subregions are there from the start; a plant adds its own.

import { NextRequest, NextResponse } from 'next/server';
import { readJson } from '@/lib/http';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { addFactor, FactorBody, listFactors, seedFactors } from '@/lib/carbon/emissions';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const orgId = caller.org.org_id;
    const factors = await withBooks(caller.userId, orgId, async (conn) => {
      await seedFactors(conn, orgId);
      return listFactors(conn, orgId);
    });
    return NextResponse.json({ success: true, factors });
  } catch (error: any) {
    return booksError(error, 'read the factors');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(FactorBody, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const factors = await withBooks(caller.userId, orgId, async (conn) => {
      await seedFactors(conn, orgId);
      await addFactor(conn, orgId, parsed.data);
      return listFactors(conn, orgId);
    });
    return NextResponse.json({ success: true, factors }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'add the factor');
  }
}
