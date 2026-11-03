// PUT /api/books/ghg-factors/{factorId}: end a factor on a day, with a reason
// (V2 Phase 12.0), so a newer one can take over the next day. Only the end
// date changes; the books' history keeps it. The owner or an admin.

import { NextRequest, NextResponse } from 'next/server'
import { readJson } from '@/lib/http'
import { parseId } from '@/lib/ids'
import { parseBody } from '@/lib/ledger/requests'
import { withBooks } from '@/lib/ledger/books'
import { bad, booksCaller, booksError } from '@/lib/ledger/http'
import { endFactor, FactorEndBody } from '@/lib/carbon/emissions'

const NOT_FOUND = 'Factor not found'

export async function PUT(request: NextRequest, { params }: { params: Promise<{ factorId: string }> }) {
  try {
    const caller = await booksCaller(request, ['owner', 'admin'])
    if ('response' in caller) return caller.response
    const id = parseId((await params).factorId)
    if (!Number.isFinite(id)) return bad(NOT_FOUND, 404)
    const json = await readJson(request)
    if (!json.ok) return json.response
    const parsed = parseBody(FactorEndBody, json.body)
    if (!parsed.ok) return bad(parsed.error)
    const factor = await withBooks(caller.userId, caller.org.org_id, (conn) => endFactor(conn, caller.org.org_id, caller.userId, id, parsed.data))
    if (!factor) return bad(NOT_FOUND, 404)
    return NextResponse.json({ success: true, factor: { ...factor, per_unit: undefined } })
  } catch (error: any) {
    return booksError(error, 'end the factor')
  }
}
