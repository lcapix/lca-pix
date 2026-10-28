// POST /api/books/drafts/{draftId}/reject: refuse a held draft. Nothing is
// posted (V2 Phase 11.3). The body is { "reason": "..." }.

import { NextRequest, NextResponse } from 'next/server'
import { readJson } from '@/lib/http'
import { parseId } from '@/lib/ids'
import { BooksError, withBooks } from '@/lib/ledger/books'
import { bad, booksCaller, booksError } from '@/lib/ledger/http'
import { rejectDraft } from '@/lib/books/drafts'

const NOT_FOUND = 'Draft not found'

export async function POST(request: NextRequest, { params }: { params: Promise<{ draftId: string }> }) {
  try {
    const caller = await booksCaller(request)
    if ('response' in caller) return caller.response
    const id = parseId((await params).draftId)
    if (!Number.isFinite(id)) return bad(NOT_FOUND, 404)
    const json = await readJson(request)
    if (!json.ok) return json.response
    const reason = typeof json.body?.reason === 'string' ? json.body.reason : ''
    const draft = await withBooks(caller.userId, caller.org.org_id, (conn) => rejectDraft(conn, caller.org.org_id, caller.userId, id, reason))
    return NextResponse.json({ success: true, draft })
  } catch (error: any) {
    if (error instanceof BooksError && error.message === NOT_FOUND) return bad(NOT_FOUND, 404)
    return booksError(error, 'reject the draft')
  }
}
