// GET, POST /api/books/scope2-instruments: the plant's energy attribute
// certificates, contracts and its utility's own delivered rate, for
// market-based scope 2 (V2 Phase 12.1, GHG Protocol Scope 2 Guidance). A
// certificate is claimed once: a second claim of the same registry id is 409.

import { NextRequest, NextResponse } from 'next/server'
import { readJson } from '@/lib/http'
import { parseBody } from '@/lib/ledger/requests'
import { withBooks } from '@/lib/ledger/books'
import { bad, booksCaller, booksError } from '@/lib/ledger/http'
import { addInstrument, InstrumentBody, listInstruments } from '@/lib/carbon/emissions'

export async function GET(request: NextRequest) {
  try {
    const caller = await booksCaller(request)
    if ('response' in caller) return caller.response
    const instruments = await withBooks(caller.userId, caller.org.org_id, (conn) => listInstruments(conn, caller.org.org_id))
    return NextResponse.json({ success: true, instruments })
  } catch (error: any) {
    return booksError(error, 'read the instruments')
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await booksCaller(request)
    if ('response' in caller) return caller.response
    const json = await readJson(request)
    if (!json.ok) return json.response
    const parsed = parseBody(InstrumentBody, json.body)
    if (!parsed.ok) return bad(parsed.error)
    const orgId = caller.org.org_id
    const instrument = await withBooks(caller.userId, orgId, async (conn) => {
      const id = await addInstrument(conn, orgId, caller.userId, parsed.data)
      return (await listInstruments(conn, orgId)).find((i) => i.instrument_id === id)
    })
    return NextResponse.json({ success: true, instrument }, { status: 201 })
  } catch (error: any) {
    return booksError(error, 'record the instrument')
  }
}
