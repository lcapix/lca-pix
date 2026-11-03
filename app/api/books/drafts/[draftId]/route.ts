// GET, PATCH /api/books/drafts/{draftId}: one held draft with its lines, and
// a person's edits to it before it is approved (V2 Phase 11.7). Editing an
// approved or rejected draft is refused. Another organisation's draft is
// not found.

import { NextRequest, NextResponse } from 'next/server'
import { readJson } from '@/lib/http'
import { parseId } from '@/lib/ids'
import { BooksError, withBooks } from '@/lib/ledger/books'
import { bad, booksCaller, booksError } from '@/lib/ledger/http'
import { parseBody } from '@/lib/ledger/requests'
import { DraftEditBody, editDraft, getDraft } from '@/lib/books/drafts'

const NOT_FOUND = 'Draft not found'

export async function GET(request: NextRequest, { params }: { params: Promise<{ draftId: string }> }) {
  try {
    const caller = await booksCaller(request)
    if ('response' in caller) return caller.response
    const id = parseId((await params).draftId)
    if (!Number.isFinite(id)) return bad(NOT_FOUND, 404)
    const draft = await withBooks(caller.userId, caller.org.org_id, (conn) => getDraft(conn, caller.org.org_id, id))
    if (!draft) return bad(NOT_FOUND, 404)
    return NextResponse.json({ success: true, draft })
  } catch (error: any) {
    return booksError(error, 'read the draft')
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ draftId: string }> }) {
  try {
    const caller = await booksCaller(request)
    if ('response' in caller) return caller.response
    const id = parseId((await params).draftId)
    if (!Number.isFinite(id)) return bad(NOT_FOUND, 404)
    const json = await readJson(request)
    if (!json.ok) return json.response
    const parsed = parseBody(DraftEditBody, json.body)
    if (!parsed.ok) return bad(parsed.error)
    const draft = await withBooks(caller.userId, caller.org.org_id, (conn) => editDraft(conn, caller.org.org_id, caller.userId, id, parsed.data))
    return NextResponse.json({ success: true, draft })
  } catch (error: any) {
    if (error instanceof BooksError && error.message === NOT_FOUND) return bad(NOT_FOUND, 404)
    return booksError(error, 'save the draft')
  }
}
