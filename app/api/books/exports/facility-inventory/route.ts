// GET /api/books/exports/facility-inventory?from=YYYY-MM-DD&to=YYYY-MM-DD[&consolidation=operational control][&base_year=YYYY]:
// the organisation's inventory as the GHG Protocol Corporate Standard
// (chapter 9) asks it to be reported: scopes apart, gas by gas, methods,
// sources and exclusions (V2 Phase 7).

import { NextRequest, NextResponse } from 'next/server';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http';
import { ghgInventory } from '@/lib/exports/ghg-inventory';

const APPROACHES = ['operational control', 'financial control', 'equity share'] as const;

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const q = request.nextUrl.searchParams;
    const from = q.get('from');
    const to = q.get('to');
    const consolidation = (q.get('consolidation') ?? 'operational control') as (typeof APPROACHES)[number];
    const baseYear = q.get('base_year');
    if (!isDate(from) || !isDate(to)) return bad('from, to: dates as YYYY-MM-DD');
    if (!APPROACHES.includes(consolidation)) return bad(`consolidation: ${APPROACHES.join(', ')}`);
    if (baseYear !== null && !/^\d{4}$/.test(baseYear)) return bad('base_year: a year');
    const inventory = await withBooks(caller.userId, caller.org.org_id, (conn) =>
      ghgInventory(conn, caller.org.org_id, { from, to, consolidation, base_year: baseYear === null ? null : Number(baseYear) }),
    );
    return NextResponse.json(inventory);
  } catch (error: any) {
    return booksError(error, 'export the inventory');
  }
}
