// POST /api/books/drafts/{draftId}/approve: post a held draft through the
// books' own bill code (V2 Phase 11.3). Approving twice is refused. Another
// organisation's draft is not found.

import { NextRequest, NextResponse } from 'next/server'
import { parseId } from '@/lib/ids'
import { BooksError, withBooks } from '@/lib/ledger/books'
import { bad, booksCaller, booksError } from '@/lib/ledger/http'
import { approveDraft } from '@/lib/books/drafts'

const NOT_FOUND = 'Draft not found'

export async function POST(request: NextRequest, { params }: { params: Promise<{ draftId: string }> }) {
  try {
    const caller = await booksCaller(request)
    if ('response' in caller) return caller.response
    const id = parseId((await params).draftId)
    if (!Number.isFinite(id)) return bad(NOT_FOUND, 404)
    const out = await withBooks(caller.userId, caller.org.org_id, (conn) => approveDraft(conn, caller.org.org_id, caller.userId, id))
    return NextResponse.json({ success: true, draft: out.draft, posted_id: out.posted_id })
  } catch (error: any) {
    if (error instanceof BooksError && error.message === NOT_FOUND) return bad(NOT_FOUND, 404)
    return booksError(error, 'approve the draft')
  }
}
