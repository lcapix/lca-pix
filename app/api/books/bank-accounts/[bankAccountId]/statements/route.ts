// POST /api/books/bank-accounts/[bankAccountId]/statements: import a bank
// statement (V2 Phase 2e). Multipart: `file`, and `format` ofx (the default:
// OFX 1.x SGML or 2.x XML) or csv with `csv_map` (JSON: which column holds
// the date, the amount or money out and in, the description, the bank's id
// and the cheque number, and how dates are written). The same file twice
// changes nothing; a transaction already in the account (same FITID, or the
// same fields) is skipped, so overlapping statements add each once. An OFX
// statement for another account, or in another currency, is refused.
// Another organisation's bank account is not found.

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { parseId } from '@/lib/ids';
import { readUploadForm, MAX_UPLOAD_BYTES, UPLOAD_TOO_LARGE_MESSAGE } from '@/lib/ingest/extract-text';
import { PayloadTooLargeError, RATE_LIMITS, enforceRateLimit } from '@/lib/rate-limit';
import { parseBody } from '@/lib/ledger/requests';
import { BooksError, withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { importStatement, parseCsv, parseOfx } from '@/lib/ledger/statements';

const NOT_FOUND = 'Bank account not found';
const CsvMapBody = z
  .object({
    date: z.string().min(1).max(100),
    amount: z.string().min(1).max(100).optional(),
    debit: z.string().min(1).max(100).optional(),
    credit: z.string().min(1).max(100).optional(),
    description: z.string().min(1).max(100).optional(),
    id: z.string().min(1).max(100).optional(),
    check_number: z.string().min(1).max(100).optional(),
    date_format: z.enum(['YYYY-MM-DD', 'MM/DD/YYYY', 'DD/MM/YYYY']),
  })
  .strict();

export async function POST(request: NextRequest, { params }: { params: Promise<{ bankAccountId: string }> }) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    // Per person, a limit on uploads (SECURITY_PLAN.md S7).
    const limited = await enforceRateLimit(RATE_LIMITS.uploads, [caller.userId]);
    if (limited) return limited;
    const id = parseId((await params).bankAccountId);
    if (!Number.isFinite(id)) return bad(NOT_FOUND, 404);
    let form: FormData;
    try {
      form = await readUploadForm(request);
    } catch (e) {
      if (e instanceof PayloadTooLargeError) return bad(UPLOAD_TOO_LARGE_MESSAGE, 413);
      return bad('Could not read the upload');
    }
    const file = form.get('file');
    if (!(file instanceof File)) return bad('No file uploaded');
    if (file.size > MAX_UPLOAD_BYTES) return bad(UPLOAD_TOO_LARGE_MESSAGE, 413);
    const bytes = Buffer.from(await file.arrayBuffer());
    const format = String(form.get('format') ?? 'ofx').toLowerCase();
    let statement;
    if (format === 'ofx') {
      statement = parseOfx(bytes.toString('utf8'));
    } else if (format === 'csv') {
      let map: unknown;
      try {
        map = JSON.parse(String(form.get('csv_map') ?? ''));
      } catch {
        return bad('csv_map: the column map, as JSON');
      }
      const parsed = parseBody(CsvMapBody, map);
      if (!parsed.ok) return bad(`csv_map.${parsed.error}`);
      statement = parseCsv(bytes.toString('utf8'), parsed.data);
    } else {
      return bad('format: ofx or csv');
    }
    if (!statement.transactions.length) throw new BooksError('The statement has no transactions.');
    const orgId = caller.org.org_id;
    const result = await withBooks(caller.userId, orgId, (conn) => importStatement(conn, orgId, caller.userId, id, { name: file.name, bytes }, statement));
    if (!result) return bad(NOT_FOUND, 404);
    return NextResponse.json({ success: true, ...result }, { status: result.already_imported ? 200 : 201 });
  } catch (error: any) {
    return booksError(error, 'import the statement');
  }
}
