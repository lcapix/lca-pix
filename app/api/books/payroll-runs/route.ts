// GET, POST /api/books/payroll-runs: payroll journals as the provider exports
// them (V2 Phase 2f, D18), and posting one. Multipart: `file` (CSV), `map`
// (JSON: which column holds the account number, debit, credit, and where
// given hours, cost centre and memo), `pay_date`, and optionally
// `period_start`, `period_end`, `provider`. One entry per journal; hours kept
// on their lines; a production labour line without hours is posted and
// flagged (hours_complete false, its rows named). The same file twice posts
// once. Line by line, only the roles that see wages bring one in (D8); kept
// as totals by account and cost centre, any books role may.

import { NextRequest, NextResponse } from 'next/server';
import { readUploadForm, MAX_UPLOAD_BYTES, UPLOAD_TOO_LARGE_MESSAGE } from '@/lib/ingest/extract-text';
import { PayloadTooLargeError, RATE_LIMITS, enforceRateLimit } from '@/lib/rate-limit';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { importPayroll, listPayrollRuns, parsePayrollCsv, PayrollMap, PayrollRunFields } from '@/lib/ledger/payroll';
import { booksSettings } from '@/lib/ledger/settings';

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
    // Per person, a limit on uploads (SECURITY_PLAN.md S7).
    const limited = await enforceRateLimit(RATE_LIMITS.uploads, [caller.userId]);
    if (limited) return limited;
    // A journal kept line by line carries wage-level detail: the roles that see wages bring it (D8). Kept as totals, any books role may.
    const settings = await withBooks(caller.userId, caller.org.org_id, (conn) => booksSettings(conn, caller.org.org_id));
    if (settings.payroll_detail !== 'totals' && !settings.wage_roles.includes(caller.org.org_role)) {
      return bad('Only the roles that see wages bring in a payroll journal line by line; the owner can keep payroll as totals instead', 403);
    }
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
