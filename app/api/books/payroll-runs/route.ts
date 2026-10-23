// GET, POST /api/books/payroll-runs: payroll journals as the provider exports
// them (V2 Phase 2f, D18), and posting one. Multipart: `file` (CSV), `map`
// (JSON: which column holds the account number, debit, credit, and where
// given hours, cost centre and memo), `pay_date`, and optionally
// `period_start`, `period_end`, `provider`. One entry per journal; hours kept
// on their lines; a production labour line without hours is posted and
// flagged (hours_complete false, its rows named). The same file twice posts
// once.

import { NextRequest, NextResponse } from 'next/server';
import { readUploadForm, MAX_UPLOAD_BYTES, UPLOAD_TOO_LARGE_MESSAGE } from '@/lib/ingest/extract-text';
import { PayloadTooLargeError } from '@/lib/rate-limit';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { importPayroll, listPayrollRuns, parsePayrollCsv, PayrollMap, PayrollRunFields } from '@/lib/ledger/payroll';

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const payroll_runs = await withBooks(caller.userId, caller.org.org_id, (conn) => listPayrollRuns(conn, caller.org.org_id));
    return NextResponse.json({ success: true, payroll_runs });
  } catch (error: any) {
    return booksError(error, 'read the payroll runs');
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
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
    let mapJson: unknown;
    try {
      mapJson = JSON.parse(String(form.get('map') ?? ''));
    } catch {
      return bad('map: the column map, as JSON');
    }
    const map = parseBody(PayrollMap, mapJson);
    if (!map.ok) return bad(`map.${map.error}`);
    const fields: Record<string, string> = {};
    for (const k of ['pay_date', 'period_start', 'period_end', 'provider']) {
      const v = form.get(k);
      if (typeof v === 'string' && v.trim()) fields[k] = v.trim();
    }
    const run = parseBody(PayrollRunFields, fields);
    if (!run.ok) return bad(run.error);
    const bytes = Buffer.from(await file.arrayBuffer());
    const lines = parsePayrollCsv(bytes.toString('utf8'), map.data);
    const orgId = caller.org.org_id;
    const result = await withBooks(caller.userId, orgId, (conn) => importPayroll(conn, orgId, caller.userId, { name: file.name, bytes }, run.data, lines));
    return NextResponse.json({ success: true, ...result }, { status: result.already_imported ? 200 : 201 });
  } catch (error: any) {
    return booksError(error, 'post the payroll journal');
  }
}
