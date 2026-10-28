// GET, POST /api/books/documents: originals kept for the organisation
// (V2 Phase 11.1). POST takes one file, sniffs its bytes, and keeps it.
// The same bytes again answer with the document already there. A file over
// 4.5 MB is refused, the same limit the browser checks before sending.
// Nothing is posted to the books from here.

import { NextRequest, NextResponse } from 'next/server'
import { readUploadForm } from '@/lib/ingest/extract-text'
import { PayloadTooLargeError } from '@/lib/rate-limit'
import { withBooks } from '@/lib/ledger/books'
import { bad, booksCaller, booksError } from '@/lib/ledger/http'
import { DOCUMENT_MAX_BYTES, DOCUMENT_TOO_LARGE } from '@/lib/books/document-limits'
import { holdDraft } from '@/lib/books/drafts'
import { keepOriginal, listOriginals } from '@/lib/books/document-store'
import { chooseVendor, draftFrom } from '@/lib/books/read-invoice'
import { listParties } from '@/lib/ledger/payables'

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request)
    if ('response' in caller) return caller.response
    const documents = await withBooks(caller.userId, caller.org.org_id, (conn) => listOriginals(conn, caller.org.org_id))
    return NextResponse.json({ success: true, documents })
  } catch (error: any) {
    return booksError(error, 'list the documents')
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request)
    if ('response' in caller) return caller.response
    let form: FormData
    try {
      form = await readUploadForm(request)
    } catch (error) {
      if (error instanceof PayloadTooLargeError) return bad(DOCUMENT_TOO_LARGE, 413)
      return bad('Could not read the upload')
    }
    const file = form.get('file')
    if (!(file instanceof File)) return bad('No file uploaded')
    if (file.size > DOCUMENT_MAX_BYTES) return bad(DOCUMENT_TOO_LARGE, 413)
    const bytes = Buffer.from(await file.arrayBuffer())
    if (bytes.length > DOCUMENT_MAX_BYTES) return bad(DOCUMENT_TOO_LARGE, 413)
    const kept = await withBooks(caller.userId, caller.org.org_id, async (conn) => {
      const saved = await keepOriginal(conn, caller.org.org_id, caller.userId, { name: file.name || null, bytes })
      if (saved.duplicate) return { ...saved, draft: null }
      let read = null
      try {
        read = draftFrom(saved.document.recognised, bytes)
      } catch {
        read = null
      }
      if (!read) return { ...saved, draft: null }
      const parties = await listParties(conn, caller.org.org_id, 'vendor')
      const chosen = chooseVendor(
        parties.map((p) => ({ vendor_id: p.id, vendor_name: p.name, tax_id: p.tax_id })),
        { name: read.supplier_name, tax_id: read.supplier_tax_id },
      )
      const draft = await holdDraft(conn, caller.org.org_id, {
        documentId: saved.document.document_id,
        becomes: read.becomes,
        reader: read.reader,
        vendor_id: chosen.vendor_id,
        bill_number: read.number,
        bill_date: read.issue_date,
        due_date: read.due_date,
        currency: read.currency,
        checks: read.checks,
        header_from: { supplier: { page: null, text: chosen.offered_vendor ?? read.supplier_name } },
        lines: read.lines,
      })
      return { ...saved, draft }
    })
    return NextResponse.json({ success: true, duplicate: kept.duplicate, document: kept.document, draft: kept.draft }, { status: kept.duplicate ? 200 : 201 })
  } catch (error: any) {
    return booksError(error, 'keep the document')
  }
}
