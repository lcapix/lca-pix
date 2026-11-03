// POST /api/books/utility-bills/green-button: enter a utility bill from the
// utility's Green Button (NAESB ESPI) UsageSummary (V2 Phase 2g). Multipart:
// `file` (the XML), `vendor_id`, `meter_id`, `bill_number`, `bill_date`.
// The service period, currency, consumption and charges come from the file;
// the current period's charges must add up to its total or nothing posts.
// The file is kept as a document: the same file twice is refused as a
// duplicate bill.

import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { readUploadForm, MAX_UPLOAD_BYTES, UPLOAD_TOO_LARGE_MESSAGE } from '@/lib/ingest/extract-text';
import { PayloadTooLargeError, RATE_LIMITS, enforceRateLimit } from '@/lib/rate-limit';
import { parseBody } from '@/lib/ledger/requests';
import { withBooks } from '@/lib/ledger/books';
import { bad, booksCaller, booksError } from '@/lib/ledger/http';
import { DuplicateDocument } from '@/lib/ledger/payables';
import { enterUtilityBill, listUtilityBills, parseUsageSummary } from '@/lib/ledger/utility-bills';

const Fields = z
  .object({
    vendor_id: z.coerce.number().int().positive(),
    meter_id: z.coerce.number().int().positive(),
    bill_number: z.string().trim().min(1).max(60),
    bill_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a date as YYYY-MM-DD'),
  })
  .strict();

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request);
    if ('response' in caller) return caller.response;
    // Per person, a limit on uploads (SECURITY_PLAN.md S7).
    const limited = await enforceRateLimit(RATE_LIMITS.uploads, [caller.userId]);
    if (limited) return limited;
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
    const fields: Record<string, string> = {};
    for (const k of ['vendor_id', 'meter_id', 'bill_number', 'bill_date']) {
      const v = form.get(k);
      if (typeof v === 'string') fields[k] = v;
    }
    const parsed = parseBody(Fields, fields);
    if (!parsed.ok) return bad(parsed.error);
    const bytes = Buffer.from(await file.arrayBuffer());
    const gb = parseUsageSummary(bytes.toString('utf8'));
    if (gb.currency !== 'USD') return bad(`The bill is in ${gb.currency}; utility bills are entered in USD for now.`);
    const orgId = caller.org.org_id;
    const id = await withBooks(caller.userId, orgId, async (conn) => {
      const hash = createHash('sha256').update(bytes).digest('hex');
      const [[doc]]: any = await conn.query(`SELECT document_id FROM documents WHERE org_id = ? AND content_hash = ?`, [orgId, hash]);
      if (doc) {
        // The same file, already a bill: shown, never entered again.
        const [[first]]: any = await conn.query(
          `SELECT bill_id, bill_date::text AS bill_date, total FROM bills WHERE org_id = ? AND document_id = ? AND NOT is_void LIMIT 1`,
          [orgId, doc.document_id],
        );
        if (first) throw new DuplicateDocument({ bill_id: Number(first.bill_id), bill_date: first.bill_date, total: String(first.total) });
      }
      const documentId = doc
        ? Number(doc.document_id)
        : Number(
            ((await conn.query(`INSERT INTO documents (org_id, doc_kind, content_hash, file_name, uploaded_by) VALUES (?, 'utility_bill', ?, ?, ?)`, [
              orgId, hash, file.name.slice(0, 255), caller.userId,
            ]))[0] as any).insertId,
          );
      return enterUtilityBill(conn, orgId, caller.userId, {
        vendor_id: parsed.data.vendor_id,
        meter_id: parsed.data.meter_id,
        bill_number: parsed.data.bill_number,
        bill_date: parsed.data.bill_date,
        service_start: gb.service_start,
        service_end: gb.service_end,
        document_id: documentId,
        lines: gb.lines.map((l, i) => ({
          charge_type: l.charge_type!,
          amount: l.amount,
          description: l.note ?? `Item ${i + 1}`,
          // The consumption belongs to the energy line it priced.
          ...(l.charge_type === 'energy' && gb.consumption && gb.lines.filter((x) => x.charge_type === 'energy').length === 1
            ? { quantity: gb.consumption.value, unit: gb.consumption.unit }
            : {}),
        })),
      });
    });
    const [utility_bill] = await withBooks(caller.userId, orgId, (conn) => listUtilityBills(conn, orgId, id));
    return NextResponse.json({ success: true, utility_bill, read: { service_days: gb.service_days, left_out: gb.left_out } }, { status: 201 });
  } catch (error: any) {
    if (error instanceof DuplicateDocument) return NextResponse.json({ error: error.message, duplicate_of: error.first }, { status: 409 });
    return booksError(error, 'read the Green Button bill');
  }
}
