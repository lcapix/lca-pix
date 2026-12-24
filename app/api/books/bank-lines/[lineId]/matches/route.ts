// POST /api/books/bank-lines/[lineId]/matches: match part or all of a bank
// transaction to a recorded payment, or to a journal entry that moved the
// bank account (a fee), as ERPNext's bank transaction keeps allocated and
// unallocated amounts (V2 Phase 2e). The database refuses more than the
// line's amount, and a payment whose direction does not meet the line's.
// Another organisation's line is not found.

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { readJson } from '@/lib/http';
import { parseId } from '@/lib/ids';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { listStatementLines, matchLine } from '@/lib/ledger/statements';

const NOT_FOUND = 'Bank line not found';
const Body = z
  .object({
    payment_id: z.number().int().positive().optional(),
    entry_id: z.number().int().positive().optional(),
    amount: z.union([z.string(), z.number()]),
  })
  .strict();

export async function POST(request: NextRequest, { params }: { params: Promise<{ lineId: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const id = parseId((await params).lineId);
    if (!Number.isFinite(id)) return bad(NOT_FOUND, 404);
    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = parseBody(Body, json.body);
    if (!parsed.ok) return bad(parsed.error);
    const orgId = caller.org.org_id;
    const line = await withBooks(caller.userId, orgId, async (conn) => {
      const matched = await matchLine(conn, orgId, caller.userId, id, parsed.data);
      if (matched === null) return null;
      const [[{ bank_account_id }]]: any = await conn.query(`SELECT bank_account_id FROM bank_statement_lines WHERE statement_line_id = ? AND org_id = ?`, [id, orgId]);
      return (await listStatementLines(conn, orgId, Number(bank_account_id), id))[0];
    });
    if (!line) return bad(NOT_FOUND, 404);
    return NextResponse.json({ success: true, line }, { status: 201 });
  } catch (error: any) {
    return booksError(error, 'match the bank line');
  }
}
