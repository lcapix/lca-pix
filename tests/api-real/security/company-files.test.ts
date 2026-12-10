/**
 * R6.7 (doc 15 gap 9): what a company may keep. Every kept file (a Records drop, an original on the Documents page,
 * an SAP pull) lands in document_files through keepOriginal, so the limits hold for all of them:
 *   - one file at most 40 MB (the table's own CHECK), refused with its name before it is read or kept;
 *   - a body over that refused from its declared length, before it is read;
 *   - the company's files at most 250 MB (LCAPIX_COMPANY_FILES_MAX_MB changes it), checked under a lock per company,
 *     so two uploads at once with room for one keep one;
 *   - Records says the limits and what the company keeps, for the browser's own check.
 * The files dropped are the repository's own real fixtures (NYCHA bills, a NASA JPL parts list, OpenPeppol's example).
 * The over-size bodies are size probes: their bytes are never read as records.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { api, expectStatus } from '../support/api'
import { call, type CallOptions } from '../support/http'
import { loadHandler } from '../support/routes'
import { sql, sqlOne } from '../support/db'
import { createUser, type TestUser } from '../support/users'
import { parkedPost } from '../support/parked'
import { companyFull, COMPANY_FILES_DEFAULT_BYTES, FILE_MAX_BYTES, FILES_PER_DROP, fileTooLarge, UPLOAD_TOO_LARGE } from '@/lib/uploads/limits'

const MB = 1024 * 1024
const FIX = path.resolve(process.cwd(), 'tests/fixtures')
const fixture = (p: string) => ({ name: path.basename(p), bytes: readFileSync(path.join(FIX, p)) })
const NYCHA = fixture('bills/nycha-electric-bills-holmes-towers-2024.csv')
const BOM = fixture('import/nasa-jpl-osr/digikey_bom.csv')
const PEPPOL = fixture('standards/peppol/base-example.xml')
const ORDER = fixture('standards/peppol-order-uc1.xml')

const form = (name: string, bytes: Uint8Array | Buffer, type = 'application/octet-stream') => {
  const fd = new FormData()
  fd.append('file', new File([new Uint8Array(bytes)], name, { type }))
  return fd
}
/** /api/w is an optional catch-all, which the api helper does not match: called as sap-tenancy.test.ts does. */
const w = async (method: 'GET' | 'POST', sub: string[], opts: CallOptions) =>
  call(await loadHandler('/api/w/[[...path]]', method), method, `/api/w/${sub.join('/')}`, { ...opts, params: { path: sub } as any })
const files = (u: TestUser) => w('GET', ['files'], { token: u.token })
const drop = (u: TestUser, f: { name: string; bytes: Buffer }) => w('POST', ['files'], { token: u.token, form: form(f.name, f.bytes) })
const keep = (u: TestUser, f: { name: string; bytes: Buffer }) => api.post('/api/books/documents', { token: u.token, form: form(f.name, f.bytes) })
const kept = async (orgId: number) => {
  const r = await sqlOne<{ n: number; bytes: string }>('SELECT count(*)::int AS n, COALESCE(SUM(size_bytes), 0)::bigint AS bytes FROM document_files WHERE org_id = ?', [orgId])
  return { n: Number(r?.n ?? 0), bytes: Number(r?.bytes ?? 0) }
}
/** The company limit set to `bytes` for this server (as LCAPIX_COMPANY_FILES_MAX_MB, in MB). */
const limitTo = (bytes: number) => vi.stubEnv('LCAPIX_COMPANY_FILES_MAX_MB', String(bytes / MB))

/** A multipart body of `total` bytes in 64 KB chunks; counts what was pulled (as uploads.test.ts does). */
const BOUNDARY = '----lcapixR67'
function countingBody(total: number) {
  let sent = 0
  const chunk = new Uint8Array(64 * 1024).fill(0x41)
  const head = new TextEncoder().encode(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="file"; filename="big.csv"\r\nContent-Type: text/csv\r\n\r\n`)
  const stats = { pulled: 0 }
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= total) return controller.close()
      const piece = sent === 0 ? head : chunk
      sent += piece.byteLength
      stats.pulled = sent
      controller.enqueue(piece)
    },
  })
  return { stream, stats }
}

let owner: TestUser
let orgId: number
let other: TestUser
let otherOrg: number

beforeAll(async () => {
  owner = await createUser('r67-owner', { company: 'R6.7 Plating' })
  other = await createUser('r67-other', { company: 'R6.7 Other Plating' })
  for (const u of [owner, other]) {
    expectStatus(await files(u), 200, 'books opened') // the first visit sets the books up
    await parkedPost(u.token, '/api/books') // the books' periods, as f57 opens them (support/parked.ts)
  }
  orgId = expectStatus(await api.get('/api/orgs', { token: owner.token }), 200, 'orgs').json.current.org_id
  otherOrg = expectStatus(await api.get('/api/orgs', { token: other.token }), 200, 'orgs').json.current.org_id
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('R6.7: one file', () => {
  it('Records says the limits and what the company keeps; a drop adds its size', async () => {
    const before = await kept(orgId)
    const room = expectStatus(await files(owner), 200, 'files').json.room
    expect(room).toEqual({ file_bytes: FILE_MAX_BYTES, company_bytes: COMPANY_FILES_DEFAULT_BYTES, used_bytes: before.bytes, per_drop: FILES_PER_DROP })
    expect(FILE_MAX_BYTES).toBe(40 * MB)
    expectStatus(await drop(owner, NYCHA), 200, 'bills dropped')
    const after = expectStatus(await files(owner), 200, 'files').json.room
    expect(after.used_bytes).toBe(before.bytes + NYCHA.bytes.length)
    expect(await kept(orgId)).toEqual({ n: before.n + 1, bytes: before.bytes + NYCHA.bytes.length })
  })

  it('a file over 40 MB is refused on Records, by its name; nothing is kept', async () => {
    const before = await kept(orgId)
    const res = await w('POST', ['files'], { token: owner.token, form: form('big.txt', new Uint8Array(FILE_MAX_BYTES + 1).fill(0x61), 'text/plain') })
    expect(res.status).toBe(413)
    expect(res.json.error).toBe(fileTooLarge('big.txt', FILE_MAX_BYTES + 1))
    expect(await kept(orgId)).toEqual(before)
  })

  it('a body over the limit is refused from its declared length, before it is read', async () => {
    const { stream, stats } = countingBody(41 * MB)
    const res = await w('POST', ['files'], {
      token: owner.token,
      body: stream,
      headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}`, 'content-length': String(41 * MB) },
    })
    expect(res.status).toBe(413)
    expect(res.json.error).toBe(UPLOAD_TOO_LARGE)
    expect(stats.pulled).toBeLessThanOrEqual(128 * 1024)
  })

  it('a body with no length is cut off once past the limit, without reading the rest', async () => {
    const { stream, stats } = countingBody(48 * MB)
    const res = await w('POST', ['files'], { token: owner.token, body: stream, headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` } })
    expect(res.status).toBe(413)
    expect(stats.pulled).toBeLessThan(41 * MB)
  })
})

describe('R6.7: the company limit', () => {
  it('a file that would take the company past its limit is refused on Records and on Documents; what was kept stays', async () => {
    const before = await kept(orgId)
    expect(before.n).toBeGreaterThan(0)
    const limit = before.bytes + NYCHA.bytes.length // room for less than either file below
    limitTo(limit)
    const room = expectStatus(await files(owner), 200, 'files').json.room
    expect(room.company_bytes).toBe(limit)
    expect(room.used_bytes).toBe(before.bytes)

    const onRecords = await drop(owner, PEPPOL)
    expect(onRecords.status).toBe(413)
    expect(onRecords.json.error).toBe(companyFull(PEPPOL.name, PEPPOL.bytes.length, before.bytes, limit))
    const onDocuments = await keep(owner, PEPPOL)
    expect(onDocuments.status).toBe(413)
    expect(onDocuments.json.error).toBe(companyFull(PEPPOL.name, PEPPOL.bytes.length, before.bytes, limit))
    expect(await kept(orgId)).toEqual(before)

    // A file that fits still goes in, up to the limit exactly.
    const fits = { name: 'fits-exactly.csv', bytes: Buffer.concat([BOM.bytes, Buffer.alloc(limit - before.bytes - BOM.bytes.length, 0x0a)]) }
    expect(fits.bytes.length).toBe(limit - before.bytes)
    expectStatus(await keep(owner, fits), 201, 'a file that fills the room exactly')
    expect((await kept(orgId)).bytes).toBe(limit)
    // The same bytes again are the document already there, full or not: nothing new is kept.
    expectStatus(await keep(owner, fits), 200, 'the same file again')
    expect((await kept(orgId)).bytes).toBe(limit)
  })

  it('the limit is per company: another company with room keeps its file', async () => {
    const mine = await kept(orgId)
    limitTo(mine.bytes) // full for the first company
    expect((await drop(owner, ORDER)).status).toBe(413)
    const theirs = await kept(otherOrg)
    expect(theirs.bytes + ORDER.bytes.length).toBeLessThanOrEqual(mine.bytes)
    expectStatus(await drop(other, ORDER), 200, 'the other company has room')
    expect(await kept(otherOrg)).toEqual({ n: theirs.n + 1, bytes: theirs.bytes + ORDER.bytes.length })
    expect(await kept(orgId)).toEqual(mine)
  })

  it('two uploads at once with room for one: one is kept, the other refused, and the limit holds', async () => {
    const before = await kept(otherOrg)
    const limit = before.bytes + Math.max(PEPPOL.bytes.length, BOM.bytes.length) + 100
    limitTo(limit)
    const [a, b] = await Promise.all([keep(other, PEPPOL), keep(other, BOM)])
    expect([a.status, b.status].sort()).toEqual([201, 413])
    const refused = a.status === 413 ? a : b
    expect(refused.json.error).toMatch(/does not fit: the company keeps/)
    const after = await kept(otherOrg)
    expect(after.n).toBe(before.n + 1)
    expect(after.bytes).toBeLessThanOrEqual(limit)
  })

  it('a refused file leaves no trace: no document row, no draft', async () => {
    limitTo((await kept(orgId)).bytes)
    const docs = Number((await sql('SELECT count(*)::int AS n FROM documents WHERE org_id = ?', [orgId]))[0].n)
    expect((await keep(owner, BOM)).status).toBe(413)
    expect((await drop(owner, BOM)).status).toBe(413)
    expect(Number((await sql('SELECT count(*)::int AS n FROM documents WHERE org_id = ?', [orgId]))[0].n)).toBe(docs)
  })
})
