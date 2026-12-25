/**
 * The expert's rows (migrate-307): a run, its suggestions with $ and kg in columns and the file rows each rests on, the
 * records it asks for, and a person's decisions. The only module that reads or writes them. Every function runs inside
 * the caller's org-scoped transaction (withBooks).
 */
import type { PoolConnection } from '@/lib/db'
import { addInitiative, addSaving } from '@/lib/projects/initiatives'
import { D } from '@/lib/forecast/changes'
import { insertId, MapError, rows, runRow, type RunRow } from '../store'
import type { Change } from './changes'
import { recordCode, type Ask } from './records'

type Conn = PoolConnection

/** What a run's model is called when no model was asked. Never the expert's answer, and the screen says so. */
export const ENGINE_ONLY = 'engine, no model'
export const RECORDED = 'recorded reply, not the expert'
export type RunKind = 'expert' | 'engine' | 'recorded'
export const runKind = (r: Pick<RunRow, 'model'>): RunKind => (r.model === ENGINE_ONLY ? 'engine' : r.model === RECORDED ? 'recorded' : 'expert')

export interface Suggestion {
  id: number
  kind: 'change' | 'record'
  code: string
  name: string
  why: string | null
  /** What is not known, or the record asked for. */
  question: string | null
  saves: string | null
  kg: string | null
  currency: string | null
  costOnce: string | null
  status: 'draft' | 'accepted' | 'rejected'
  decidedBy: string | null
  decidedAt: string | null
  reason: string | null
  initiativeId: number | null
  cites: Array<{ documentId: number; file: string; row: string }>
}

export async function keepSuggestions(conn: Conn, orgId: number, runId: number, model: string, currency: string, picks: Array<{ change: Change; why: string }>, asks: Array<{ ask: Ask; why: string }>): Promise<void> {
  for (const { change: c, why } of picks) {
    const id = await insertId(conn,
      `INSERT INTO agent_proposals (org_id, run_id, item_kind, printed_name, change_code, saves_per_year, kg_per_year, currency, question, why, model) VALUES (?, ?, 'change', ?, ?, ?, ?, ?, ?, ?, ?)`, 'proposal_id',
      [orgId, runId, c.words.slice(0, 255), c.code, c.saves, c.kg, c.saves == null ? null : currency, c.missing?.slice(0, 500) ?? null, why.slice(0, 500), model])
    for (const x of c.cites) await conn.query(`INSERT INTO agent_citations (org_id, proposal_id, document_id, row_ref) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`, [orgId, id, x.documentId, x.row.slice(0, 255)])
  }
  for (const { ask, why } of asks) {
    await insertId(conn, `INSERT INTO agent_proposals (org_id, run_id, item_kind, printed_name, change_code, question, why, model) VALUES (?, ?, 'record', ?, ?, ?, ?, ?)`, 'proposal_id',
      [orgId, runId, ask.record, recordCode(ask.code), ask.unlocks, why.slice(0, 500) || null, model])
  }
}

export async function lastExpertAttempt(conn: Conn, orgId: number, facilityId: number): Promise<RunRow | null> {
  const [r] = await rows(conn, `SELECT * FROM agent_runs WHERE org_id = ? AND facility_id = ? AND task = 'expert' ORDER BY run_id DESC LIMIT 1`, [orgId, facilityId])
  return r ? runRow(r) : null
}

/** The newest list that was worked out, with every suggestion and what it rests on. A failed run never hides it. */
export async function latestSuggestions(conn: Conn, orgId: number, facilityId: number, lock = false): Promise<{ run: RunRow; suggestions: Suggestion[] } | null> {
  const [r] = await rows(conn, `SELECT * FROM agent_runs WHERE org_id = ? AND facility_id = ? AND task = 'expert' AND status = 'done' ORDER BY run_id DESC LIMIT 1${lock ? ' FOR UPDATE' : ''}`, [orgId, facilityId])
  if (!r) return null
  const ps = await rows(conn,
    `SELECT p.proposal_id, p.item_kind, p.change_code, p.printed_name, p.why, p.question, p.saves_per_year::text AS saves, p.kg_per_year::text AS kg, p.cost_once::text AS cost, p.currency, p.status, p.decided_by, p.decided_at, p.reason, p.initiative_id, a.full_name
       FROM agent_proposals p LEFT JOIN account a ON a.id = p.decided_by WHERE p.org_id = ? AND p.run_id = ? ORDER BY p.proposal_id`, [orgId, Number(r.run_id)])
  const cites = await rows(conn,
    `SELECT c.proposal_id, c.document_id, c.row_ref, d.file_name FROM agent_citations c JOIN documents d ON d.document_id = c.document_id AND d.org_id = c.org_id
      JOIN agent_proposals p ON p.proposal_id = c.proposal_id AND p.org_id = c.org_id WHERE c.org_id = ? AND p.run_id = ? ORDER BY c.citation_id`, [orgId, Number(r.run_id)])
  return {
    run: runRow(r),
    suggestions: ps.map((p): Suggestion => ({
      id: Number(p.proposal_id), kind: p.item_kind, code: p.change_code, name: p.printed_name, why: p.why, question: p.question, saves: p.saves ?? null, kg: p.kg == null ? null : D(p.kg).toFixed(),
      currency: p.currency ?? null, costOnce: p.cost ?? null, status: p.status, decidedBy: p.full_name ?? (p.decided_by == null ? null : 'a person'), decidedAt: p.decided_at ? new Date(p.decided_at).toISOString() : null,
      reason: p.reason, initiativeId: p.initiative_id == null ? null : Number(p.initiative_id),
      cites: cites.filter((c) => Number(c.proposal_id) === Number(p.proposal_id)).map((c) => ({ documentId: Number(c.document_id), file: c.file_name ?? '', row: c.row_ref })),
    })),
  }
}

/** Every change turned down in any list, the newest first: they are left out of the next one, and the screen names them. */
export async function turnedDown(conn: Conn, orgId: number): Promise<Array<{ name: string; reason: string | null }>> {
  const r = await rows(conn, `SELECT printed_name, reason FROM agent_proposals WHERE org_id = ? AND item_kind = 'change' AND status = 'rejected' ORDER BY proposal_id DESC LIMIT 200`, [orgId])
  return r.map((x) => ({ name: x.printed_name, reason: x.reason }))
}

export async function decide(conn: Conn, orgId: number, userId: number, id: number, status: 'accepted' | 'rejected', reason: string | null, initiativeId: number | null = null): Promise<void> {
  await conn.query(`UPDATE agent_proposals SET status = ?, decided_by = ?, decided_at = now(), reason = ?, initiative_id = ? WHERE org_id = ? AND proposal_id = ? AND status = 'draft'`, [status, userId, reason?.slice(0, 500) || null, initiativeId, orgId, id])
}

/** An accepted change becomes a cut on Plan, Proposed: what it saves by resource with how each was worked, and no cost. */
export async function putOnPlan(conn: Conn, orgId: number, userId: number, facilityId: number, s: Suggestion, c: Change, basis: string): Promise<number> {
  if (c.saves == null || !c.lines.length) throw new MapError(`${s.name}: its $ a year is not known, so it cannot go on Plan yet. ${c.missing ?? ''}`.trim())
  const taken = new Set((await rows(conn, `SELECT lower(initiative_name) AS n FROM initiatives WHERE org_id = ?`, [orgId])).map((r) => String(r.n)))
  const base = s.name.slice(0, 190)
  let name = base
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} (${n})`
  const read = s.cites.map((x) => `${x.file} ${x.row}`).join('; ')
  const id = await addInitiative(conn as any, orgId, userId, {
    initiative_name: name, facility_id: facilityId, kind: 'improvement', currency: s.currency ?? undefined, source: basis.slice(0, 255),
    ...(c.kind === 'reuse' ? {} : { arc_code: Number(c.code) }), ...(read ? { description: read.slice(0, 500) } : {}),
  } as any)
  for (const l of c.lines) await addSaving(conn as any, orgId, userId, id, { kind: 'planned', resource: l.resource, quantity: l.quantity == null ? null : Number(l.quantity), unit: l.quantity == null ? null : l.unit, amount_per_year: l.saves, method: l.how.slice(0, 255) } as any)
  return id
}
