// POST /api/books/opening/read (multipart `file`): a QuickBooks export read
// for the opening (T9, lib/ledger/quickbooks.ts): its accounts or its open
// bills and invoices, each total the file states added up again, and the
// account of these books each row looks like. Nothing is written or kept.

import { NextRequest, NextResponse } from 'next/server';
import { readUploadForm, sniffUpload } from '@/lib/ingest/extract-text';
import { FILE_MAX_BYTES, fileTooLarge, UPLOAD_TOO_LARGE } from '@/lib/uploads/limits';
import { listAccounts, withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { readQuickBooks } from '@/lib/ledger/quickbooks';
import { enforceRateLimit, PayloadTooLargeError, RATE_LIMITS } from '@/lib/rate-limit';

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    const limited = await enforceRateLimit(RATE_LIMITS.uploads, [caller.userId]);
    if (limited) return limited;
    let file: FormDataEntryValue | null;
    try {
      file = (await readUploadForm(request, FILE_MAX_BYTES)).get('file');
    } catch (e) {
      if (e instanceof PayloadTooLargeError) return bad(UPLOAD_TOO_LARGE, 413);
      return bad('Send the export as a file.');
    }
    if (!(file instanceof File)) return bad('Send the export as a file.');
    if (file.size > FILE_MAX_BYTES) return bad(fileTooLarge(file.name, file.size), 413);
    const buf = Buffer.from(await file.arrayBuffer());
    const kind = sniffUpload(buf, file.name);
    if (!kind.ok) return bad(kind.error);
    if (kind.kind === 'pdf') return bad('Export the report to Excel or CSV: a PDF cannot be added up to the cent.');
    const read = readQuickBooks(buf, file.name);
    const orgId = caller.org.org_id;
    const accounts = await withBooks(caller.userId, orgId, (conn) => listAccounts(conn, orgId));
    const same = (a: string, b: string | null) => b !== null && a.trim().toLowerCase() === b.trim().toLowerCase();
    return NextResponse.json({
      success: true,
      read: {
        ...read,
        // The same name first: an old number may stand for another account here.
        accounts: read.accounts.map((r) => ({
          ...r,
          account_id: (accounts.find((a) => a.is_active && same(a.account_name, r.name)) ?? null)?.account_id ?? null,
        })),
      },
    });
  } catch (error: any) {
    return booksError(error, 'read the export');
  }
}
