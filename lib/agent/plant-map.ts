/**
 * The plant map (TREE-3's drawing, with the base agent): the names the company's own files print are read locally,
 * the agent proposes where each goes (names only reach the API: lib/agent/payload.ts), the grounding check keeps what
 * rests on the rows it was given, and a person accepts or rejects each proposal once and saves. The drawing shows the
 * plant from the accepted map, with every number from the engine.
 */
import Decimal from 'decimal.js'
import type { PoolConnection } from '@/lib/db'
import { withBooks } from '@/lib/ledger/books'
import { loadWorkspace } from '@/lib/workspace/sql'
import { runShares } from '@/lib/workspace/shares'
import { carryOf } from '@/lib/plant/carry'
import { plantModel } from '@/lib/plant/map'
import { siteAnswer } from '@/lib/workspace/site'
import type { SharesRun } from '@/lib/workspace/shares'
import { answerNames } from './answer'
import { AgentFailed, agentConfigured, costUsd } from './call'
import { drawPlant, type EngineShare, type EngineSite } from './drawing'
import { plantNames } from './names'
import { AGENT_MODEL, buildPayload } from './payload'
import { finishRun, keepProposals, lastAttempt, latestRun, MapError, saveDecisions, siteOf, startRun, type Decision } from './store'

type Conn = PoolConnection

/** The kinds of file whose lines print names the map uses (lib/agent/names.ts). */
const NAME_FILE_KINDS = ['work_centers', 'routing', 'work_center_time', 'production_orders', 'production_log', 'utility_bill', 'bom']

/** The names the company's settled files print, read locally. */
export async function namesOf(conn: Conn, orgId: number) {
  const { ws } = await loadWorkspace(conn, orgId, { lines: { kinds: NAME_FILE_KINDS } })
  return plantNames(ws.files)
}

/**
 * Each product's share of the site's energy from Stage 4's share run (S13: allocation_run_lines, the latest run of each
 * place for the workspace's year, as the workspace loads them), and the named remainder; null until a run exists.
 */
function shares(runs: SharesRun[] | undefined): EngineShare[] | null {
  if (!runs?.length) return null
  // F5: the spend placed at the site's rest is shared with the bills' rest in one cost key; a line's part of it is
  // named (overhead, not energy), so the energy flow draws only the bills.
  return runs.flatMap((r) => {
    const spend = new Decimal(r.spendCost ?? 0)
    const billsRest = new Decimal(r.billsCost).minus(r.carriedCost ?? 0)
    const share = spend.gt(0) && billsRest.plus(spend).gt(0) ? spend.div(billsRest.plus(spend)) : null
    return r.lines.map((l) => ({ product: l.name, cost: l.cost, kg: l.kg, year: r.year, reason: l.reason, overhead: share ? new Decimal(l.cost).times(share).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2) : '0.00' }))
  })
}

/** What the plant map screen shows: the site's figures from the engine, the latest run and its proposals, the drawing. */
export async function mapState(conn: Conn, orgId: number) {
  const site = await siteOf(conn, orgId)
  const { ws, meta } = await loadWorkspace(conn, orgId)
  const a = siteAnswer(ws)
  const engine: EngineSite = {
    name: ws.facility?.name ?? site.name,
    energyCost: a?.cost.energy ?? null,
    scope1Kg: a?.emissions.scope1Kg ?? null,
    scope2LocationKg: a?.emissions.scope2LocationKg ?? null,
    charges: (ws.site.charges ?? []).map((c) => ({ service: c.service, label: c.label, cost: c.cost, quantity: c.quantity, unit: c.unit, cell: c.cell })),
    // The same split Site shows under "What builds this number" (the emission run's own kg), when it is known.
    totalKg: a?.builds?.totalKg ?? null,
    streamKg: Object.fromEntries((a?.builds?.streams ?? []).map((x) => [x.name, x.kg])),
  }
  const latest = await latestRun(conn, orgId, site.facilityId)
  const attempt = await lastAttempt(conn, orgId, site.facilityId)
  const names = await namesOf(conn, orgId)
  const namesByKind: Record<string, number> = {}
  for (const n of names) namesByKind[n.kind] = (namesByKind[n.kind] ?? 0) + 1
  return {
    question: 'What does this plant look like, as its own files name it?',
    configured: agentConfigured(),
    namesReady: names.length,
    namesByKind,
    /** The newest attempt when it failed after the map's run (or with no map yet): said beside the map. */
    failed: attempt && attempt.status === 'failed' && (!latest || attempt.id > latest.run.id) ? { at: attempt.startedAt, why: attempt.failure } : null,
    /** A map with decisions saved is not redrawn by asking again (not built yet). */
    canAsk: !latest || latest.proposals.every((p) => p.status === 'draft'),
    run: latest ? { ...latest.run, costUsd: latest.run.tokensIn != null && latest.run.tokensOut != null ? costUsd(latest.run.tokensIn, latest.run.tokensOut).toFixed(4) : null } : null,
    proposals: latest?.proposals ?? [],
    drawing: drawPlant(latest?.proposals ?? [], engine, shares(ws.site.shares)),
    /** R2: the plant's own model, every place with its drivers, steps, products and figures, and the bills check. */
    plant: await plantModel(conn, orgId, ws, meta),
  }
}

/**
 * R2: after a place or a driver changes, the products' steps carry something else, so the shares run again with what
 * they now carry (a place whose shares did not change writes no run).
 */
export async function afterPlantEdit(conn: Conn, orgId: number, userId: number) {
  const { ws, meta } = await loadWorkspace(conn, orgId)
  await runShares(conn as any, orgId, userId, carryOf(ws.products, (p) => meta.products.get(p.id)?.itemId, new Date().toISOString().slice(0, 10), (p, id) => meta.products.get(p.id)?.items.get(id)?.itemId))
}

/** The Library as the driver check needs it (items by their id). */
export async function libraryOf(conn: Conn, orgId: number) {
  return (await loadWorkspace(conn, orgId)).ws.library
}

/** Ask the agent: read the names (local), send them (names only), check and keep its answer. Two short transactions. */
export async function propose(userId: number, orgId: number) {
  if (!agentConfigured()) throw new MapError('The agent is not set up on this server: its API key is missing')
  const prep = await withBooks(userId, orgId, async (conn) => {
    const site = await siteOf(conn, orgId)
    const [busy] = (await conn.query(`SELECT 1 AS busy FROM agent_runs WHERE org_id = ? AND facility_id = ? AND task = 'plant_map' AND status = 'running' AND started_at > now() - interval '10 minutes'`, [orgId, site.facilityId]))[0] as any[]
    if (busy) throw new MapError('The agent is already working on this plant: wait for it to finish')
    const latest = await latestRun(conn, orgId, site.facilityId)
    if (latest && latest.proposals.some((p) => p.status !== 'draft')) throw new MapError('This map has decisions saved. Asking the agent again would start the map over, and that is not built yet.')
    const names = await namesOf(conn, orgId)
    if (!names.length) throw new MapError("No names to map yet: drop the plant's files (work centres, routing, production orders, bills) on Records first, and answer what they ask")
    const { payload, key } = buildPayload(names)
    const runId = await startRun(conn, orgId, userId, site.facilityId, AGENT_MODEL, payload.names.length)
    return { runId, payload, key }
  })
  try {
    // One call, and one more about only the names its answer left out (lib/agent/answer.ts).
    const answer = await answerNames(prep.payload, prep.key)
    const g = answer.grounded
    await withBooks(userId, orgId, async (conn) => {
      await keepProposals(conn, orgId, prep.runId, answer.servedBy, g)
      await finishRun(conn, orgId, prep.runId, { status: 'done', servedBy: answer.servedBy, tokensIn: answer.tokensIn, tokensOut: answer.tokensOut, kept: g.placed.length + g.questions.length, dropped: g.dropped.length })
    })
    const nameOf = (id: string) => prep.payload.names.find((n) => n.id === id)!.name
    return { runId: prep.runId, dropped: g.dropped, resent: answer.resent.map(nameOf), stillLeftOut: g.leftOut.map(nameOf), retryFailed: answer.retryFailed }
  } catch (e) {
    const failed = e instanceof AgentFailed ? e : new AgentFailed('The answer could not be kept')
    await withBooks(userId, orgId, (conn) => finishRun(conn, orgId, prep.runId, { status: 'failed', servedBy: failed.servedBy, tokensIn: failed.tokensIn, tokensOut: failed.tokensOut, failure: failed.message }))
    if (!(e instanceof AgentFailed)) throw e
    throw new MapError(failed.message)
  }
}

export async function save(userId: number, orgId: number, runId: number, decisions: Decision[]) {
  return withBooks(userId, orgId, (conn) => saveDecisions(conn, orgId, userId, runId, decisions))
}
