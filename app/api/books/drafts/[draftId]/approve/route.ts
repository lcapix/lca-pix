// POST /api/books/drafts/{draftId}/approve: post a held draft through the
// books' own bill code (V2 Phase 11.3). Approving twice is refused. Another
// organisation's draft is not found. A company that keeps its books
// elsewhere confirms the bill as activity, with no journal entry (ACT-1);
// either way the bill's carbon is run for each year it reaches, as the
// workspace's own approval does.

import { NextRequest, NextResponse } from 'next/server'
import { parseId } from '@/lib/ids'
import { BooksError, withBooks } from '@/lib/ledger/books'
import { bad, booksCaller, booksError } from '@/lib/ledger/http'
import { approveDraft } from '@/lib/books/drafts'
import { billYears } from '@/lib/activity/bills'
import { runEmissions } from '@/lib/carbon/emissions'

const NOT_FOUND = 'Draft not found'

export async function POST(request: NextRequest, { params }: { params: Promise<{ draftId: string }> }) {
  try {
    const caller = await booksCaller(request)
    if ('response' in caller) return caller.response
    const id = parseId((await params).draftId)
    if (!Number.isFinite(id)) return bad(NOT_FOUND, 404)
    const orgId = caller.org.org_id
    const out = await withBooks(caller.userId, orgId, async (conn) => {
      const done = await approveDraft(conn, orgId, caller.userId, id)
      for (const y of await billYears(conn, orgId, [done.posted_id])) await runEmissions(conn, orgId, caller.userId, { period_from: `${y}-01-01`, period_to: `${y}-12-31` })
      return done
    })
    return NextResponse.json({ success: true, draft: out.draft, posted_id: out.posted_id, ledger: out.ledger })
  } catch (error: any) {
    if (error instanceof BooksError && error.message === NOT_FOUND) return bad(NOT_FOUND, 404)
    return booksError(error, 'approve the draft')
  }
}
