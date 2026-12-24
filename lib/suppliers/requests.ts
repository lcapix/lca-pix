/**
 * Asking a supplier for a footprint (R10). The app makes a link; the person sends it themselves, nothing is emailed.
 *
 * The link: 32 random bytes, kept as SHA-256 only, for one request, with an end date, and it can be withdrawn. The page
 * it opens has no sign-in, so every link that does not work (never made, past its date, withdrawn, already settled)
 * gets the same answer, and the page is told only what a supplier needs. The answer is a proposal: a person here
 * accepts one figure of it before any product uses it.
 */
import { createHash, randomBytes } from 'node:crypto'
import Decimal from 'decimal.js'
import type { Conn } from '@/lib/ledger/books'
import { BooksError } from '@/lib/ledger/books'
import { withOrg } from '@/lib/org'
import { transaction } from '@/lib/db-helpers'
import { convertQuantity } from '@/lib/units'
import { currentFirst, isPiece } from '@/lib/model/engine'
import { companyFull, companyMaxBytes, sizeWords } from '@/lib/uploads/limits'
import { companyUsedBytes, UploadRefused } from '@/lib/uploads/room'
import { boughtItems } from '@/lib/workspace/products'
import { loadWorkspace, serveWorkspace, WorkspaceRollback } from '@/lib/workspace/sql'
import { calculate, type CalcInput, type CalcResult } from './calculator'
import { type Boundary, day, exact, knownUnit, type Reading, readSupplierFile } from './figures'

export const LINK_DAYS = [14, 30, 60, 90] as const
/** Answers one link takes: a supplier can put a mistake right, and cannot fill the company's room. */
export const ANSWERS_PER_LINK = 5
export const ANSWER_MAX_BYTES = 10 * 1024 * 1024
export const LINK_DEAD = 'This link does not work. It may have ended or been withdrawn. Ask the company that sent it for a new one.'

/** Every way a link can be of no use, answered alike. */
export class LinkDead extends Error {
  constructor() { super(LINK_DEAD); this.name = 'LinkDead' }
}
/** A supplier's own mistake, in a sentence for them. */
export class AnswerRefused extends Error {
  constructor(message: string, readonly status = 400) { super(message); this.name = 'AnswerRefused' }
}

const rows = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => (await conn.query(sql, params as any[]))[0] as any[]
export const sha256 = (v: string | Buffer) => createHash('sha256').update(v).digest('hex')
const write = async (conn: Conn, sql: string, params: unknown[]): Promise<{ insertId: number; affectedRows: number }> => (await conn.query(sql, params as any[]))[0] as any
const text = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)

// ── The company's side ───────────────────────────────────────────────────────

/** The items a supplier can be asked about: what the products buy, and the Library's own bought items. */
export async function askableItems(conn: Conn, orgId: number) {
  const { ws } = await loadWorkspace(conn, orgId)
  const bought = boughtItems(ws).map((i) => ({ id: i.id, name: i.name, products: i.products, factor: i.factor, price: i.price }))
  const seen = new Set(bought.map((i) => i.id))
  const library = Object.values(ws.library).filter((i) => !seen.has(i.id) && i.category !== 'made' && i.category !== 'labour' && i.category !== 'charge').map((i) => currentFirst(i, new Date().toISOString().slice(0, 10)))
    .map((i) => ({ id: i.id, name: i.name, products: [] as string[], factor: i.factors[0] ?? null, price: i.prices[0] ?? null }))
  return [...bought, ...library].map((i) => ({
    id: i.id, name: i.name, products: i.products, unit: i.factor?.perUnit ?? i.price?.perUnit ?? null,
    now: i.factor ? { value: i.factor.value, per: i.factor.perUnit, from: i.factor.source.label, supplier: i.factor.rule === 'supplier' } : null,
  }))
}

/** The products a footprint can be shared for. */
export async function shareableProducts(conn: Conn, orgId: number) {
  const { ws } = await loadWorkspace(conn, orgId)
  return ws.products.map((p) => ({ id: p.id, name: p.name }))
}

export interface AskInput { itemId?: unknown; supplier?: unknown; unit?: unknown; from?: unknown; to?: unknown; note?: unknown; days?: unknown }

export async function createRequest(conn: Conn, orgId: number, userId: number, o: AskInput): Promise<{ id: number; token: string }> {
  const item = (await askableItems(conn, orgId)).find((i) => i.id === String(o.itemId ?? ''))
  if (!item) throw new BooksError('Choose the item to ask about.')
  const supplier = text(o.supplier, 200)
  if (!supplier) throw new BooksError('Give the supplier\'s name.')
  const unit = knownUnit(String(o.unit ?? ''))
  if (!unit) throw new BooksError('Say what the figure should be per: a kilogram, a liter, a kilowatt hour or a piece.')
  const from = day(o.from), to = day(o.to)
  if (!from || !to) throw new BooksError('Give the first and last day of the period you ask about.')
  if (to < from) throw new BooksError('The last day of the period is before the first.')
  const days = Number(o.days ?? 30)
  if (!(LINK_DAYS as readonly number[]).includes(days)) throw new BooksError('Choose how long the link works: 14, 30, 60 or 90 days.')
  const [{ open }] = await rows(conn, `SELECT count(*)::int AS open FROM supplier_requests WHERE org_id = ? AND direction = 'asked' AND closed_at IS NULL AND withdrawn_at IS NULL AND expires_at > now()`, [orgId])
  if (Number(open) >= 1000) throw new BooksError('There are 1,000 open requests. Withdraw some before asking again.')
  const token = randomBytes(32).toString('base64url')
  const r = await write(conn, `INSERT INTO supplier_requests (org_id, direction, supplier_name, item_key, item_name, item_unit, period_start, period_end, note, token_hash, expires_at, created_by)
    VALUES (?, 'asked', ?, ?, ?, ?, ?, ?, ?, ?, now() + make_interval(days => ?::int), ?)`,
  [orgId, supplier, item.id, item.name.slice(0, 255), unit, from, to, text(o.note, 1000) || null, sha256(token), days, userId])
  return { id: r.insertId, token }
}

const REQUEST = `SELECT request_id, supplier_name, item_key, item_name, item_unit, period_start::text AS period_start, period_end::text AS period_end, note,
  created_at, expires_at, opened_at, answered_at, closed_at, withdrawn_at, (expires_at <= now()) AS past
  FROM supplier_requests WHERE org_id = ? AND direction = 'asked'`
const yes = (v: unknown) => v === true || Number(v) === 1
const state = (r: any) => (r.closed_at ? 'accepted' : r.withdrawn_at ? 'withdrawn' : r.answered_at ? 'answered' : yes(r.past) ? 'ended' : r.opened_at ? 'opened' : 'made')
const view = (r: any) => ({
  id: Number(r.request_id), supplier: r.supplier_name, itemId: r.item_key, item: r.item_name, unit: r.item_unit, from: r.period_start, to: r.period_end, note: r.note,
  made: r.created_at, ends: r.expires_at, opened: r.opened_at, answered: r.answered_at, state: state(r),
  linkWorks: !r.closed_at && !r.withdrawn_at && !yes(r.past),
})

export async function listRequests(conn: Conn, orgId: number) {
  return (await rows(conn, `${REQUEST} ORDER BY created_at DESC, request_id DESC LIMIT 1000`, [orgId])).map(view)
}

async function requestRow(conn: Conn, orgId: number, id: number, lock = false) {
  const [r] = await rows(conn, `${REQUEST} AND request_id = ?${lock ? ' FOR UPDATE' : ''}`, [orgId, id])
  return r ?? null
}

const num = (v: unknown) => (v == null ? null : new Decimal(String(v)).toFixed())
const REPLY = `SELECT reply_id, kind, file_name, file_sha256, size_bytes, figure_names, figure_values::text[] AS figure_values, figure_amounts::text[] AS figure_amounts, figure_units, figure_refs, questions,
  product_name, supplier_name, document_number, boundary, period_start::text AS period_start, period_end::text AS period_end, valid_from::text AS valid_from, valid_to::text AS valid_to, issued_on::text AS issued_on,
  geography, primary_share::text AS primary_share, calc_units::text AS calc_units, calc_kwh::text AS calc_kwh, calc_grid, calc_grid_factor::text AS calc_grid_factor, calc_grid_source, calc_fuel,
  calc_fuel_amount::text AS calc_fuel_amount, calc_fuel_unit, calc_fuel_factor::text AS calc_fuel_factor, calc_materials, calc_material_kg::text[] AS calc_material_kg, calc_material_factors::text[] AS calc_material_factors, calc_complete,
  created_at, decision, decided_at, decided_value::text AS decided_value, decided_amount::text AS decided_amount, decided_unit, decided_note
  FROM supplier_replies WHERE org_id = ? AND direction = 'received'`
const replyView = (r: any) => ({
  id: Number(r.reply_id), kind: r.kind, file: r.file_name, sha256: r.file_sha256, bytes: Number(r.size_bytes),
  figures: (r.figure_names as string[]).map((name, i) => ({ name, value: num(r.figure_values[i])!, amount: num(r.figure_amounts[i])!, unit: r.figure_units[i] as string, ref: r.figure_refs[i] as string })),
  questions: r.questions as string[], product: r.product_name, supplier: r.supplier_name, number: r.document_number, boundary: r.boundary as Boundary | null,
  from: r.period_start, to: r.period_end, validFrom: r.valid_from, validTo: r.valid_to, issued: r.issued_on, geography: r.geography, primaryShare: num(r.primary_share),
  calc: r.calc_units == null ? null : {
    units: num(r.calc_units), kwh: num(r.calc_kwh), grid: r.calc_grid, gridFactor: num(r.calc_grid_factor), gridSource: r.calc_grid_source, fuel: r.calc_fuel, fuelAmount: num(r.calc_fuel_amount),
    fuelUnit: r.calc_fuel_unit, fuelFactor: num(r.calc_fuel_factor), complete: yes(r.calc_complete),
    materials: ((r.calc_materials ?? []) as string[]).map((label, i) => ({ label, kg: num(r.calc_material_kg[i]), factor: num(r.calc_material_factors[i]) })),
  },
  at: r.created_at, decision: r.decision, decidedAt: r.decided_at, decided: r.decided_value == null ? null : { value: num(r.decided_value), amount: num(r.decided_amount), unit: r.decided_unit }, decidedNote: r.decided_note,
})

export async function requestDetail(conn: Conn, orgId: number, id: number) {
  const r = await requestRow(conn, orgId, id)
  if (!r) return null
  const replies = (await rows(conn, `${REPLY} AND request_id = ? ORDER BY created_at DESC, reply_id DESC`, [orgId, id])).map(replyView)
  return { request: view(r), replies }
}

/** The file as the supplier sent it. */
export async function replyFile(conn: Conn, orgId: number, replyId: number): Promise<{ name: string; bytes: Buffer } | null> {
  const [r] = await rows(conn, `SELECT file_name, file_bytes FROM supplier_replies WHERE org_id = ? AND reply_id = ? AND direction = 'received' AND file_bytes IS NOT NULL`, [orgId, replyId])
  return r ? { name: String(r.file_name ?? 'answer'), bytes: Buffer.from(r.file_bytes) } : null
}

export async function withdrawRequest(conn: Conn, orgId: number, id: number): Promise<void> {
  const r = await requestRow(conn, orgId, id, true)
  if (!r) throw new BooksError('That request is not in these books.')
  if (r.closed_at) throw new BooksError('An answer to this request was accepted, so its link has ended already.')
  if (!r.withdrawn_at) await rows(conn, `UPDATE supplier_requests SET withdrawn_at = now() WHERE org_id = ? AND request_id = ?`, [orgId, id])
}

/** A new link for the same request; the old one stops working at once (the app never keeps a link it could show again). */
export async function renewLink(conn: Conn, orgId: number, id: number, days: number): Promise<{ id: number; token: string }> {
  if (!(LINK_DAYS as readonly number[]).includes(days)) throw new BooksError('Choose how long the link works: 14, 30, 60 or 90 days.')
  const r = await requestRow(conn, orgId, id, true)
  if (!r) throw new BooksError('That request is not in these books.')
  if (r.closed_at || r.withdrawn_at) throw new BooksError('This request has ended. Ask the supplier again with a new one.')
  const token = randomBytes(32).toString('base64url')
  await rows(conn, `UPDATE supplier_requests SET token_hash = ?, expires_at = now() + make_interval(days => ?::int) WHERE org_id = ? AND request_id = ?`, [sha256(token), days, orgId, id])
  return { id, token }
}

export interface AcceptInput {
  /** One of the answer's figures, by its place in the list; or a figure the person typed from the file. */
  figure?: unknown; value?: unknown; amount?: unknown; unit?: unknown
  boundary?: unknown; year?: unknown; geography?: unknown
}

/**
 * Accept one figure of an answer: it becomes the item's supplier factor, in new versions of the products that use it,
 * in the same transaction. Refused, with why: a figure that is not cradle to gate, a unit that does not convert to the
 * one asked for, a calculator answer that leaves something out.
 */
export async function acceptReply(conn: Conn, orgId: number, userId: number, replyId: number, o: AcceptInput) {
  const [found] = await rows(conn, `${REPLY} AND reply_id = ?`, [orgId, replyId])
  const [link] = await rows(conn, `SELECT request_id FROM supplier_replies WHERE org_id = ? AND reply_id = ?`, [orgId, replyId])
  if (!found || !link) throw new BooksError('That answer is not in these books.')
  const req = await requestRow(conn, orgId, Number(link.request_id), true)
  // Read again under the lock: two people may decide at once.
  const reply = replyView((await rows(conn, `${REPLY} AND reply_id = ?`, [orgId, replyId]))[0])
  if (reply.decision) throw new BooksError(`This answer was ${reply.decision} already.`)
  if (req.closed_at) throw new BooksError('Another answer to this request was accepted already.')
  if (req.withdrawn_at) throw new BooksError('This request was withdrawn. Ask the supplier again to use a new answer.')

  const typed = o.figure == null || o.figure === ''
  let value: Decimal | null, amount: Decimal | null, unit: string | null
  if (typed) {
    if (reply.kind === 'calculator') throw new BooksError('The calculator worked this figure out: accept it as it is, or decline it.')
    value = exact(o.value); amount = exact(o.amount ?? '1'); unit = knownUnit(String(o.unit ?? ''))
    if (!value || !amount || !unit) throw new BooksError('Give the figure in kilograms of CO2e, and what it is per, as the file prints them.')
  } else {
    const f = Number.isInteger(Number(o.figure)) ? reply.figures[Number(o.figure)] : undefined
    if (!f) throw new BooksError('Choose one of the figures in the answer.')
    value = new Decimal(f.value); amount = new Decimal(f.amount); unit = f.unit
  }
  if (value.lte(0) || amount.lte(0)) throw new BooksError('A figure used for an item is more than zero.')
  // The stages read with a figure are the file's word; a typed figure's are said by the person who read it off the page.
  const boundary = (typed ? null : reply.boundary) ?? String(o.boundary ?? '')
  if (boundary === 'partial') throw new BooksError('This figure leaves out materials or fuels the supplier did not list, so it cannot stand for the whole item. Ask for the rest, or decline it.')
  if (boundary === 'cradle-to-grave') throw new BooksError('This figure counts use and disposal too, so your products would count them twice. Ask the supplier for a cradle-to-gate figure.')
  if (boundary !== 'cradle-to-gate') throw new BooksError('Say which stages the figure covers. Only a cradle-to-gate figure can be used for an item you buy.')
  const asked = String(req.item_unit)
  if (!(isPiece(unit) && isPiece(asked)) && !convertQuantity(1, unit, asked))
    throw new BooksError(`The figure is per ${unit} and you asked per ${asked}. One does not convert to the other, so ask the supplier for the figure per ${asked}.`)
  const year = String(o.year ?? '').trim(), geography = text(o.geography, 60)

  const perOne = value.div(amount)
  const source = [String(req.supplier_name), reply.kind === 'calculator' ? 'answer worked out from its bills and materials' : reply.file, reply.number].filter(Boolean).join(', ').slice(0, 180)
  const res = await serveWorkspace(conn, orgId, userId, {
    method: 'POST', path: ['library', 'cited-factor'],
    body: { itemId: req.item_key, value: perOne.toFixed(), perUnit: unit, source, year, geography, kind: 'primary' }, query: {},
  } as any)
  if (res.status >= 400) throw new WorkspaceRollback(res)
  await rows(conn, `UPDATE supplier_replies SET decision = 'accepted', decided_at = now(), decided_by = ?, decided_value = ?, decided_amount = ?, decided_unit = ?, boundary = ?, decided_note = ? WHERE org_id = ? AND reply_id = ?`,
    [userId, value.toFixed(), amount.toFixed(), unit, boundary, typed ? 'Typed from the file by the person who accepted it' : null, orgId, replyId])
  await rows(conn, `UPDATE supplier_requests SET closed_at = now() WHERE org_id = ? AND request_id = ?`, [orgId, Number(link.request_id)])
  return { products: (res.json as any)?.products ?? [] }
}

export async function declineReply(conn: Conn, orgId: number, userId: number, replyId: number, note: unknown): Promise<void> {
  const [r] = await rows(conn, `SELECT request_id FROM supplier_replies WHERE org_id = ? AND reply_id = ? AND direction = 'received'`, [orgId, replyId])
  if (!r) throw new BooksError('That answer is not in these books.')
  await requestRow(conn, orgId, Number(r.request_id), true)
  const done = await write(conn, `UPDATE supplier_replies SET decision = 'declined', decided_at = now(), decided_by = ?, decided_note = ? WHERE org_id = ? AND reply_id = ? AND decision IS NULL`, [userId, text(note, 500) || null, orgId, replyId])
  if (!done.affectedRows) throw new BooksError('This answer was settled already.')
  // With no other answer waiting, the request is open again: the supplier can send another by the same link.
  await rows(conn, `UPDATE supplier_requests SET answered_at = NULL WHERE org_id = ? AND request_id = ? AND NOT EXISTS (SELECT 1 FROM supplier_replies p WHERE p.org_id = supplier_requests.org_id AND p.request_id = supplier_requests.request_id AND p.decision IS NULL)`, [orgId, Number(r.request_id)])
}

// ── The supplier's side: no sign-in, only the link ───────────────────────────

const TOKEN = /^[A-Za-z0-9_-]{43}$/

/** Which company and request a link is for. The read policy on supplier_requests shows the one row with this hash. */
async function findLink(token: unknown): Promise<{ orgId: number; id: number; hash: string }> {
  if (typeof token !== 'string' || !TOKEN.test(token)) throw new LinkDead()
  const hash = sha256(token)
  const r = await transaction(async (conn) => {
    await conn.query(`SELECT set_config('app.link_hash', ?, true)`, [hash])
    return (await rows(conn, `SELECT org_id, request_id FROM supplier_requests WHERE token_hash = ?`, [hash]))[0]
  })
  if (!r) throw new LinkDead()
  return { orgId: Number(r.org_id), id: Number(r.request_id), hash }
}

/** The request behind a link, locked, or LinkDead for any reason. */
async function liveRequest(conn: Conn, l: { orgId: number; id: number; hash: string }) {
  const [r] = await rows(conn, `SELECT q.*, q.period_start::text AS from_day, q.period_end::text AS to_day, o.org_name
      FROM supplier_requests q JOIN organizations o ON o.org_id = q.org_id
     WHERE q.org_id = ? AND q.request_id = ? AND q.token_hash = ? AND q.direction = 'asked' AND q.closed_at IS NULL AND q.withdrawn_at IS NULL AND q.expires_at > now() FOR UPDATE OF q`, [l.orgId, l.id, l.hash])
  if (!r) throw new LinkDead()
  return r
}

const answerCount = async (conn: Conn, orgId: number, id: number) => Number((await rows(conn, `SELECT count(*)::int AS n FROM supplier_replies WHERE org_id = ? AND request_id = ?`, [orgId, id]))[0].n)

/** What the supplier's page shows: who asks, for what, for when. Nothing else of the company's. */
export async function openLink(token: unknown) {
  const l = await findLink(token)
  return withOrg(l.orgId, async (conn) => {
    const r = await liveRequest(conn, l)
    if (!r.opened_at) await rows(conn, `UPDATE supplier_requests SET opened_at = now() WHERE org_id = ? AND request_id = ?`, [l.orgId, l.id])
    const sent = await rows(conn, `SELECT kind, file_name, created_at, decision FROM supplier_replies WHERE org_id = ? AND request_id = ? ORDER BY created_at DESC, reply_id DESC LIMIT 1`, [l.orgId, l.id])
    return {
      company: String(r.org_name), supplier: String(r.supplier_name), item: String(r.item_name), unit: String(r.item_unit), from: r.from_day as string, to: r.to_day as string,
      note: (r.note as string | null) ?? null, ends: r.expires_at,
      left: Math.max(0, ANSWERS_PER_LINK - await answerCount(conn, l.orgId, l.id)),
      last: sent[0] ? { kind: sent[0].kind as string, file: (sent[0].file_name as string | null) ?? null, at: sent[0].created_at, declined: sent[0].decision === 'declined' } : null,
    }
  })
}

async function room(conn: Conn, orgId: number, size: number): Promise<void> {
  // The same lock as every kept file (lib/uploads/room.ts), so two answers at once take turns.
  await conn.query(`SELECT pg_advisory_xact_lock(7237, ?)`, [orgId])
  const [{ used }] = await rows(conn, `SELECT COALESCE(SUM(size_bytes), 0)::bigint AS used FROM supplier_replies WHERE org_id = ?`, [orgId])
  const all = Number(used) + await companyUsedBytes(conn, orgId), max = companyMaxBytes()
  if (all + size > max) throw new UploadRefused(companyFull('the answer', size, all, max))
}

async function keep(conn: Conn, l: { orgId: number; id: number }, a: { reading: Omit<Reading, 'kind'> & { kind: Reading['kind'] | 'calculator' }; file?: { name: string; buf: Buffer }; calc?: CalcResult }): Promise<number> {
  if (await answerCount(conn, l.orgId, l.id) >= ANSWERS_PER_LINK) throw new AnswerRefused(`This link has taken ${ANSWERS_PER_LINK} answers, which is all it takes. Ask the company for a new one.`, 409)
  const g = a.reading, c = a.calc
  const r = await write(conn, `INSERT INTO supplier_replies (org_id, direction, request_id, kind, file_name, file_sha256, file_bytes, size_bytes, figure_names, figure_values, figure_amounts, figure_units, figure_refs, questions,
      product_name, supplier_name, document_number, boundary, period_start, period_end, valid_from, valid_to, issued_on, geography, primary_share,
      calc_units, calc_kwh, calc_grid, calc_grid_factor, calc_grid_source, calc_fuel, calc_fuel_amount, calc_fuel_unit, calc_fuel_factor, calc_materials, calc_material_kg, calc_material_factors, calc_complete)
    VALUES (?, 'received', ?, ?, ?, ?, ?, ?, ?::text[], ?::numeric[], ?::numeric[], ?::text[], ?::text[], ?::text[], ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::text[], ?::numeric[], ?::numeric[], ?::int::boolean)`,
  [l.orgId, l.id, g.kind, a.file?.name ?? null, a.file ? sha256(a.file.buf) : null, a.file?.buf ?? null, a.file?.buf.length ?? 0,
    pg(g.figures.map((f) => f.name)), pg(g.figures.map((f) => f.value)), pg(g.figures.map((f) => f.amount)), pg(g.figures.map((f) => f.unit)), pg(g.figures.map((f) => f.ref)), pg(g.questions),
    g.product, g.supplier, g.number, g.boundary, g.periodStart, g.periodEnd, g.validFrom, g.validTo, g.issued, g.geography, g.primaryShare,
    c?.units ?? null, c?.kwh ?? null, c?.grid ?? null, c?.gridFactor ?? null, c?.gridSource ?? null, c?.fuel ?? null, c?.fuelAmount ?? null, c?.fuelUnit ?? null, c?.fuelFactor ?? null,
    c ? pg(c.materials.map((m) => m.label)) : null, c ? pg(c.materials.map((m) => m.kg)) : null, c ? pg(c.materials.map((m) => m.factor)) : null, c?.complete ?? null])
  await rows(conn, `UPDATE supplier_requests SET answered_at = now(), opened_at = COALESCE(opened_at, now()) WHERE org_id = ? AND request_id = ?`, [l.orgId, l.id])
  return r.insertId
}
/** An answer the company fetched itself from a partner's system: kept like one that came by the link. */
export async function addReply(conn: Conn, orgId: number, requestId: number, reading: Reading, file: { name: string; buf: Buffer }): Promise<number> {
  const r = await requestRow(conn, orgId, requestId, true)
  if (!r || r.closed_at || r.withdrawn_at) throw new BooksError('This request has ended. Ask again with a new one.')
  await room(conn, orgId, file.buf.length)
  return keep(conn, { orgId, id: requestId }, { reading, file })
}
/** A list as a Postgres array literal: every element quoted, so no text in a file can end it. */
const pg = (list: string[]) => `{${list.map((v) => `"${v.replace(/\u0000/g, '').replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')}}`

/** What the supplier's page says back: what was read, never the company's own data. */
const receipt = (g: { figures: Reading['figures']; questions: string[] }) => ({ figures: g.figures.map((f) => ({ name: f.name, value: f.value, amount: f.amount, unit: f.unit })), questions: g.questions })

export async function answerWithFile(token: unknown, file: { name: string; buf: Buffer }) {
  const l = await findLink(token)
  if (!file.buf.length) throw new AnswerRefused('The file is empty.')
  if (file.buf.length > ANSWER_MAX_BYTES) throw new AnswerRefused(`The file is larger than ${sizeWords(ANSWER_MAX_BYTES)}. Send a smaller copy.`, 413)
  // The link is checked before the file is read (reading is the slow part), and again when the answer is kept.
  await withOrg(l.orgId, async (conn) => { await liveRequest(conn, l); if (await answerCount(conn, l.orgId, l.id) >= ANSWERS_PER_LINK) throw new AnswerRefused(`This link has taken ${ANSWERS_PER_LINK} answers, which is all it takes. Ask the company for a new one.`, 409) })
  const name = text(file.name.split(/[\\/]/).pop(), 200) || 'answer'
  const reading = await readSupplierFile(file.buf, name)
  await withOrg(l.orgId, async (conn) => { await liveRequest(conn, l); await room(conn, l.orgId, file.buf.length); await keep(conn, l, { reading, file: { name, buf: file.buf } }) })
  return receipt(reading)
}

export async function answerWithCalculator(token: unknown, input: CalcInput) {
  const l = await findLink(token)
  return withOrg(l.orgId, async (conn) => {
    const r = await liveRequest(conn, l)
    const calc = await calculate(input, async (id) => {
      const [f] = await rows(conn, `SELECT i.value::text AS value FROM lci_datasets d JOIN lci_dataset_impacts i ON i.dataset_id = d.dataset_id AND i.method = 'IPCC AR6' AND i.category = 'gwp' WHERE d.dataset_id = ? AND d.unit = 'kg'`, [id])
      return f ? String(f.value) : null
    })
    const figures = [{ name: 'Worked out from energy and materials', value: calc.perUnit, amount: '1', unit: String(r.item_unit), ref: 'the short calculator' }]
    const questions = calc.complete ? [] : ['The supplier says not every fuel and material is listed, or listed no material, so the figure is only part of the footprint.']
    await keep(conn, l, { calc, reading: {
      kind: 'calculator', figures, questions, product: String(r.item_name).slice(0, 255), supplier: String(r.supplier_name), number: null, boundary: calc.complete ? 'cradle-to-gate' : 'partial',
      periodStart: r.from_day, periodEnd: r.to_day, validFrom: null, validTo: null, issued: null, geography: calc.grid && calc.grid !== 'other' ? 'US' : null, primaryShare: null,
    } })
    return { ...receipt({ figures, questions }), lines: calc.lines, total: calc.totalKg, units: calc.units }
  })
}
