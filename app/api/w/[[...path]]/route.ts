// The workspace API (finish plan, M1 to M6; on V2's tables since plan 08's P1): /api/w/... for the redesign's screens.
// The caller's current company is loaded from V2's tables inside its own row-level scope, the request handled by
// lib/workspace/api (the journeys call the same serveWorkspace), and only what changed written back. A person's mistake
// answers 400 with a sentence and keeps nothing; a change made from an older revision answers 409.
import { NextRequest, NextResponse } from 'next/server'
import { booksCaller, booksError, bad, BOOKS_NOT_OPEN, ONLY_OWNER_OR_ADMIN } from '@/lib/ledger/http'
import { withBooks } from '@/lib/ledger/books'
import { RATE_LIMITS, enforceRateLimit } from '@/lib/rate-limit'
import type { ApiRequest, ApiResponse } from '@/lib/workspace/api'
import { companyReady, serveWorkspace, WorkspaceConflict, WorkspaceRollback } from '@/lib/workspace/sql'
import { filePulled, pulledSaid } from '@/lib/workspace/sap-pull'
import { pullSap, sapConnectionFor, SapPullError } from '@/lib/connectors/sap/pull'
import { readUploadForm } from '@/lib/ingest/extract-text'
import { PayloadTooLargeError } from '@/lib/rate-limit'
import { FILE_MAX_BYTES, fileTooLarge, UPLOAD_TOO_LARGE } from '@/lib/uploads/limits'

export const runtime = 'nodejs'
// One file is at most 40 MB, ours not a host's (R6.7, lib/uploads/limits.ts): the DOE ITAC workbook (about 16 MB) fits
// whole. The company's own limit is checked where the file is kept (lib/uploads/room.ts).
export const maxDuration = 120

/**
 * The company's setup, for its owner or an admin (doc 15 gap 11, R6.8): its name, and pulling from its SAP. The
 * accountant does the daily work (records, bills, products, the plan, reports); the site step stays open to every books
 * role because it stands in for every screen until it is done (UI-8).
 */
const OWNER_OR_ADMIN = ['owner', 'admin']
const isSetup = (method: ApiRequest['method'], path: string[]) =>
  method !== 'GET' && ((path[0] === 'company' && path.length === 1) || (path[0] === 'connect' && path[1] === 'sap'))

async function serve(request: NextRequest, method: ApiRequest['method'], params: Promise<{ path?: string[] }>) {
  try {
    const caller = await booksCaller(request)
    if ('response' in caller) return caller.response
    const { path = [] } = await params
    if (!OWNER_OR_ADMIN.includes(caller.org.org_role)) {
      if (isSetup(method, path)) return bad(ONLY_OWNER_OR_ADMIN, 403)
      // The first visit sets the books up (ensureCompany); the accountant waits for the owner or an admin to open them.
      if (!(await withBooks(caller.userId, caller.org.org_id, (c) => companyReady(c, caller.org.org_id)))) return bad(BOOKS_NOT_OPEN, 403)
    }
    const req: ApiRequest = { method, path, query: Object.fromEntries(request.nextUrl.searchParams.entries()) }
    // A report file (HTML, PDF, PowerPoint, CSV) counts against the exports limit.
    if (path[0] === 'reports' && req.query?.format && req.query.format !== 'json') {
      const limited = await enforceRateLimit(RATE_LIMITS.exports, [caller.userId])
      if (limited) return limited
    }
    if (method !== 'GET') {
      if ((request.headers.get('content-type') ?? '').startsWith('multipart/form-data')) {
        const limited = await enforceRateLimit(RATE_LIMITS.uploads, [caller.userId])
        if (limited) return limited
        // Read with a cap: the declared length first, then the body, never more than one file and its form (R6.7).
        let form: FormData
        try { form = await readUploadForm(request, FILE_MAX_BYTES) } catch (e) {
          if (e instanceof PayloadTooLargeError) return bad(UPLOAD_TOO_LARGE, 413)
          return bad('Could not read the upload')
        }
        const file = form.get('file')
        if (!(file instanceof File)) return bad('No file uploaded')
        if (file.size > FILE_MAX_BYTES) return bad(fileTooLarge(file.name || 'The file', file.size), 413)
        req.file = { buf: Buffer.from(await file.arrayBuffer()), name: file.name || 'upload' }
      } else {
        const text = await request.text()
        try { req.body = text ? JSON.parse(text) : {} } catch { return bad('Invalid JSON body') }
      }
    }
    // Whether SAP is connected for this company (its address and read-only user are among the secrets, named for one
    // company: R6.9): Records shows the pull only then. Says yes or no, never the address or the user.
    if (method === 'GET' && path[0] === 'connect' && path[1] === 'sap' && path.length === 2) {
      return NextResponse.json({ connected: sapConnectionFor(caller.org.org_id) !== null, may_pull: OWNER_OR_ADMIN.includes(caller.org.org_role) })
    }
    // Pull from SAP (plan 08 P3b): read-only, with the company's own communication user from its secrets. The pull runs
    // before any transaction; each document it gets is then dropped as a file, as an extract would be, in one transaction.
    if (method === 'POST' && path[0] === 'connect' && path[1] === 'sap' && path.length === 2) {
      const conn = sapConnectionFor(caller.org.org_id)
      // In words a person reads (the settings' names stay in lib/connectors/sap/pull.ts).
      if (!conn) return bad('SAP is not connected, so nothing was pulled. Connecting it takes the company\'s SAP address and a read-only SAP user, kept with LCAPIX\'s secrets.', 400)
      const limited = await enforceRateLimit(RATE_LIMITS.uploads, [caller.userId])
      if (limited) return limited
      const entities = Array.isArray(req.body?.entities) ? req.body.entities.map(String) : undefined
      const since = req.body?.since ? String(req.body.since) : undefined
      const from = req.body?.from ? String(req.body.from) : undefined
      let pulled
      try { pulled = await pullSap(conn, { entities, since, from }) } catch (e) { if (e instanceof SapPullError) return bad(e.message, 502); throw e }
      // An entity SAP sent exactly as last time is kept as it was and said, not refused (ID-6).
      const files = await withBooks(caller.userId, caller.org.org_id, (c) =>
        filePulled((r) => serveWorkspace(c, caller.org.org_id, caller.userId, r), pulled!, (r) => { throw new WorkspaceRollback(r) }),
      ).catch((e) => { if (e instanceof WorkspaceRollback) return e; throw e })
      if (files instanceof WorkspaceRollback) return NextResponse.json(files.response.json, { status: files.response.status })
      return NextResponse.json({ pulled: files, said: pulledSaid(files) })
    }
    let res: ApiResponse
    try {
      res = await withBooks(caller.userId, caller.org.org_id, (conn) => serveWorkspace(conn, caller.org.org_id, caller.userId, req))
    } catch (e) {
      if (e instanceof WorkspaceRollback) res = e.response
      else if (e instanceof WorkspaceConflict) return bad(e.message, 409)
      else throw e
    }
    if (res.body !== undefined) {
      const body = typeof res.body === 'string' ? res.body : new Uint8Array(res.body)
      return new NextResponse(body, { status: res.status, headers: { 'content-type': res.type ?? 'application/octet-stream', ...(res.filename && !(res.type ?? '').startsWith('text/html') ? { 'content-disposition': `attachment; filename="${res.filename}"` } : {}) } })
    }
    return NextResponse.json(res.json, { status: res.status })
  } catch (error) {
    return booksError(error, 'use the workspace')
  }
}

type Ctx = { params: Promise<{ path?: string[] }> }
export const GET = (r: NextRequest, c: Ctx) => serve(r, 'GET', c.params)
export const POST = (r: NextRequest, c: Ctx) => serve(r, 'POST', c.params)
export const PUT = (r: NextRequest, c: Ctx) => serve(r, 'PUT', c.params)
