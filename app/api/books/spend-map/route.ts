// GET, PUT /api/books/spend-map: which commodity (2017 NAICS code) each
// expense account buys, for scope 3 category 1 from spend (V2 Phase 12.3).
// GET lists the expense accounts with their bill spend (?from=&to=) and,
// with ?q=, the NAICS codes that match; PUT maps one account, or with
// naics_code null takes the mapping off.

import { NextRequest, NextResponse } from 'next/server'
import { readJson } from '@/lib/http'
import { parseBody } from '@/lib/ledger/requests'
import { withBooks } from '@/lib/ledger/books'
import { bad, booksCaller, booksError, isDate } from '@/lib/ledger/http'
import { setSpendMap, SpendMapBody, spendMap } from '@/lib/carbon/spend'

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request)
    if ('response' in caller) return caller.response
    const p = request.nextUrl.searchParams
    const from = p.get('from')
    const to = p.get('to')
    if ((from && !isDate(from)) || (to && !isDate(to))) return bad('from and to are dates as YYYY-MM-DD')
    const map = await withBooks(caller.userId, caller.org.org_id, (conn) => spendMap(conn, caller.org.org_id, { from, to, q: p.get('q') }))
    return NextResponse.json({ success: true, ...map })
  } catch (error: any) {
    return booksError(error, 'read the spend map')
  }
}

export async function PUT(request: NextRequest) {
  try {
    const caller = await booksCaller(request, ['owner', 'admin', 'accountant'])
    if ('response' in caller) return caller.response
    const json = await readJson(request)
    if (!json.ok) return json.response
    const parsed = parseBody(SpendMapBody, json.body)
    if (!parsed.ok) return bad(parsed.error)
    const orgId = caller.org.org_id
    const map = await withBooks(caller.userId, orgId, async (conn) => {
      await setSpendMap(conn, orgId, caller.userId, parsed.data)
      return spendMap(conn, orgId)
    })
    return NextResponse.json({ success: true, ...map })
  } catch (error: any) {
    return booksError(error, 'save the spend map')
  }
}
