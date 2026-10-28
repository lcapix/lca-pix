// GET /api/books/drafts: files held until someone approves them (V2 Phase 11.3).

import { NextRequest, NextResponse } from 'next/server'
import { withBooks } from '@/lib/ledger/books'
import { booksCaller, booksError } from '@/lib/ledger/http'
import { listDrafts } from '@/lib/books/drafts'

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request)
    if ('response' in caller) return caller.response
    const drafts = await withBooks(caller.userId, caller.org.org_id, (conn) => listDrafts(conn, caller.org.org_id))
    return NextResponse.json({ success: true, drafts })
  } catch (error: any) {
    return booksError(error, 'list the drafts')
  }
}
