// Suggestions on Plan (V2 sprint T7): GET the list, what would be sent and what is left out; POST /work-out for the
// engine's own list (no model, nothing leaves); POST /ask to send what was shown to the expert; POST /save to keep a
// person's decisions. A person's mistake answers 400 with a sentence; something that changed since answers 409.
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { booksCaller, booksError, bad, BOOKS_NOT_OPEN } from '@/lib/ledger/http'
import { companyReady, WorkspaceConflict } from '@/lib/workspace/sql'
import { withBooks } from '@/lib/ledger/books'
import { enforceRateLimit } from '@/lib/rate-limit'
import { askForSuggestions, expertState, saveSuggestions, workOut } from '@/lib/agent/expert/expert'
import { MapError } from '@/lib/agent/store'

export const runtime = 'nodejs'
export const maxDuration = 300

/** Each ask spends API credit: a few an hour is a person's pace. The engine's own list spends none. */
const EXPERT_RUNS = { id: 'agent-expert', limit: 6, windowMs: 60 * 60 * 1000 }
const ENGINE_RUNS = { id: 'expert-engine', limit: 60, windowMs: 60 * 60 * 1000 }

const AskBody = z.object({ seen: z.string().regex(/^[0-9a-f]{64}$/) }).strict()
const SaveBody = z.object({
  run: z.number().int().positive(),
  decisions: z.array(z.object({ suggestion: z.number().int().positive(), accept: z.boolean(), reason: z.string().max(500).optional() }).strict()).min(1).max(100),
}).strict()

/** Plan is edited by the owner, an admin and the accountant; asking sends the plant's figures out, so owner or admin. */
const MAY_DECIDE = ['owner', 'admin', 'accountant'], MAY_ASK = ['owner', 'admin']
const may = (role: string) => ({ decide: MAY_DECIDE.includes(role), ask: MAY_ASK.includes(role) })

type Ctx = { params: Promise<{ path?: string[] }> }

export async function GET(request: NextRequest, c: Ctx) {
  try {
    const caller = await booksCaller(request)
    if ('response' in caller) return caller.response
    const { userId, org } = caller, can = may(org.org_role)
    if (!can.ask && !(await withBooks(userId, org.org_id, (conn) => companyReady(conn, org.org_id)))) return bad(BOOKS_NOT_OPEN, 403)
    if (((await c.params).path ?? []).length) return bad('Not found', 404)
    return NextResponse.json({ ...(await withBooks(userId, org.org_id, (conn) => expertState(conn, org.org_id))), can })
  } catch (error) {
    return booksError(error, 'open the suggestions')
  }
}

export async function POST(request: NextRequest, c: Ctx) {
  try {
    const caller = await booksCaller(request)
    if ('response' in caller) return caller.response
    const { userId, org } = caller, can = may(org.org_role), orgId = org.org_id
    const { path = [] } = await c.params
    if (path.length !== 1 || !['work-out', 'ask', 'save'].includes(path[0])) return bad('Not found', 404)
    if (path[0] === 'ask' ? !can.ask : !can.decide) return bad(path[0] === 'ask' ? 'Only the owner or an admin can ask the expert: it sends the plant\'s figures out.' : 'You can read Plan, not change it.', 403)
    if (!can.ask && !(await withBooks(userId, orgId, (conn) => companyReady(conn, orgId)))) return bad(BOOKS_NOT_OPEN, 403)
    let body: unknown
    try { body = JSON.parse((await request.text()) || '{}') } catch { return bad('Invalid JSON body') }
    let saved: unknown = null
    if (path[0] === 'work-out') {
      const limited = await enforceRateLimit(ENGINE_RUNS, [userId])
      if (limited) return limited
      await workOut(userId, orgId)
    } else if (path[0] === 'ask') {
      const parsed = AskBody.safeParse(body)
      if (!parsed.success) return bad('Look at what would be sent first, then ask.')
      const limited = await enforceRateLimit(EXPERT_RUNS, [userId])
      if (limited) return limited
      await askForSuggestions(userId, orgId, parsed.data.seen)
    } else {
      const parsed = SaveBody.safeParse(body)
      if (!parsed.success) return bad('Say accept or reject for each suggestion you decided.')
      saved = await saveSuggestions(userId, orgId, parsed.data.run, parsed.data.decisions)
    }
    return NextResponse.json({ ...(await withBooks(userId, orgId, (conn) => expertState(conn, orgId))), can, ...(saved ? { saved } : {}) })
  } catch (error) {
    if (error instanceof WorkspaceConflict) return bad(error.message, 409)
    if (error instanceof MapError) return bad(error.message)
    return booksError(error, 'use the suggestions')
  }
}
