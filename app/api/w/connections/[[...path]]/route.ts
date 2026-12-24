// Connections (R10): the partner systems that exchange footprints with this company, and the footprints it shares. For
// the owner or an admin only: a connection lets another company's system in. A new connection's secret comes back once.
import { NextRequest, NextResponse } from 'next/server'
import { bad, booksCaller, booksError } from '@/lib/ledger/http'
import { type Conn, withBooks } from '@/lib/ledger/books'
import { SecretsError } from '@/lib/secrets'
import { WorkspaceConflict, WorkspaceRollback } from '@/lib/workspace/sql'
import { addClient, endClient, listClients, listReceived, listShared, ownBase, sharedDoc, shareFootprint, stopSharing } from '@/lib/suppliers/pact'
import { shareableProducts } from '@/lib/suppliers/requests'
import { catenaX } from '@/lib/suppliers/catena-x'

export const runtime = 'nodejs'
export const maxDuration = 60

type Ctx = { params: Promise<{ path?: string[] }> }
const id = (v: string | undefined) => (v && /^\d{1,9}$/.test(v) ? Number(v) : null)

export async function GET(request: NextRequest, c: Ctx) {
  try {
    const caller = await booksCaller(request, ['owner', 'admin'])
    if ('response' in caller) return caller.response
    const { path = [] } = await c.params
    const orgId = caller.org.org_id, n = id(path[1])
    const run = <T,>(fn: (conn: Conn) => Promise<T>) => withBooks(caller.userId, orgId, fn)
    if (!path.length) return NextResponse.json(await run(async (conn) => ({ address: ownBase(), clients: await listClients(conn, orgId), shared: await listShared(conn, orgId), received: await listReceived(conn, orgId), products: await shareableProducts(conn, orgId) })))
    if (path[0] === 'shared' && path.length === 2 && n) { const d = await run((conn) => sharedDoc(conn, orgId, n)); return d ? NextResponse.json(d) : bad('That footprint is not in this company.', 404) }
    return bad('Not found', 404)
  } catch (error) {
    return booksError(error, 'open the connections')
  }
}

export async function POST(request: NextRequest, c: Ctx) {
  try {
    const caller = await booksCaller(request, ['owner', 'admin'])
    if ('response' in caller) return caller.response
    const { path = [] } = await c.params
    let body: any
    try { const t = await request.text(); body = t ? JSON.parse(t) : {} } catch { return bad('Invalid JSON body') }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return bad('Invalid JSON body')
    const orgId = caller.org.org_id, userId = caller.userId, n = id(path[1])
    const run = <T,>(fn: (conn: Conn) => Promise<T>) => withBooks(userId, orgId, fn)
    if (path[0] === 'clients' && path.length === 1) return NextResponse.json(await run((conn) => addClient(conn, orgId, userId, body)), { status: 201, headers: { 'Cache-Control': 'no-store' } })
    if (path[0] === 'clients' && path[2] === 'end' && path.length === 3 && n) { await run((conn) => endClient(conn, orgId, n)); return NextResponse.json({ ok: true }) }
    if (path[0] === 'shared' && path.length === 1) { const r = await run((conn) => shareFootprint(conn, orgId, userId, body)); return NextResponse.json(r, { status: r.shared ? 201 : 200 }) }
    if (path[0] === 'shared' && path[2] === 'end' && path.length === 3 && n) { await run((conn) => stopSharing(conn, orgId, n)); return NextResponse.json({ ok: true }) }
    if (path[0] === 'shared' && path[2] === 'catena-x' && path.length === 3 && n) {
      const d = await run((conn) => sharedDoc(conn, orgId, n))
      return d ? NextResponse.json(catenaX(d, body)) : bad('That footprint is not in this company.', 404)
    }
    return bad('Not found', 404)
  } catch (error) {
    if (error instanceof WorkspaceRollback) return NextResponse.json(error.response.json, { status: error.response.status })
    if (error instanceof WorkspaceConflict) return bad(error.message, 409)
    if (error instanceof SecretsError) return bad('The partner\'s secret cannot be kept: this app has no key set for keeping secrets. Tell whoever runs LCAPIX.', 503)
    return booksError(error, 'change the connections')
  }
}
