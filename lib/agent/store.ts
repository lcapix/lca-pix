/**
 * The base agent's rows (migrate-280, S15): a run, its proposals with their citations and the products each serves,
 * and the person's decisions. Saving writes the accepted places on cost_centers with their parent and place kind
 * (S10, migrate-249), in one transaction with the decisions. Every function runs inside the caller's org-scoped
 * transaction (withBooks), so row-level security holds.
 */
import type { PoolConnection } from '@/lib/db'
import { seedSite } from '@/lib/ledger/sites'
import type { Grounded } from './ground'
import type { Tier } from './payload'
import { PLACE_TIERS, rowWithin } from './payload'

type Conn = PoolConnection
export const rows = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => { const [r] = await conn.query(sql, params); return r as any[] }
/** An insert that answers its new id (written as a query, so the runner returns the row). */
export const insertId = async (conn: Conn, sql: string, key: string, params: unknown[]): Promise<number> => {
  const [r] = await rows(conn, `WITH x AS (${sql} RETURNING ${key}) SELECT ${key} FROM x`, params)
  return Number(r[key])
}

/** A person's mistake: said to them as it is (HTTP 400), nothing kept. */
export class MapError extends Error {
  constructor(message: string) { super(message); this.name = 'MapError' }
}

/** The company's site (its first facility; V2's own "Main site" if it has none yet). */
export async function siteOf(conn: Conn, orgId: number): Promise<{ facilityId: number; name: string }> {
  await seedSite(conn as any, orgId)
  const [f] = await rows(conn, `SELECT facility_id, facility_name FROM facilities WHERE org_id = ? ORDER BY facility_id LIMIT 1`, [orgId])
  return { facilityId: Number(f.facility_id), name: String(f.facility_name) }
}

/** Whose run it is: the plant map's, or the expert's (migrate-307, lib/agent/expert/store.ts). */
export type RunTask = 'plant_map' | 'expert'

export async function startRun(conn: Conn, orgId: number, userId: number, facilityId: number, model: string, namesSent: number, task: RunTask = 'plant_map'): Promise<number> {
  return insertId(conn, `INSERT INTO agent_runs (org_id, facility_id, task, model, started_by, names_sent) VALUES (?, ?, ?, ?, ?, ?)`, 'run_id', [orgId, facilityId, task, model, userId, namesSent])
}

export interface RunEnd { status: 'done' | 'failed'; servedBy: string | null; tokensIn: number; tokensOut: number; kept?: number; dropped?: number; failure?: string }
export async function finishRun(conn: Conn, orgId: number, runId: number, end: RunEnd): Promise<void> {
  await conn.query(
    `UPDATE agent_runs SET status = ?, finished_at = now(), served_by = ?, tokens_in = ?, tokens_out = ?, kept = ?, dropped = ?, failure = ? WHERE org_id = ? AND run_id = ?`,
    [end.status, end.servedBy, end.tokensIn, end.tokensOut, end.kept ?? null, end.dropped ?? null, end.failure?.slice(0, 500) ?? null, orgId, runId],
  )
}

/** Keep what the grounding check kept: one row a name, its citations, its parent and the products it serves. */
export async function keepProposals(conn: Conn, orgId: number, runId: number, model: string, g: Grounded): Promise<void> {
  const idOf = new Map<string, number>()
  const cite = async (proposalId: number, sightings: Grounded['placed'][number]['rows']) => {
    for (const s of sightings) {
      if (s.documentId == null) continue
      await conn.query(`INSERT INTO agent_citations (org_id, proposal_id, document_id, row_ref) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`, [orgId, proposalId, s.documentId, rowWithin(s).slice(0, 255)])
    }
  }
  for (const p of g.placed) {
    const id = await insertId(conn, `INSERT INTO agent_proposals (org_id, run_id, item_kind, printed_name, proposed_tier, why, model) VALUES (?, ?, ?, ?, ?, ?, ?)`, 'proposal_id',
      [orgId, runId, p.name.kind, p.name.name.slice(0, 255), p.tier, p.why.slice(0, 500) || null, model])
    idOf.set(p.id, id)
    await cite(id, p.rows)
  }
  for (const q of g.questions) {
    const id = await insertId(conn, `INSERT INTO agent_proposals (org_id, run_id, item_kind, printed_name, question, model) VALUES (?, ?, ?, ?, ?, ?)`, 'proposal_id',
      [orgId, runId, q.name.kind, q.name.name.slice(0, 255), q.question.slice(0, 500), model])
    idOf.set(q.id, id)
    await cite(id, q.rows)
  }
  for (const p of g.placed) {
    if (p.parent) await conn.query(`UPDATE agent_proposals SET parent_id = ? WHERE org_id = ? AND proposal_id = ?`, [idOf.get(p.parent), orgId, idOf.get(p.id)])
    for (const s of p.serves) await conn.query(`INSERT INTO agent_proposal_products (org_id, run_id, proposal_id, product_id) VALUES (?, ?, ?, ?)`, [orgId, runId, idOf.get(p.id), idOf.get(s)])
  }
}

export interface ProposalRow {
  id: number
  kind: string
  name: string
  tier: Tier | null
  parentId: number | null
  question: string | null
  why: string | null
  answeredTier: Tier | null
  answeredParentId: number | null
  status: 'draft' | 'accepted' | 'rejected'
  decidedBy: string | null
  decidedAt: string | null
  reason: string | null
  placeId: number | null
  serves: number[]
  cites: Array<{ documentId: number; file: string; row: string }>
}
export interface RunRow {
  id: number; model: string; servedBy: string | null; startedAt: string; finishedAt: string | null; namesSent: number
  tokensIn: number | null; tokensOut: number | null; kept: number | null; dropped: number | null; status: string; failure: string | null
}

export function runRow(r: any): RunRow {
  return {
    id: Number(r.run_id), model: r.model, servedBy: r.served_by, startedAt: new Date(r.started_at).toISOString(), finishedAt: r.finished_at ? new Date(r.finished_at).toISOString() : null,
    namesSent: Number(r.names_sent), tokensIn: r.tokens_in == null ? null : Number(r.tokens_in), tokensOut: r.tokens_out == null ? null : Number(r.tokens_out),
    kept: r.kept == null ? null : Number(r.kept), dropped: r.dropped == null ? null : Number(r.dropped), status: r.status, failure: r.failure,
  }
}

/** The newest attempt, whatever came of it (a failed one is reported beside the map). */
export async function lastAttempt(conn: Conn, orgId: number, facilityId: number): Promise<RunRow | null> {
  const [r] = await rows(conn, `SELECT * FROM agent_runs WHERE org_id = ? AND facility_id = ? AND task = 'plant_map' ORDER BY run_id DESC LIMIT 1`, [orgId, facilityId])
  return r ? runRow(r) : null
}

/**
 * The newest run that finished with an answer, with every proposal, what each cites and the products it serves: the
 * map. A failed run never hides it.
 */
export async function latestRun(conn: Conn, orgId: number, facilityId: number): Promise<{ run: RunRow; proposals: ProposalRow[] } | null> {
  const [r] = await rows(conn, `SELECT * FROM agent_runs WHERE org_id = ? AND facility_id = ? AND task = 'plant_map' AND status = 'done' ORDER BY run_id DESC LIMIT 1`, [orgId, facilityId])
  if (!r) return null
  const run = runRow(r)
  const ps = await rows(conn, `SELECT p.*, a.full_name AS decided_name FROM agent_proposals p LEFT JOIN account a ON a.id = p.decided_by WHERE p.org_id = ? AND p.run_id = ? ORDER BY p.proposal_id`, [orgId, run.id])
  const serves = await rows(conn, `SELECT proposal_id, product_id FROM agent_proposal_products WHERE org_id = ? AND run_id = ?`, [orgId, run.id])
  const cites = await rows(conn,
    `SELECT c.proposal_id, c.document_id, c.row_ref, d.file_name FROM agent_citations c JOIN documents d ON d.document_id = c.document_id AND d.org_id = c.org_id
      JOIN agent_proposals p ON p.proposal_id = c.proposal_id AND p.org_id = c.org_id WHERE c.org_id = ? AND p.run_id = ? ORDER BY c.citation_id`, [orgId, run.id])
  const proposals: ProposalRow[] = ps.map((p) => ({
    id: Number(p.proposal_id), kind: p.item_kind, name: p.printed_name, tier: p.proposed_tier, parentId: p.parent_id == null ? null : Number(p.parent_id),
    question: p.question, why: p.why, answeredTier: p.answered_tier, answeredParentId: p.answered_parent_id == null ? null : Number(p.answered_parent_id),
    status: p.status, decidedBy: p.decided_name ?? (p.decided_by == null ? null : 'a person'), decidedAt: p.decided_at ? new Date(p.decided_at).toISOString() : null,
    reason: p.reason, placeId: p.place_id == null ? null : Number(p.place_id),
    serves: serves.filter((s) => Number(s.proposal_id) === Number(p.proposal_id)).map((s) => Number(s.product_id)),
    cites: cites.filter((c) => Number(c.proposal_id) === Number(p.proposal_id)).map((c) => ({ documentId: Number(c.document_id), file: c.file_name ?? '', row: c.row_ref })),
  }))
  return { run, proposals }
}

/** One person's decision on one proposal; a question's answer names the tier and the parent (null: the site). */
export interface Decision {
  proposal: number
  accept: boolean
  reason?: string
  tier?: Tier
  parent?: number | null
}

const tierOf = (p: ProposalRow) => p.answeredTier ?? p.tier
const parentOf = (p: ProposalRow) => (p.answeredTier ? p.answeredParentId : p.parentId)
const RANK: Partial<Record<Tier, number>> = { line: 1, stage: 2, operation: 3, task: 4 }

/**
 * Save: the person's decisions on the latest run, each once (AG-2), and the places the accepted ones make: each line,
 * stage, operation and task becomes a place under its accepted parent (the site place when it has none). Refused, with
 * nothing kept, when a decision would leave the map broken (a place under one that is rejected or not decided).
 */
export async function saveDecisions(conn: Conn, orgId: number, userId: number, runId: number, decisions: Decision[]): Promise<{ accepted: number; rejected: number; places: number }> {
  const site = await siteOf(conn, orgId)
  const latest = await latestRun(conn, orgId, site.facilityId)
  if (!latest || latest.run.id !== runId) throw new MapError('These proposals are not the latest: open the plant map again to see the newest')
  const byId = new Map(latest.proposals.map((p) => [p.id, p]))
  const seen = new Set<number>()
  for (const d of decisions) {
    const p = byId.get(d.proposal)
    if (!p) throw new MapError('A decision names a proposal that is not on this map')
    if (seen.has(d.proposal)) throw new MapError(`${p.name} was decided twice in one save`)
    seen.add(d.proposal)
    if (p.status !== 'draft') throw new MapError(`${p.name} was ${p.status} already: a proposal is decided once`)
    if (d.accept && p.question && !d.tier) throw new MapError(`${p.name} is a question: say where it goes before accepting it`)
    if (d.tier && !p.question && (d.tier !== p.tier || (d.parent ?? null) !== p.parentId)) throw new MapError(`${p.name}: change a proposal by rejecting it; only a question takes an answer`)
    if (d.parent != null && !byId.has(d.parent)) throw new MapError(`${p.name}: the place chosen above it is not on this map`)
  }
  // The map after these decisions: every proposal with its status, tier and parent.
  const after = new Map(latest.proposals.map((p) => [p.id, { ...p }]))
  for (const d of decisions) {
    const p = after.get(d.proposal)!
    p.status = d.accept ? 'accepted' : 'rejected'
    if (p.question && d.tier) { p.answeredTier = d.tier; p.answeredParentId = d.parent ?? null }
  }
  for (const d of decisions) {
    const p = after.get(d.proposal)!
    if (p.status !== 'accepted') continue
    const parentId = parentOf(p)
    if (parentId == null) continue
    const parent = after.get(parentId)!
    const t = tierOf(p)!, pt = tierOf(parent)
    if (parent.status !== 'accepted') throw new MapError(`${p.name} sits under ${parent.name}, which is ${parent.status === 'rejected' ? 'rejected' : 'not accepted'}: accept ${parent.name} too, or reject ${p.name}`)
    if (!pt || !PLACE_TIERS.includes(pt) || (PLACE_TIERS.includes(t) && (RANK[pt] ?? 0) >= (RANK[t] ?? 0))) throw new MapError(`${p.name} cannot sit under ${parent.name}: a place sits under a place of a higher tier`)
  }
  for (const d of decisions) {
    const p = after.get(d.proposal)!
    await conn.query(
      `UPDATE agent_proposals SET status = ?, decided_by = ?, decided_at = now(), reason = ?, answered_tier = ?, answered_parent_id = ? WHERE org_id = ? AND proposal_id = ? AND status = 'draft'`,
      [p.status, userId, (d.reason ?? '').trim().slice(0, 500) || null, p.answeredTier, p.answeredParentId, orgId, p.id],
    )
  }
  // The places: parents before children, each matched to the site's place of that name or made.
  const [sitePlace] = await rows(conn, `SELECT cost_center_id FROM cost_centers WHERE org_id = ? AND facility_id = ? AND place_kind = 'site'`, [orgId, site.facilityId])
  if (!sitePlace) throw new MapError('The site has no place to put the map under yet')
  const placeOf = new Map<number, number>()
  for (const p of after.values()) if (p.placeId != null) placeOf.set(p.id, p.placeId)
  const taken = new Set<number>()
  const depth = (p: ProposalRow): number => { const parent = parentOf(p); return parent == null ? 0 : 1 + depth(after.get(parent)!) }
  const toPlace = [...after.values()].filter((p) => seen.has(p.id) && p.status === 'accepted' && PLACE_TIERS.includes(tierOf(p)!)).sort((a, b) => depth(a) - depth(b))
  for (const p of toPlace) {
    const parentId = parentOf(p)
    const parentPlace = parentId == null ? Number(sitePlace.cost_center_id) : placeOf.get(parentId)
    if (parentPlace == null) throw new MapError(`${p.name} sits under a place that has none yet`)
    const kind = tierOf(p)!
    const same = (await rows(conn, `SELECT cost_center_id FROM cost_centers WHERE org_id = ? AND facility_id = ? AND center_name = ? AND place_kind <> 'site' ORDER BY cost_center_id`, [orgId, site.facilityId, p.name.slice(0, 120)]))
      .map((r) => Number(r.cost_center_id)).filter((id) => !taken.has(id))
    let placeId: number
    if (same.length) {
      placeId = same[0]
      await conn.query(`UPDATE cost_centers SET parent_id = ?, place_kind = ?, updated_at = now() WHERE org_id = ? AND cost_center_id = ?`, [parentPlace, kind, orgId, placeId])
    } else {
      const base = `${{ line: 'LN', stage: 'ST', operation: 'OP', task: 'TK' }[kind as 'line']}-${p.name.toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 12) || 'X'}`
      let code = base, n = 2
      while ((await rows(conn, `SELECT 1 AS ok FROM cost_centers WHERE facility_id = ? AND code = ?`, [site.facilityId, code])).length) code = `${base}-${n++}`
      placeId = await insertId(conn, `INSERT INTO cost_centers (org_id, facility_id, code, center_name, center_kind, parent_id, place_kind) VALUES (?, ?, ?, ?, 'production', ?, ?)`, 'cost_center_id',
        [orgId, site.facilityId, code, p.name.slice(0, 120), parentPlace, kind])
    }
    taken.add(placeId)
    placeOf.set(p.id, placeId)
    await conn.query(`UPDATE agent_proposals SET place_id = ? WHERE org_id = ? AND proposal_id = ?`, [placeId, orgId, p.id])
  }
  return { accepted: decisions.filter((d) => d.accept).length, rejected: decisions.filter((d) => !d.accept).length, places: toPlace.length }
}
