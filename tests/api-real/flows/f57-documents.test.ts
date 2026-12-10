/**
 * F57. Originals kept, not posted (V2 Phase 11.1).
 * A file is sniffed from its bytes, kept, and returned. The same bytes again
 * are the document already there. Over 40 MB is refused (R6.7; it was 4.5 MB, a host's limit, before). The owner, an admin
 * and the accountant can read it; a member cannot. Another organisation's
 * file is the same answer as a missing id. The organisation export holds the
 * bytes, and deleting the organisation removes them.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { beforeAll, describe, expect, it } from 'vitest'
import { api, expectStatus } from '../support/api'
import { sql } from '../support/db'
import { createUser, type TestUser } from '../support/users'
import { inviteAndAccept } from '../support/orgs'
import { parkedPost } from '../support/parked'
import { FILE_MAX_BYTES, fileTooLarge } from '@/lib/uploads/limits'

let owner: TestUser
let admin: TestUser
let accountant: TestUser
let member: TestUser
let other: TestUser
let orgId: number
let textId: number
const TEXT = 'Kiln log\nfiring at 1200 C\n'

const file = (name: string, bytes: Buffer | string, type: string) => {
  const fd = new FormData()
  const body = typeof bytes === 'string' ? bytes : new Uint8Array(bytes)
  fd.append('file', new File([body], name, { type }))
  return fd
}

beforeAll(async () => {
  owner = await createUser('docs-owner', { company: 'Documents Flow Plating' })
  admin = await createUser('docs-admin')
  accountant = await createUser('docs-accountant')
  member = await createUser('docs-member')
  other = await createUser('docs-other')
  const org = expectStatus(await api.get('/api/orgs', { token: owner.token }), 200, 'orgs').json.current
  orgId = org.org_id
  await parkedPost(owner.token, '/api/books') // R6.1: POST /api/books is on v2-parked (support/parked.ts)
  for (const [u, role] of [[admin, 'admin'], [accountant, 'accountant'], [member, 'member']] as const) {
    await inviteAndAccept(owner, u, role) // R6.6: they join by accepting the emailed invitation
    expectStatus(await api.post('/api/orgs/current', { token: u.token, json: { org_id: orgId } }), 200, 'switch')
  }
})

function zipEntry(buf: Buffer, name: string): Buffer {
  let at = 0
  while (at + 30 < buf.length && buf.readUInt32LE(at) === 0x04034b50) {
    const nameLen = buf.readUInt16LE(at + 26)
    const extra = buf.readUInt16LE(at + 28)
    const size = buf.readUInt32LE(at + 18)
    const got = buf.subarray(at + 30, at + 30 + nameLen).toString()
    const data = buf.subarray(at + 30 + nameLen + extra, at + 30 + nameLen + extra + size)
    if (got === name) return inflateRawSync(data)
    at += 30 + nameLen + extra + size
  }
  throw new Error(`zip has no ${name}`)
}

describe('F57 originals', () => {
  it('pdf, xml, csv, ofx and text are kept, and named from their bytes', async () => {
    const samples: Array<[string, Buffer | string, string, string]> = [
      ['note.pdf', Buffer.from('JVBERi0xLjQKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9Db3VudCAxIC9LaWRzIFszIDAgUl0gPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCAyMDAgMjAwXSA+PgplbmRvYmoKeHJlZgowIDQKMDAwMDAwMDAwMCA2NTUzNSBmIAowMDAwMDAwMDA5IDAwMDAwIG4gCjAwMDAwMDAwNTggMDAwMDAgbiAKMDAwMDAwMDExNSAwMDAwMCBuIAp0cmFpbGVyCjw8IC9TaXplIDQgL1Jvb3QgMSAwIFIgPj4Kc3RhcnR4cmVmCjE4NgolJUVPRgo=', 'base64'), 'application/pdf', 'scan'],
      ['note.xml', '<?xml version="1.0"?><note/>', 'application/xml', 'xml'],
      ['note.csv', 'field_name,field_name\r\naaa,bbb\r\n', 'text/csv', 'csv'],
      ['note.ofx', 'OFXHEADER:100\r\n<OFX>\r\n</OFX>\r\n', 'application/x-ofx', 'ofx'],
      ['note.txt', TEXT, 'text/plain', 'text'],
    ]
    for (const [name, bytes, media, kind] of samples) {
      const res = expectStatus(await api.post('/api/books/documents', { token: owner.token, form: file(name, bytes, media) }), 201, name)
      expect(res.json.document).toMatchObject({ recognised: kind, media_type: media, status: 'kept', lines_held: 0, lines_posted: 0, file_name: name })
      if (name === 'note.txt') textId = res.json.document.document_id
    }
    const list = expectStatus(await api.get('/api/books/documents', { token: owner.token }), 200, 'list').json.documents
    expect(list.map((d: any) => d.recognised).sort()).toEqual(['csv', 'ofx', 'scan', 'text', 'xml'])
  })

  it('the same file again is the document already there', async () => {
    const again = expectStatus(await api.post('/api/books/documents', { token: owner.token, form: file('note.txt', TEXT, 'text/plain') }), 200, 'again')
    expect(again.json).toMatchObject({ duplicate: true, document: { document_id: textId } })
    const rows = await sql('SELECT count(*)::int AS n FROM document_files WHERE org_id = ?', [orgId])
    expect(Number(rows[0].n)).toBe(5)
  })

  it('a file over 40 MB is refused, and the message names it and says so', async () => {
    const big = new Uint8Array(FILE_MAX_BYTES + 1)
    big.fill(0x61)
    const res = await api.post('/api/books/documents', { token: owner.token, form: file('big.txt', Buffer.from(big), 'text/plain') })
    expect(res.status).toBe(413)
    expect(res.json.error).toBe(fileTooLarge('big.txt', FILE_MAX_BYTES + 1))
  })

  it('the owner, an admin and the accountant read the bytes; a member cannot; another organisation gets the missing-id answer', async () => {
    const got = expectStatus(await api.get(`/api/books/documents/${textId}/file`, { token: owner.token }), 200, 'file')
    expect(Buffer.from(got.bytes).toString()).toBe(TEXT)
    expect(got.headers.get('content-type')).toBe('text/plain')
    expect(expectStatus(await api.get(`/api/books/documents/${textId}/file`, { token: admin.token }), 200, 'admin').bytes).toEqual(got.bytes)
    expect(expectStatus(await api.get(`/api/books/documents/${textId}/file`, { token: accountant.token }), 200, 'accountant').bytes).toEqual(got.bytes)
    expect((await api.get('/api/books/documents', { token: member.token })).status).toBe(403)
    const foreign = await api.get(`/api/books/documents/${textId}/file`, { token: other.token })
    const missing = await api.get('/api/books/documents/999999999/file', { token: other.token })
    expect(foreign.status).toBe(404)
    expect(foreign.text).toBe(missing.text)
    expect(foreign.json).toEqual({ error: 'Document not found' })
  })

  it('a Peppol invoice is kept and held as a draft whose total ties', async () => {
    const xml = readFileSync(path.join(process.cwd(), 'tests/fixtures/standards/peppol/base-example.xml'))
    const res = expectStatus(await api.post('/api/books/documents', { token: owner.token, form: file('base-example.xml', xml, 'application/xml') }), 201, 'peppol')
    expect(res.json.document.recognised).toBe('peppol_invoice')
    expect(res.json.draft).toMatchObject({ becomes: 'bill', bill_number: 'Snippet1', status: 'held', reader: 'peppol-bis-billing-3.0' })
  })

  it('a held draft is read, edited and approved through the routes, and the list says so; a member cannot edit it; another organisation gets the missing-id answer', async () => {
    expectStatus(await api.post('/api/books/periods', { token: owner.token, json: { year: 2017 } }), 200, 'year')
    const held = expectStatus(await api.get('/api/books/documents', { token: owner.token }), 200, 'list').json.documents.find((d: any) => d.file_name === 'base-example.xml')
    expect(held).toMatchObject({ status: 'held', becomes: 'bill', checks: 0, lines_held: 4, lines_posted: 0 })
    const url = `/api/books/drafts/${held.draft_id}`
    const draft = expectStatus(await api.get(url, { token: accountant.token }), 200, 'read').json.draft
    expect(draft).toMatchObject({ status: 'held', vendor_id: null, stated_total: '1656.25', lines_total: '1656.25', checks: [] })
    expect(draft.header_from).toMatchObject({ supplier: { text: 'SupplierTradingName Ltd.' }, supplier_tax_id: { text: 'GB1232434' } })
    const vendor = expectStatus(
      await api.post('/api/books/vendors', { token: owner.token, json: { name: draft.header_from.supplier.text, tax_id: draft.header_from.supplier_tax_id.text } }),
      201,
      'vendor',
    ).json.vendor
    const accounts = expectStatus(await api.get('/api/books/accounts', { token: owner.token }), 200, 'accounts').json.accounts
    const goods = accounts.find((a: any) => a.account_number === '5000').account_id
    const edit = { vendor_id: vendor.id, lines: draft.lines.map((l: any) => ({ line_id: l.line_id, description: l.description, amount: l.amount, account_id: goods })) }
    expect((await api.patch(url, { token: member.token, json: edit })).status).toBe(403)
    const foreign = await api.patch(url, { token: other.token, json: edit })
    const missing = await api.patch('/api/books/drafts/999999999', { token: other.token, json: edit })
    expect(foreign.status).toBe(404)
    expect(foreign.text).toBe(missing.text)
    const saved = expectStatus(await api.patch(url, { token: accountant.token, json: edit }), 200, 'save').json.draft
    expect(saved).toMatchObject({ vendor_id: vendor.id, checks: [] })
    expect(saved.lines.map((l: any) => l.line_id)).toEqual(draft.lines.map((l: any) => l.line_id))
    const approved = expectStatus(await api.post(`${url}/approve`, { token: accountant.token }), 200, 'approve').json
    const bill = expectStatus(await api.get('/api/books/bills', { token: owner.token }), 200, 'bills').json.bills.find((b: any) => b.bill_id === approved.posted_id)
    expect(bill).toMatchObject({ number: 'Snippet1', total: '1656.25', currency: 'EUR' })
    const after = expectStatus(await api.get('/api/books/documents', { token: owner.token }), 200, 'list').json.documents.find((d: any) => d.draft_id === held.draft_id)
    expect(after).toMatchObject({ status: 'approved', lines_held: 0, lines_posted: 4 })
    const again = await api.patch(url, { token: owner.token, json: { memo: 'too late' } })
    expect(again.status).toBe(400)
    expect(again.json.error).toBe('This draft was already approved.')
  })

  it('the export holds the file byte for byte, and deleting the organisation removes it', async () => {
    const zip = expectStatus(await api.post('/api/orgs/current/export', { token: owner.token, json: { password: owner.password } }), 200, 'export')
    expect(zipEntry(Buffer.from(zip.bytes), `originals/${textId}`).toString()).toBe(TEXT)
    const org = expectStatus(await api.get('/api/orgs', { token: owner.token }), 200, 'org').json.current
    expectStatus(await api.delete('/api/orgs/current', { token: owner.token, json: { confirm_name: org.org_name, acknowledge_retention: true, password: owner.password } }), 200, 'delete')
    expect(await sql('SELECT document_id FROM document_files WHERE org_id = ?', [orgId])).toEqual([])
    expect(await sql('SELECT document_id FROM documents WHERE org_id = ?', [orgId])).toEqual([])
  })
})
