// The plant map: GET the map (the drawing, the latest proposals, the site's figures from the engine); POST /propose to
// ask the agent (names only go to the API: lib/agent/payload.ts); POST /save to keep a person's decisions and the
// places they make. A person's mistake answers 400 with a sentence and keeps nothing.
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { booksCaller, booksError, bad } from '@/lib/ledger/http'
import { withBooks } from '@/lib/ledger/books'
import { enforceRateLimit } from '@/lib/rate-limit'
import { mapState, propose, save } from '@/lib/agent/plant-map'
import { MapError } from '@/lib/agent/store'
import { TIERS } from '@/lib/agent/payload'

export const runtime = 'nodejs'
export const maxDuration = 300

/** Each run spends API credit: a few an hour is a person's pace. */
const AGENT_RUNS = { id: 'agent-plant-map', limit: 6, windowMs: 60 * 60 * 1000 }

const SaveBody = z.object({
  run: z.number().int().positive(),
  decisions: z.array(z.object({
    proposal: z.number().int().positive(),
    accept: z.boolean(),
    reason: z.string().max(500).optional(),
    tier: z.enum(TIERS).optional(),
    parent: z.number().int().positive().nullable().optional(),
  }).strict()).min(1).max(2000),
}).strict()

type Ctx = { params: Promise<{ path?: string[] }> }

export async function GET(request: NextRequest, c: Ctx) {
  try {
    const caller = await booksCaller(request)
    if ('response' in caller) return caller.response
    const { path = [] } = await c.params
    if (path.length) return bad('Not found', 404)
    return NextResponse.json(await withBooks(caller.userId, caller.org.org_id, (conn) => mapState(conn, caller.org.org_id)))
  } catch (error) {
    return booksError(error, 'open the plant map')
  }
}

export async function POST(request: NextRequest, c: Ctx) {
  try {
    const caller = await booksCaller(request)
    if ('response' in caller) return caller.response
    const { path = [] } = await c.params
    const orgId = caller.org.org_id
    if (path.length === 1 && path[0] === 'propose') {
      const limited = await enforceRateLimit(AGENT_RUNS, [caller.userId])
      if (limited) return limited
      const out = await propose(caller.userId, orgId)
      const state = await withBooks(caller.userId, orgId, (conn) => mapState(conn, orgId))
      return NextResponse.json({ ...state, dropped: out.dropped, asked: { again: out.resent, stillLeftOut: out.stillLeftOut, retryFailed: out.retryFailed } })
    }
    if (path.length === 1 && path[0] === 'save') {
      let body: unknown
      try { body = JSON.parse((await request.text()) || '{}') } catch { return bad('Invalid JSON body') }
      const parsed = SaveBody.safeParse(body)
      if (!parsed.success) return bad('Say accept or reject for each proposal, and where a question goes')
      const out = await save(caller.userId, orgId, parsed.data.run, parsed.data.decisions)
      const state = await withBooks(caller.userId, orgId, (conn) => mapState(conn, orgId))
      return NextResponse.json({ ...state, saved: out })
    }
    return bad('Not found', 404)
  } catch (error) {
    if (error instanceof MapError) return bad(error.message)
    return booksError(error, 'use the plant map')
  }
}
