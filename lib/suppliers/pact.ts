/**
 * Footprints exchanged with a partner's system over PACT version 3 (R10; WBCSD's Technical Specifications, the schema
 * kept in lib/workspace/pact). Both ways:
 *   served   the footprints this company chose to share, frozen as they were when shared, to the partners it named;
 *   fetched  a supplier's footprint, brought in as an answer to a request, a proposal like any other.
 * A partner signs in with a client id and secret we made (kept as SHA-256, shown once) for a token that lasts an hour
 * and works for nothing else in the app; a partner switched off is refused on its next call, token or not.
 */
import { createHash, hkdfSync, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import jwt from 'jsonwebtoken'
import { type Conn, BooksError } from '@/lib/ledger/books'
import { transaction } from '@/lib/db-helpers'
import { withOrg } from '@/lib/org'
import { openSecret, sealSecret } from '@/lib/secrets'
import { serveWorkspace, WorkspaceRollback } from '@/lib/workspace/sql'
import { callPartner, OutboundError, partnerUrl } from './outbound'
import { readPactFile } from './figures'
import { addReply } from './requests'

const rows = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => (await conn.query(sql, params as any[]))[0] as any[]
const write = async (conn: Conn, sql: string, params: unknown[]): Promise<{ insertId: number; affectedRows: number }> => (await conn.query(sql, params as any[]))[0] as any
const sha = (s: string) => createHash('sha256').update(s).digest('hex')

/** A refusal in PACT's own words (its Error object). */
export class PactError extends Error {
  constructor(readonly status: number, readonly code: 'BadRequest' | 'AccessDenied' | 'TokenExpired' | 'NotFound' | 'NotImplemented' | 'InternalError', message: string) { super(message); this.name = 'PactError' }
}

// ── Partner systems ──────────────────────────────────────────────────────────

const clientView = (r: any) => ({
  id: Number(r.client_id), name: r.name as string, key: r.client_key as string, address: (r.base_url as string | null) ?? null, signIn: (r.auth_url as string | null) ?? null,
  canFetch: r.has_secret === 1 || r.has_secret === true, made: r.created_at, lastUsed: r.last_used_at, ended: r.revoked_at,
})
const CLIENT = `SELECT client_id, name, client_key, base_url, auth_url, (their_secret_sealed IS NOT NULL) AS has_secret, created_at, last_used_at, revoked_at FROM pact_clients WHERE org_id = ?`

export async function listClients(conn: Conn, orgId: number) {
  return (await rows(conn, `${CLIENT} ORDER BY revoked_at IS NOT NULL, created_at DESC, client_id DESC`, [orgId])).map(clientView)
}

/** The connected systems a footprint can be asked of (names only: the accountant asks, the owner connects). */
export async function clientsToFetchFrom(conn: Conn, orgId: number) {
  return (await listClients(conn, orgId)).filter((c) => !c.ended && c.canFetch).map((c) => ({ id: c.id, name: c.name }))
}

const word = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)

export interface ClientInput { name?: unknown; address?: unknown; signIn?: unknown; theirId?: unknown; theirSecret?: unknown }

/** Add a partner system. Its client id and secret come back this once; only the secret's hash is kept. */
export async function addClient(conn: Conn, orgId: number, userId: number, o: ClientInput): Promise<{ id: number; key: string; secret: string }> {
  const name = word(o.name, 120)
  if (!name) throw new BooksError('Give the partner\'s name.')
  const theirs = theirSide(o)
  const [{ n }] = await rows(conn, `SELECT count(*)::int AS n FROM pact_clients WHERE org_id = ? AND revoked_at IS NULL`, [orgId])
  if (Number(n) >= 100) throw new BooksError('There are 100 connections. End one before adding another.')
  const key = `lcapix-${randomBytes(12).toString('hex')}`, secret = randomBytes(32).toString('base64url')
  const r = await write(conn, `INSERT INTO pact_clients (org_id, name, client_key, secret_hash, base_url, auth_url, their_client, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [orgId, name, key, sha(secret), theirs.address, theirs.signIn, theirs.id, userId])
  if (theirs.secret) await write(conn, `UPDATE pact_clients SET their_secret_sealed = ? WHERE org_id = ? AND client_id = ?`, [sealSecret(theirs.secret, `org:${orgId}/pact-client:${r.insertId}`), orgId, r.insertId])
  return { id: r.insertId, key, secret }
}

function theirSide(o: ClientInput) {
  const address = word(o.address, 500) || null, signIn = word(o.signIn, 500) || null, id = word(o.theirId, 255) || null, secret = String(o.theirSecret ?? '').trim() || null
  try { if (address) partnerUrl(address); if (signIn) partnerUrl(signIn) } catch (e) { if (e instanceof OutboundError) throw new BooksError(e.message); throw e }
  if ((id || secret || signIn) && !address) throw new BooksError('Give the address of the partner\'s system too.')
  if (!!id !== !!secret) throw new BooksError('Give both the client id and the secret the partner gave you, or neither.')
  if (secret && secret.length > 500) throw new BooksError('The secret is too long.')
  return { address, signIn, id, secret }
}

export async function endClient(conn: Conn, orgId: number, id: number): Promise<void> {
  const r = await write(conn, `UPDATE pact_clients SET revoked_at = COALESCE(revoked_at, now()), their_secret_sealed = NULL WHERE org_id = ? AND client_id = ?`, [orgId, id])
  if (!r.affectedRows) throw new BooksError('That connection is not in this company.')
}

// ── Signing a partner in ─────────────────────────────────────────────────────

const AUDIENCE = 'lcapix-pact'
export const TOKEN_SECONDS = 3600
/** Its own key, so a partner's token never passes for a person's session, nor the other way round. */
function tokenKey(): Buffer {
  const secret = process.env.JWT_SECRET
  if (!secret) throw new Error('JWT_SECRET is not set')
  return Buffer.from(hkdfSync('sha256', secret, 'lcapix', 'pact access token v3', 32))
}

export interface Partner { clientId: number; orgId: number; key: string }

async function partnerByKey(key: string): Promise<(Partner & { hash: string }) | null> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(key)) return null
  return transaction(async (conn) => {
    await conn.query(`SELECT set_config('app.pact_client', ?, true)`, [key])
    const [r] = await rows(conn, `SELECT client_id, org_id, client_key, secret_hash FROM pact_clients WHERE client_key = ? AND revoked_at IS NULL`, [key])
    return r ? { clientId: Number(r.client_id), orgId: Number(r.org_id), key: String(r.client_key), hash: String(r.secret_hash) } : null
  })
}

/** A client id and secret, from Basic authorization, for an access token. */
export async function issueToken(authorization: string | null): Promise<{ access_token: string; token_type: 'bearer'; expires_in: number }> {
  const no = () => new PactError(401, 'AccessDenied', 'The client id or secret is not right.')
  const m = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(authorization ?? '')
  const [, key, secret] = m ? /^([^:]*):([\s\S]*)$/.exec(Buffer.from(m[1], 'base64').toString('utf8')) ?? [] : []
  if (key == null || secret == null) throw no()
  const p = await partnerByKey(key)
  // The same work whether or not the id exists.
  const same = timingSafeEqual(Buffer.from(sha(secret), 'hex'), Buffer.from(p?.hash ?? sha('nobody'), 'hex'))
  if (!p || !same) throw no()
  await withOrg(p.orgId, (conn) => write(conn, `UPDATE pact_clients SET last_used_at = now() WHERE org_id = ? AND client_id = ?`, [p.orgId, p.clientId]))
  return { access_token: jwt.sign({ sub: p.key }, tokenKey(), { algorithm: 'HS256', audience: AUDIENCE, expiresIn: TOKEN_SECONDS }), token_type: 'bearer', expires_in: TOKEN_SECONDS }
}

/** The partner a call comes from, still connected; or PACT's refusal. */
export async function partnerOf(authorization: string | null): Promise<Partner> {
  const t = /^Bearer\s+(\S+)$/i.exec(authorization ?? '')?.[1]
  if (!t) throw new PactError(401, 'AccessDenied', 'An access token is needed.')
  let key: string
  try {
    const p = jwt.verify(t, tokenKey(), { algorithms: ['HS256'], audience: AUDIENCE }) as { sub?: unknown }
    key = String(p.sub ?? '')
  } catch (e) {
    if (e instanceof jwt.TokenExpiredError) throw new PactError(401, 'TokenExpired', 'The access token has expired.')
    throw new PactError(400, 'BadRequest', 'The access token is not valid.')
  }
  const p = await partnerByKey(key)
  if (!p) throw new PactError(401, 'AccessDenied', 'This connection has ended.')
  return { clientId: p.clientId, orgId: p.orgId, key: p.key }
}

// ── Footprints shared ────────────────────────────────────────────────────────

/**
 * Share a product's footprint: made and checked as the Reports screen makes it, then kept as it is. What only a person
 * can state is asked (`needs`), never filled in. Shared with one partner, or with every connection.
 */
export async function shareFootprint(conn: Conn, orgId: number, userId: number, o: { productId?: unknown; stated?: unknown; clientId?: unknown }) {
  const productId = String(o.productId ?? '')
  const res = await serveWorkspace(conn, orgId, userId, { method: 'POST', path: ['reports', 'pact', productId], body: { stated: o.stated && typeof o.stated === 'object' ? o.stated : {} }, query: {} } as any)
  if (res.status >= 400) throw new WorkspaceRollback(res)
  const out = res.json as any
  if (!out.doc) return { shared: null, needs: out.needs as Array<{ field: string; why: string }> }
  if (out.errors.length) throw new BooksError(`The footprint does not follow the PACT standard: ${out.errors.slice(0, 3).join('; ')}`)
  let clientId: number | null = null
  if (o.clientId != null && o.clientId !== '') {
    const [c] = await rows(conn, `${CLIENT} AND client_id = ? AND revoked_at IS NULL`, [orgId, Number(o.clientId)])
    if (!c) throw new BooksError('That connection is not in this company, or has ended.')
    clientId = Number(c.client_id)
  }
  const [had] = await rows(conn, `SELECT 1 AS one FROM supplier_replies WHERE org_id = ? AND direction = 'given' AND withdrawn_at IS NULL AND footprint_id = ? AND (client_id IS NULL OR client_id = ?::integer)`, [orgId, out.doc.id, clientId])
  if (had) throw new BooksError('This footprint is shared already, and nothing in it has changed.')
  const file = Buffer.from(JSON.stringify(out.doc))
  const r = await write(conn, `INSERT INTO supplier_replies (org_id, direction, kind, file_name, file_sha256, file_bytes, size_bytes, product_name, supplier_name, document_number, boundary, footprint_id, item_key, client_id, created_by)
    VALUES (?, 'given', 'pact', ?, ?, ?, ?, ?, ?, ?, 'cradle-to-gate', ?, ?, ?, ?)`,
  [orgId, `footprint-${out.doc.id}.json`, createHash('sha256').update(file).digest('hex'), file, file.length, word(out.doc.productNameCompany, 255), word(out.doc.companyName, 255), out.doc.id, out.doc.id, productId.slice(0, 120), clientId, userId])
  return { shared: { id: r.insertId, footprintId: out.doc.id as string }, needs: [] }
}

export async function listShared(conn: Conn, orgId: number) {
  return (await rows(conn, `SELECT r.reply_id, r.product_name, r.footprint_id, r.item_key, r.created_at, r.withdrawn_at, r.file_bytes, c.name AS client FROM supplier_replies r
      LEFT JOIN pact_clients c ON c.org_id = r.org_id AND c.client_id = r.client_id WHERE r.org_id = ? AND r.direction = 'given' ORDER BY r.created_at DESC, r.reply_id DESC LIMIT 500`, [orgId])).map((r) => {
    const doc = JSON.parse(Buffer.from(r.file_bytes).toString('utf8'))
    return { id: Number(r.reply_id), product: r.product_name, footprintId: r.footprint_id, productId: r.item_key, at: r.created_at, ended: r.withdrawn_at, to: (r.client as string | null) ?? null,
      value: doc.pcf.pcfExcludingBiogenicUptake as string, amount: doc.pcf.declaredUnitAmount as string, unit: doc.pcf.declaredUnitOfMeasurement as string }
  })
}

export async function sharedDoc(conn: Conn, orgId: number, id: number): Promise<any | null> {
  const [r] = await rows(conn, `SELECT file_bytes FROM supplier_replies WHERE org_id = ? AND reply_id = ? AND direction = 'given'`, [orgId, id])
  return r ? JSON.parse(Buffer.from(r.file_bytes).toString('utf8')) : null
}

export async function stopSharing(conn: Conn, orgId: number, id: number): Promise<void> {
  const r = await write(conn, `UPDATE supplier_replies SET withdrawn_at = COALESCE(withdrawn_at, now()) WHERE org_id = ? AND reply_id = ? AND direction = 'given'`, [orgId, id])
  if (!r.affectedRows) throw new BooksError('That footprint is not in this company.')
}

// ── What a partner may read ──────────────────────────────────────────────────

/** Every footprint shared with this partner, the oldest first (a page stays the same page while more are added). */
async function visible(conn: Conn, p: Partner): Promise<any[]> {
  return (await rows(conn, `SELECT file_bytes FROM supplier_replies WHERE org_id = ? AND direction = 'given' AND withdrawn_at IS NULL AND (client_id IS NULL OR client_id = ?) ORDER BY created_at, reply_id LIMIT 5000`, [p.orgId, p.clientId]))
    .map((r) => JSON.parse(Buffer.from(r.file_bytes).toString('utf8')))
}

export type Filters = Partial<Record<'productId' | 'companyId' | 'geography' | 'classification', string[]>> & { validOn?: string; validAfter?: string; validBefore?: string; status?: string }
const LISTS = ['productId', 'companyId', 'geography', 'classification'] as const
const TIMES = ['validOn', 'validAfter', 'validBefore'] as const
const time = (v: string, what: string): number => {
  const t = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/.test(v) ? Date.parse(v) : NaN
  if (Number.isNaN(t)) throw new PactError(400, 'BadRequest', `${what} is not a date and time.`)
  return t
}

/** The filters, from an address's query or an event's data. An empty value asks for nothing in particular. */
export function filtersFrom(get: (name: string) => unknown[]): Filters {
  const out: Filters = {}
  for (const k of LISTS) {
    const v = get(k).map((x) => String(x ?? '').trim()).filter(Boolean)
    if (v.length > 100 || v.some((x) => x.length > 500)) throw new PactError(400, 'BadRequest', `${k} asks for too much.`)
    if (v.length) out[k] = v
  }
  for (const k of [...TIMES, 'status'] as const) { const v = String(get(k)[0] ?? '').trim(); if (v) out[k] = v }
  for (const k of TIMES) if (out[k]) time(out[k]!, k)
  if (out.status && !['Active', 'Deprecated'].includes(out.status)) throw new PactError(400, 'BadRequest', 'status is Active or Deprecated.')
  return out
}

/** A footprint's validity: as it states it, else three years from the end of its reference period (the specification's default). */
function validity(d: any): { start: number; end: number } {
  const from = Date.parse(d.validityPeriodStart ?? d.pcf.referencePeriodEnd)
  if (d.validityPeriodEnd) return { start: from, end: Date.parse(d.validityPeriodEnd) }
  const e = new Date(from)
  e.setUTCFullYear(e.getUTCFullYear() + 3)
  return { start: from, end: e.getTime() }
}

/** Any of a filter's values, all of the filters. */
export function matches(d: any, f: Filters): boolean {
  const any = (want: string[] | undefined, have: unknown[]) => !want || want.some((w) => have.some((h) => typeof h === 'string' && h.toLowerCase() === w.toLowerCase()))
  const v = validity(d)
  return any(f.productId, d.productIds ?? []) && any(f.companyId, d.companyIds ?? []) && any(f.classification, d.productClassifications ?? [])
    && any(f.geography, [d.pcf.geographyCountry, d.pcf.geographyRegionOrSubregion, d.pcf.geographyCountrySubdivision])
    && (!f.status || d.status === f.status)
    && (!f.validOn || (v.start <= Date.parse(f.validOn) && Date.parse(f.validOn) <= v.end))
    && (!f.validAfter || v.start > Date.parse(f.validAfter)) && (!f.validBefore || v.end < Date.parse(f.validBefore))
}

export async function listFootprints(p: Partner, f: Filters, limit: number, offset: number): Promise<{ data: any[]; next: number | null }> {
  const all = (await withOrg(p.orgId, (conn) => visible(conn, p))).filter((d) => matches(d, f))
  return { data: all.slice(offset, offset + limit), next: offset + limit < all.length ? offset + limit : null }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function getFootprint(p: Partner, id: string): Promise<any> {
  const no = new PactError(404, 'NotFound', 'The requested footprint could not be found.')
  if (!UUID.test(id)) throw no
  const [r] = await withOrg(p.orgId, (conn) => rows(conn, `SELECT file_bytes FROM supplier_replies WHERE org_id = ? AND direction = 'given' AND withdrawn_at IS NULL AND footprint_id = ?::uuid AND (client_id IS NULL OR client_id = ?) LIMIT 1`, [p.orgId, id, p.clientId]))
  if (!r) throw no
  return JSON.parse(Buffer.from(r.file_bytes).toString('utf8'))
}

// ── Events ───────────────────────────────────────────────────────────────────

const EVENT = (name: string) => `org.wbcsd.pact.ProductFootprint.${name}.3`
const bare = (u: string) => u.replace(/\/+$/, '').toLowerCase()

/**
 * An event from a partner. A request is kept and answered later, by `after`, to the address registered for that partner
 * and nowhere else: an address in the event that is not theirs is refused, so no one can have us call a stranger.
 */
export async function receiveEvent(p: Partner, e: any): Promise<(() => Promise<void>) | null> {
  const wrong = (m: string) => new PactError(400, 'BadRequest', m)
  if (!e || typeof e !== 'object' || Array.isArray(e) || typeof e.id !== 'string' || !e.id || e.id.length > 200 || typeof e.type !== 'string' || typeof e.source !== 'string' || e.source.length > 500 || !e.data || typeof e.data !== 'object') throw wrong('The event is not complete.')
  if (e.type === EVENT('PublishedEvent')) {
    if (!Array.isArray(e.data.pfIds) || !e.data.pfIds.length || e.data.pfIds.some((x: unknown) => typeof x !== 'string' || !UUID.test(x))) throw wrong('pfIds is a list of footprint ids.')
    return null
  }
  if (e.type === EVENT('RequestFulfilledEvent') || e.type === EVENT('RequestRejectedEvent')) {
    if (typeof e.data.requestEventId !== 'string') throw wrong('requestEventId is missing.')
    return null
  }
  if (e.type !== EVENT('RequestCreatedEvent')) throw wrong('This kind of event is not taken.')
  const f = filtersFrom((k) => { const v = e.data[k]; return v == null ? [] : Array.isArray(v) ? v : [v] })
  const added = await withOrg(p.orgId, async (conn) => {
    const [c] = await rows(conn, `SELECT base_url, name FROM pact_clients WHERE org_id = ? AND client_id = ?`, [p.orgId, p.clientId])
    const own = c?.base_url ? bare(String(c.base_url)) : null
    if (!own) throw wrong('No address is registered here for your system, so a request cannot be answered. Ask the company to add it.')
    if (![own, `${own}/3/events`].includes(bare(e.source)) && ![own, `${own}/3/events`].includes(`${own.split('//')[0]}${bare(e.source)}`)) throw wrong('The event\'s source is not the address registered for your system.')
    const [had] = await rows(conn, `SELECT request_id FROM supplier_requests WHERE org_id = ? AND client_id = ? AND event_id = ?`, [p.orgId, p.clientId, e.id])
    if (had) return null
    const [{ n }] = await rows(conn, `SELECT count(*)::int AS n FROM supplier_requests WHERE org_id = ? AND client_id = ? AND created_at > now() - interval '1 day'`, [p.orgId, p.clientId])
    if (Number(n) >= 1000) throw new PactError(400, 'BadRequest', 'Too many requests today.')
    const list = `{${(f.productId ?? []).map((x) => `"${x.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')}}`
    return (await write(conn, `INSERT INTO supplier_requests (org_id, direction, supplier_name, client_id, event_id, event_source, product_ids) VALUES (?, 'received', ?, ?, ?, ?, ?::text[])`,
      [p.orgId, String(c.name), p.clientId, e.id, e.source, list])).insertId
  })
  return added == null ? null : () => answerRequest(p, added, e.id, f)
}

/** Send what the request asked for, or say it is not here. How it went is kept with the request. */
async function answerRequest(p: Partner, requestId: number, eventId: string, f: Filters): Promise<void> {
  const { client, found } = await withOrg(p.orgId, async (conn) => ({ client: await partnerRow(conn, p.orgId, p.clientId), found: (await visible(conn, p)).filter((d) => matches(d, f)).slice(0, 100) }))
  const none = !found.length
  const body = JSON.stringify({
    type: EVENT(none ? 'RequestRejectedEvent' : 'RequestFulfilledEvent'), specversion: '1.0', id: randomUUID(), source: ownBase(), time: new Date().toISOString(),
    data: { requestEventId: eventId, ...(none ? { error: { code: 'NotFound', message: 'The requested footprint could not be found.' } } : { pfs: found }) },
  })
  let refusal: string | null = null
  try {
    const token = await signInTo(client)
    const r = await callPartner(client.address, '/3/events', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/cloudevents+json; charset=UTF-8' }, body })
    if (r.status < 200 || r.status > 299) refusal = `The partner's system refused the answer (${r.status}).`
  } catch (e) {
    refusal = e instanceof OutboundError ? e.message : 'The answer could not be sent.'
  }
  await withOrg(p.orgId, (conn) => write(conn, `UPDATE supplier_requests SET outcome = ?, outcome_at = CASE WHEN ?::text IS NULL THEN now() END, refusal = ? WHERE org_id = ? AND request_id = ?`, [none ? 'rejected' : 'fulfilled', refusal, refusal, p.orgId, requestId]))
}

/** Requests that reached us over PACT, and how each was answered. */
export async function listReceived(conn: Conn, orgId: number) {
  return (await rows(conn, `SELECT request_id, supplier_name, product_ids, created_at, outcome, outcome_at, refusal FROM supplier_requests WHERE org_id = ? AND direction = 'received' ORDER BY created_at DESC, request_id DESC LIMIT 200`, [orgId]))
    .map((r) => ({ id: Number(r.request_id), from: r.supplier_name, products: (r.product_ids ?? []) as string[], at: r.created_at, outcome: r.outcome, sent: r.outcome_at, refusal: r.refusal }))
}

/** This app's own PACT address, from its settings, never from a request's Host header. */
export function ownBase(): string {
  const set = process.env.NEXT_PUBLIC_APP_URL?.trim()
  if (!set && process.env.NODE_ENV === 'production') throw new Error('NEXT_PUBLIC_APP_URL is not set')
  return `${(set || 'http://localhost:3000').replace(/\/+$/, '')}/api/pact`
}

// ── Asking a partner's system ────────────────────────────────────────────────

interface TheirSide { address: string; signIn: string; id: string; secret: string }

async function partnerRow(conn: Conn, orgId: number, clientId: number): Promise<TheirSide> {
  const [c] = await rows(conn, `SELECT base_url, auth_url, their_client, their_secret_sealed FROM pact_clients WHERE org_id = ? AND client_id = ? AND revoked_at IS NULL`, [orgId, clientId])
  if (!c) throw new BooksError('That connection is not in this company, or has ended.')
  if (!c.base_url || !c.their_client || !c.their_secret_sealed) throw new BooksError('This connection has no address, client id and secret from the partner, so nothing can be asked of it.')
  return { address: String(c.base_url), signIn: String(c.auth_url ?? c.base_url), id: String(c.their_client), secret: openSecret(String(c.their_secret_sealed), `org:${orgId}/pact-client:${clientId}`) }
}

async function signInTo(t: TheirSide): Promise<string> {
  // OpenID discovery first (the specification's order); it may only name an address on the same site as the sign-in.
  let base = t.signIn, path = '/auth/token'
  try {
    const d = await callPartner(t.signIn, '/.well-known/openid-configuration', { timeoutMs: 5000 })
    const u = d.status === 200 && typeof d.json?.token_endpoint === 'string' ? new URL(d.json.token_endpoint) : null
    if (u && u.origin === new URL(t.signIn).origin) { base = u.origin; path = u.pathname }
  } catch { /* no discovery: the plain path below */ }
  const r = await callPartner(base, path, {
    method: 'POST', body: 'grant_type=client_credentials',
    headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: `Basic ${Buffer.from(`${t.id}:${t.secret}`).toString('base64')}` },
  })
  const token = r.json?.access_token
  if (r.status !== 200 || typeof token !== 'string' || !/^[\x21-\x7e]{1,8000}$/.test(token)) throw new OutboundError('The partner\'s system did not accept the client id and secret.')
  return token
}

/**
 * Ask a partner's system for one product's footprint and keep it as an answer to a request, a proposal like any other.
 * The call is made between two transactions, never inside one.
 */
export async function fetchForRequest(orgId: number, requestId: number, o: { clientId?: unknown; productId?: unknown }): Promise<{ found: number }> {
  const productId = word(o.productId, 500)
  if (!productId) throw new BooksError('Give the product id the partner uses.')
  const t = await withOrg(orgId, async (conn) => {
    const [q] = await rows(conn, `SELECT closed_at, withdrawn_at FROM supplier_requests WHERE org_id = ? AND request_id = ? AND direction = 'asked'`, [orgId, requestId])
    if (!q) throw new BooksError('That request is not in these books.')
    if (q.closed_at || q.withdrawn_at) throw new BooksError('This request has ended. Ask again with a new one.')
    return partnerRow(conn, orgId, Number(o.clientId))
  })
  let list: any[]
  try {
    const r = await callPartner(t.address, `/3/footprints?productId=${encodeURIComponent(productId)}`, { headers: { authorization: `Bearer ${await signInTo(t)}` } })
    if (r.status !== 200 || !Array.isArray(r.json?.data)) throw new OutboundError(`The partner's system did not give a list of footprints (${r.status}).`)
    // A system that ignores the filter sends everything: only the product asked for is taken.
    list = r.json.data.filter((d: any) => Array.isArray(d?.productIds) && d.productIds.some((x: unknown) => String(x).toLowerCase() === productId.toLowerCase()))
  } catch (e) {
    if (e instanceof OutboundError) throw new BooksError(e.message)
    throw e
  }
  if (!list.length) return { found: 0 }
  const doc = list.length === 1 ? list[0] : { data: list }
  const reading = readPactFile(doc)
  if (!reading) throw new BooksError('The partner\'s system sent something that is not a PACT footprint.')
  const buf = Buffer.from(JSON.stringify(doc))
  await withOrg(orgId, (conn) => addReply(conn, orgId, requestId, reading, { name: `footprint-${requestId}.json`, buf }))
  return { found: list.length }
}
