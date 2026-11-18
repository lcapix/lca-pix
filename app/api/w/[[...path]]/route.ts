// The workspace API (finish plan, M1 to M6): /api/w/... for the redesign's screens. The caller's current company's
// workspace is loaded inside its own row-level scope, the request handled by lib/workspace/api (the journeys call the
// same function), and the workspace saved when it changed. A person's mistake answers 400 with a sentence.
import { NextRequest, NextResponse } from 'next/server'
import { booksCaller, booksError, bad } from '@/lib/ledger/http'
import { withBooks } from '@/lib/ledger/books'
import { RATE_LIMITS, enforceRateLimit } from '@/lib/rate-limit'
import { handle, type ApiRequest } from '@/lib/workspace/api'
import { pgWorkspaces } from '@/lib/workspace/store'

export const runtime = 'nodejs'
/** The DOE ITAC workbook is about 17 MB; a company's files are kept whole (local demo, finish plan). */
const MAX_FILE_BYTES = 40 * 1024 * 1024
const TOO_LARGE = `A file of up to ${MAX_FILE_BYTES / 1024 / 1024} MB`
export const maxDuration = 120

async function serve(request: NextRequest, method: ApiRequest['method'], params: Promise<{ path?: string[] }>) {
  try {
    const caller = await booksCaller(request)
    if ('response' in caller) return caller.response
    const { path = [] } = await params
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
        const declared = Number(request.headers.get('content-length') ?? NaN)
        if (!(declared <= MAX_FILE_BYTES + 64 * 1024)) return bad(TOO_LARGE, 413)
        let form: FormData
        try { form = await request.formData() } catch { return bad('Could not read the upload') }
        const file = form.get('file')
        if (!(file instanceof File)) return bad('No file uploaded')
        if (file.size > MAX_FILE_BYTES) return bad(TOO_LARGE, 413)
        req.file = { buf: Buffer.from(await file.arrayBuffer()), name: file.name || 'upload' }
      } else {
        const text = await request.text()
        try { req.body = text ? JSON.parse(text) : {} } catch { return bad('Invalid JSON body') }
      }
    }
    const res = await withBooks(caller.userId, caller.org.org_id, async (conn) => {
      const store = pgWorkspaces(conn)
      const ws = await store.load(caller.org.org_id)
      if (ws.company.name === 'My company' && caller.org.org_name) ws.company.name = caller.org.org_name
      const out = await handle({ ws, store, orgId: caller.org.org_id }, req)
      if (out.changed) await store.save(caller.org.org_id, ws)
      return out
    })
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
