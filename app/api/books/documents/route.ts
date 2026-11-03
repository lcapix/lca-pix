// GET, POST /api/books/documents: originals kept for the organisation
// (V2 Phase 11.1). POST takes one file, sniffs its bytes, and keeps it.
// The same bytes again answer with the document already there. A file over
// 4.5 MB is refused, the same limit the browser checks before sending.
// Nothing is posted to the books from here.

import { NextRequest, NextResponse } from 'next/server'
import { readUploadForm } from '@/lib/ingest/extract-text'
import { PayloadTooLargeError, RATE_LIMITS, enforceRateLimit } from '@/lib/rate-limit'
import { withBooks } from '@/lib/ledger/books'
import { bad, booksCaller, booksError } from '@/lib/ledger/http'
import { DOCUMENT_MAX_BYTES, DOCUMENT_TOO_LARGE } from '@/lib/books/document-limits'
import { keepAndHold } from '@/lib/books/drafts'
import { listOriginals } from '@/lib/books/document-store'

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
    // Per person, a limit on uploads (SECURITY_PLAN.md S7).
    const limited = await enforceRateLimit(RATE_LIMITS.uploads, [caller.userId])
    if (limited) return limited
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
    const kept = await withBooks(caller.userId, caller.org.org_id, (conn) => keepAndHold(conn, caller.org.org_id, caller.userId, { name: file.name || null, bytes }))
    return NextResponse.json({ success: true, duplicate: kept.duplicate, document: kept.document, draft: kept.draft }, { status: kept.duplicate ? 200 : 201 })
  } catch (error: any) {
    return booksError(error, 'keep the document')
  }
}
