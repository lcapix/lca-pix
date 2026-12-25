// Suppliers (R10): GET the requests and the items that can be asked about, one request with its answers, or an answer's
// file as sent; POST to ask (the link comes back once), withdraw, make a new link, ask a connected partner's system, accept an answer or decline it.
import { NextRequest, NextResponse } from 'next/server'
import { bad, BOOKS_NOT_OPEN, booksCaller, booksError } from '@/lib/ledger/http'
import { withBooks, type Conn } from '@/lib/ledger/books'
import { enforceRateLimit, RATE_LIMITS } from '@/lib/rate-limit'
import { companyReady, WorkspaceConflict, WorkspaceRollback } from '@/lib/workspace/sql'
import { clientsToFetchFrom, fetchForRequest } from '@/lib/suppliers/pact'
import { acceptReply, askableItems, createRequest, declineReply, listRequests, renewLink, replyFile, requestDetail, withdrawRequest } from '@/lib/suppliers/requests'

export const runtime = 'nodejs'
export const maxDuration = 60

type Ctx = { params: Promise<{ path?: string[] }> }
const id = (v: string | undefined) => (v && /^\d{1,15}$/.test(v) ? Number(v) : null)
const NONE = 'That request is not in these books.'

async function ready(request: NextRequest) {
  const caller = await booksCaller(request)
  if ('response' in caller) return caller
  const setUp = ['owner', 'admin'].includes(caller.org.org_role) || (await withBooks(caller.userId, caller.org.org_id, (c) => companyReady(c, caller.org.org_id)))
  return setUp ? caller : { response: bad(BOOKS_NOT_OPEN, 403) }
}

export async function GET(request: NextRequest, c: Ctx) {
  try {
    const caller = await ready(request)
    if ('response' in caller) return caller.response
    const { path = [] } = await c.params
    const orgId = caller.org.org_id
    const run = <T,>(fn: (conn: Conn) => Promise<T>) => withBooks(caller.userId, orgId, fn)
    if (!path.length) return NextResponse.json(await run(async (conn) => ({ requests: await listRequests(conn, orgId), items: await askableItems(conn, orgId), systems: await clientsToFetchFrom(conn, orgId) })))
    const n = id(path[1])
    if (path[0] === 'requests' && path.length === 2 && n) {
      const d = await run((conn) => requestDetail(conn, orgId, n))
      return d ? NextResponse.json(d) : bad(NONE, 404)
    }
    if (path[0] === 'answers' && path[2] === 'file' && path.length === 3 && n) {
      const limited = await enforceRateLimit(RATE_LIMITS.exports, [caller.userId])
      if (limited) return limited
      const f = await run((conn) => replyFile(conn, orgId, n))
      if (!f) return bad(NONE, 404)
      // A stranger's file: always a download, never shown by the browser as a page of ours.
      return new NextResponse(new Uint8Array(f.bytes), { headers: {
        'content-type': 'application/octet-stream', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store',
        'content-disposition': `attachment; filename="${f.name.replace(/[^\w.() -]/g, '_')}"`,
      } })
    }
    return bad('Not found', 404)
  } catch (error) {
    return booksError(error, 'open the suppliers')
  }
}

export async function POST(request: NextRequest, c: Ctx) {
  try {
    const caller = await ready(request)
    if ('response' in caller) return caller.response
    const { path = [] } = await c.params
    let body: any
    try { const t = await request.text(); body = t ? JSON.parse(t) : {} } catch { return bad('Invalid JSON body') }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return bad('Invalid JSON body')
    const orgId = caller.org.org_id, userId = caller.userId, n = id(path[1])
    const run = <T,>(fn: (conn: Conn) => Promise<T>) => withBooks(userId, orgId, fn)
    const link = (r: { id: number; token: string }, status = 200) => NextResponse.json(r, { status, headers: { 'Cache-Control': 'no-store' } })
    if (path[0] === 'requests' && path.length === 1) return link(await run((conn) => createRequest(conn, orgId, userId, body)), 201)
    if (path[0] === 'requests' && path.length === 3 && n) {
      if (path[2] === 'withdraw') { await run((conn) => withdrawRequest(conn, orgId, n)); return NextResponse.json({ ok: true }) }
      if (path[2] === 'fetch') return NextResponse.json(await fetchForRequest(orgId, n, body))
      if (path[2] === 'link') return link(await run((conn) => renewLink(conn, orgId, n, Number(body.days ?? 30))))
    }
    if (path[0] === 'answers' && path.length === 3 && n) {
      if (path[2] === 'accept') return NextResponse.json(await run((conn) => acceptReply(conn, orgId, userId, n, body)))
      if (path[2] === 'decline') { await run((conn) => declineReply(conn, orgId, userId, n, body.note)); return NextResponse.json({ ok: true }) }
    }
    return bad('Not found', 404)
  } catch (error) {
    if (error instanceof WorkspaceRollback) return NextResponse.json(error.response.json, { status: error.response.status })
    if (error instanceof WorkspaceConflict) return bad(error.message, 409)
    return booksError(error, 'change the suppliers')
  }
}
