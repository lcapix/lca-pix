// GET /api/books/documents/{documentId}/file: the original bytes, for the
// organisation's owner, an admin or its accountant (V2 Phase 11.1). Another
// organisation's file is not found, the same answer as a missing id.

import { NextRequest, NextResponse } from 'next/server'
import { parseId } from '@/lib/ids'
import { withBooks } from '@/lib/ledger/books'
import { bad, booksCaller, booksError } from '@/lib/ledger/http'
import { readOriginal } from '@/lib/books/document-store'

const NOT_FOUND = 'Document not found'

export async function GET(request: NextRequest, { params }: { params: Promise<{ documentId: string }> }) {
  try {
    const caller = await booksCaller(request)
    if ('response' in caller) return caller.response
    const id = parseId((await params).documentId)
    if (!Number.isFinite(id)) return bad(NOT_FOUND, 404)
    const file = await withBooks(caller.userId, caller.org.org_id, (conn) => readOriginal(conn, caller.org.org_id, id))
    if (!file) return bad(NOT_FOUND, 404)
    const name = (file.fileName ?? 'document').replace(/[\r\n"]/g, '')
    return new NextResponse(new Uint8Array(file.bytes), {
      status: 200,
      headers: {
        'Content-Type': file.mediaType,
        'Content-Disposition': `attachment; filename="${name}"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (error: any) {
    return booksError(error, 'read the document')
  }
}
