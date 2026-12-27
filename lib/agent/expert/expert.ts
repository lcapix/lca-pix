/**
 * Suggestions on Plan (V2 sprint T7): "What should we change next?" The engine lists possible changes with $ and kg from
 * the plant's own bills; the expert, when a key is set, picks from that list and says why; a person accepts or rejects
 * each and saves; an accepted one joins Plan as Proposed. With no key nothing is sent, and the engine's own list, ranked
 * by what past plants of the trade were told, is shown as what it is.
 */
import { createHash } from 'node:crypto'
import type { PoolConnection } from '@/lib/db'
import { withBooks } from '@/lib/ledger/books'
import { WorkspaceConflict } from '@/lib/workspace/sql'
import { AgentFailed, agentConfigured, costUsd } from '../call'
import { AGENT_MODEL } from '../payload'
import { finishRun, MapError, rows, siteOf, startRun } from '../store'
import { askExpert, type Ask as AskModel } from './ask'
import { possibleChanges, topTen, type Change } from './changes'
import { chemical } from './chemicals'
import type { PlantFacts } from './facts'
import { groupOf } from './groups'
import { loadFacts } from './load'
import { PAST } from './past'
import { buildPayload, SYSTEM, type ExpertPayload } from './payload'
import { recordsToAsk, type Ask } from './records'
import { decide, ENGINE_ONLY, keepSuggestions, lastExpertAttempt, latestSuggestions, putOnPlan, RECORDED, runKind, turnedDown, type Suggestion } from './store'

type Conn = PoolConnection
export const PAST_SAID = 'past DOE plants (Industrial Training and Assessment Centers database, FY2010 to FY2021)'

/**
 * The AI expert is off unless EXPERT_AI=on, key or no key: on 200 past plants it picked less well than the engine's own list
 * (docs/testing/v2-sprint/T7.md). The engine's list never depends on it.
 */
export const expertOn = () => process.env.EXPERT_AI === 'on'

const stampOf = (p: ExpertPayload) => createHash('sha256').update(JSON.stringify(p)).digest('hex')
/** Every change the engine can work, decided or not, by its code: what a stored suggestion is checked against. */
const allByCode = (f: PlantFacts) => new Map(possibleChanges({ ...f, inPlan: [], turnedDown: [] }, PAST.changes.length).map((c) => [c.code, c]))
const same = (s: Suggestion, c: Change | undefined) => !!c && (c.saves ?? null) === (s.saves ?? null) && (c.kg == null ? s.kg == null : s.kg != null && Number(c.kg) === Number(s.kg))

/** What is kept back, with the names themselves, for the person's own screen only. */
async function leftOut(conn: Conn, orgId: number, f: PlantFacts) {
  const names = async (sql: string) => (await rows(conn, sql, [orgId])).map((r) => String(r.n)).filter(Boolean)
  const groups: Array<{ what: string; names: string[] }> = [
    { what: 'Your company and sites', names: await names(`SELECT org_name AS n FROM organizations WHERE org_id = ?`).then(async (a) => [...a, ...(await names(`SELECT facility_name AS n FROM facilities WHERE org_id = ? ORDER BY 1`))]) },
    { what: 'Suppliers', names: await names(`SELECT vendor_name AS n FROM vendors WHERE org_id = ? ORDER BY 1`) },
    { what: 'Customers', names: await names(`SELECT customer_name AS n FROM customers WHERE org_id = ? ORDER BY 1`) },
    { what: 'Products and parts', names: await names(`SELECT item_name AS n FROM stock_items WHERE org_id = ? AND NOT library AND item_key IS NOT NULL ORDER BY 1 LIMIT 500`) },
    { what: 'Files', names: await names(`SELECT file_name AS n FROM documents WHERE org_id = ? AND file_name IS NOT NULL ORDER BY 1`) },
    { what: 'Wastes, as your manifests name them', names: f.thrownAway.map((t) => t.key) },
  ]
  return {
    groups: groups.filter((g) => g.names.length).map((g) => ({ what: g.what, count: g.names.length, some: g.names.slice(0, 5) })),
    never: 'Also left out: every person\'s name, note, address, account and meter number, step and machine name, your state and grid region, and the dates and year.',
  }
}

/** The request in words, from the request itself, so it cannot say less than what goes. */
function goes(p: ExpertPayload) {
  const n = (x: string | null, unit = '') => (x == null ? 'not known' : `${Number(x).toLocaleString('en-US')}${unit}`)
  const cost = (x: string | null) => (x == null ? 'cost not known' : `cost ${p.plant.money_in === 'USD' ? '$' : `${p.plant.money_in} `}${Number(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)
  return [
    p.plant.trade ? `Your trade: ${p.plant.trade} (${p.plant.trade_code})` : 'That your trade is not known',
    ...p.energy.map((e) => `${e.what[0].toUpperCase()}${e.what.slice(1)}: ${n(e.used, ` ${e.unit ?? ''}`)}, ${cost(e.cost)}, ${e.share_of_energy_cost ?? 'share not known'} of the energy cost, ${n(e.kg_co2e, ' kg CO2e')}, bills for ${e.bill_days} days${e.demand_cost ? `, demand ${cost(e.demand_cost)}` : ''}`),
    ...p.steps.map((s) => `A step of ${s.kind}: ${n(s.hours, ' hours')}, ${n(s.kwh, ' kWh')}`),
    ...p.chemicals.map((c) => `${c.what[0].toUpperCase()}${c.what.slice(1)} ${c.flow}: ${n(c.kg, ' kg')}, ${cost(c.cost)}, ${n(c.kg_co2e, ' kg CO2e')}`),
    `The engine's list of ${p.changes.length} possible changes, with its $ and kg where they could be worked`,
    `${p.missing_records.length ? `The ${p.missing_records.length} ${p.missing_records.length === 1 ? 'kind' : 'kinds'} of record missing` : 'That no record is missing'}, and which kinds you have`,
  ]
}

const engineWhy = (c: Change) =>
  c.kind === 'reuse' ? 'Your records show this chemical is thrown away. Used again, less is sent away and less is bought.'
    : c.told ? `Told to ${c.told.plants.toLocaleString('en-US')} of ${c.told.of.toLocaleString('en-US')} past plants${c.told.trade ? ' in your trade' : ''}.` : 'On the engine\'s list.'

/** The records that would firm a reuse up, by name; an energy change's own words say it (changes.ts). */
const firmWords = (c: Change, f: PlantFacts) => (c.reuse ? recordsToAsk(f).filter((a) => c.reuse!.wants.includes(a.code)).map((a) => a.record) : [])

/** A source's long decimals cut to two places for a person to read; the figures worked from it keep them all. */
const short = (t: string) => t.replace(/(\$?)(\d+\.\d{5,})/g, (_, d, x) => `${d}${Number(x).toFixed(2)}`)

/** A stored suggestion with what the engine knows of it now: how it was worked, how sure, and whether it still holds. */
function card(s: Suggestion, c: Change | undefined, f: PlantFacts) {
  const live = s.status !== 'draft' || same(s, c)
  return {
    ...s, live,
    engine: c ? {
      kind: c.kind, about: groupOf(c.code), firmWords: firmWords(c, f), lines: c.lines, savesFrom: c.savesFrom, savesTo: c.savesTo, told: c.told, payback: c.payback, howSure: c.howSure, firmUp: c.firmUp,
      ...(c.reuse ? { reuse: { ...c.reuse, cites: undefined, basis: c.reuse.basis.map(short), chemical: chemical(f.thrownAway.find((t) => `reuse:${t.key}` === c.code)!.chemical).words } } : {}),
    } : null,
  }
}

export async function expertState(conn: Conn, orgId: number) {
  const site = await siteOf(conn, orgId)
  const { facts } = await loadFacts(conn, orgId)
  const list = possibleChanges(facts), asks = recordsToAsk(facts), payload = buildPayload(facts, list, asks)
  const latest = await latestSuggestions(conn, orgId, site.facilityId), attempt = await lastExpertAttempt(conn, orgId, site.facilityId)
  const byCode = allByCode(facts), missing = new Map(asks.map((a) => [`record:${a.code}`, a]))
  const kind = latest ? runKind(latest.run) : null
  return {
    question: 'What should we change next?',
    configured: agentConfigured() && expertOn(),
    /** There is a key, and the expert is switched off on purpose. */
    off: agentConfigured() && !expertOn(),
    year: facts.year, currency: facts.currency,
    /** Whether there is anything to work from: with no energy bill and no chemical waste there is nothing to suggest. */
    ready: facts.energy.length > 0 || facts.thrownAway.length > 0,
    worked: list.filter((c) => c.saves != null).length,
    past: { said: PAST_SAID, url: PAST.url, plants: PAST.plants },
    preview: { stamp: stampOf(payload), goes: goes(payload), leftOut: await leftOut(conn, orgId, facts), exact: { instructions: SYSTEM, sent: payload } },
    failed: attempt && attempt.status === 'failed' && (!latest || attempt.id > latest.run.id) ? { at: attempt.startedAt, why: attempt.failure } : null,
    run: latest ? { id: latest.run.id, kind, at: latest.run.startedAt, servedBy: kind === 'expert' ? latest.run.servedBy : null, tokensIn: latest.run.tokensIn, tokensOut: latest.run.tokensOut, costUsd: kind === 'expert' && latest.run.tokensIn != null ? costUsd(latest.run.tokensIn, latest.run.tokensOut ?? 0).toFixed(4) : null } : null,
    suggestions: (latest?.suggestions ?? []).filter((s) => s.kind === 'change').map((s) => card(s, byCode.get(s.code), facts)),
    /** A record asked for that has arrived is not asked again: the next Save or new list closes its row. */
    records: (latest?.suggestions ?? []).filter((s) => s.kind === 'record').map((s) => ({ ...s, arrived: s.status === 'draft' && !missing.has(s.code), where: missing.get(s.code)?.where ?? null })),
    missing: asks,
    turnedDown: await turnedDown(conn, orgId),
  }
}

/** Record rows of any list whose record has arrived since: closed, by the person whose Save or new list found it. */
async function closeArrived(conn: Conn, orgId: number, userId: number, facts: PlantFacts) {
  const missing = new Set(recordsToAsk(facts).map((a) => `record:${a.code}`))
  for (const r of await rows(conn, `SELECT proposal_id, change_code FROM agent_proposals WHERE org_id = ? AND item_kind = 'record' AND status = 'draft'`, [orgId])) {
    if (!missing.has(String(r.change_code))) await decide(conn, orgId, userId, Number(r.proposal_id), 'accepted', 'The record is in.')
  }
}

const NOTHING = 'Nothing to work from yet: drop a year of energy bills on Records first.'
async function begin(conn: Conn, orgId: number, userId: number, model: string) {
  const site = await siteOf(conn, orgId)
  const [busy] = await rows(conn, `SELECT 1 AS busy FROM agent_runs WHERE org_id = ? AND facility_id = ? AND task = 'expert' AND status = 'running' AND started_at > now() - interval '10 minutes'`, [orgId, site.facilityId])
  if (busy) throw new MapError('A list is already being worked out: wait for it to finish.')
  const { facts } = await loadFacts(conn, orgId)
  if (!facts.energy.length && !facts.thrownAway.length) throw new MapError(NOTHING)
  await closeArrived(conn, orgId, userId, facts)
  const list = possibleChanges(facts), asks = recordsToAsk(facts)
  return { facts, list, asks, runId: await startRun(conn, orgId, userId, site.facilityId, model, 0, 'expert') }
}

/** The engine's own ten, kept as drafts. No model is asked and nothing leaves the server. */
export async function workOut(userId: number, orgId: number) {
  return withBooks(userId, orgId, async (conn) => {
    const { facts, list, asks, runId } = await begin(conn, orgId, userId, ENGINE_ONLY)
    const picks = topTen(list).map((change) => ({ change, why: engineWhy(change) })), records = asks.slice(0, 3).map((ask) => ({ ask, why: '' }))
    await keepSuggestions(conn, orgId, runId, ENGINE_ONLY, facts.currency, picks, records)
    await finishRun(conn, orgId, runId, { status: 'done', servedBy: null, tokensIn: 0, tokensOut: 0, kept: picks.length + records.length, dropped: 0 })
    return { runId }
  })
}

/**
 * Ask the expert. `seen` is the stamp of the request the person was shown: if the plant's records changed since, nothing
 * is sent and they are shown it again. `recorded` is for tests: a recorded reply in place of the call, and the run it
 * makes is named so for ever.
 */
export async function askForSuggestions(userId: number, orgId: number, seen: string, recorded?: AskModel) {
  if (!recorded && !agentConfigured()) throw new MapError('The expert is not set up on this server, so nothing was sent.')
  if (!recorded && !expertOn()) throw new MapError('The AI expert is switched off, so nothing was sent.')
  const prep = await withBooks(userId, orgId, async (conn) => {
    const p = await begin(conn, orgId, userId, recorded ? RECORDED : AGENT_MODEL)
    const payload = buildPayload(p.facts, p.list, p.asks)
    if (stampOf(payload) !== seen) throw new WorkspaceConflict('Your records changed since you saw what would be sent. Nothing was sent: look again, then ask.')
    return { ...p, payload }
  })
  try {
    const a = await askExpert(prep.payload, recorded)
    const model = recorded ? RECORDED : a.servedBy
    const change = new Map<string, Change>(prep.list.map((c) => [c.id, c])), ask = new Map<string, Ask>(prep.asks.map((x) => [x.id, x]))
    await withBooks(userId, orgId, async (conn) => {
      await keepSuggestions(conn, orgId, prep.runId, model.slice(0, 60), prep.facts.currency, a.output.picks.map((p) => ({ change: change.get(p.change)!, why: p.why })), a.output.records.map((r) => ({ ask: ask.get(r.record)!, why: r.why })))
      await finishRun(conn, orgId, prep.runId, { status: 'done', servedBy: model, tokensIn: a.tokensIn, tokensOut: a.tokensOut, kept: a.output.picks.length + a.output.records.length, dropped: 0 })
    })
    return { runId: prep.runId, askedAgain: a.askedAgain }
  } catch (e) {
    const failed = e instanceof AgentFailed ? e : new AgentFailed('The answer could not be kept')
    await withBooks(userId, orgId, (conn) => finishRun(conn, orgId, prep.runId, { status: 'failed', servedBy: recorded ? RECORDED : failed.servedBy, tokensIn: failed.tokensIn, tokensOut: failed.tokensOut, failure: failed.message }))
    if (!(e instanceof AgentFailed)) throw e
    throw new MapError(failed.message)
  }
}

export interface Decision { suggestion: number; accept: boolean; reason?: string }

/** Save: each decision once, all or none. An accepted change becomes a cut on Plan with the figures the card showed. */
export async function saveSuggestions(userId: number, orgId: number, runId: number, decisions: Decision[]) {
  return withBooks(userId, orgId, async (conn) => {
    const site = await siteOf(conn, orgId)
    const latest = await latestSuggestions(conn, orgId, site.facilityId, true)
    if (!latest || latest.run.id !== runId) throw new WorkspaceConflict('There is a newer list of suggestions. Nothing was saved: look at it, then decide.')
    const byId = new Map(latest.suggestions.map((s) => [s.id, s])), seen = new Set<number>()
    const { facts } = await loadFacts(conn, orgId)
    const now = allByCode(facts)
    for (const d of decisions) {
      const s = byId.get(d.suggestion)
      if (!s) throw new MapError('A decision names a suggestion that is not on this list.')
      if (seen.has(s.id)) throw new MapError(`${s.name}: it was decided twice in one Save.`)
      seen.add(s.id)
      if (s.status !== 'draft') throw new WorkspaceConflict(`${s.name}: it was ${s.status} already. Nothing was saved: look again.`)
      if (!d.accept && !d.reason?.trim()) throw new MapError(`${s.name}: say why you reject it.`)
      if (d.accept && s.kind === 'record') throw new MapError(`${s.name}: drop the record on Records and it is taken as given.`)
      if (d.accept && s.saves == null) throw new MapError(`${s.name}: its $ a year is not known, so it cannot go on Plan yet.`)
      if (d.accept && !same(s, now.get(s.code))) throw new WorkspaceConflict(`${s.name}: your records changed since this was worked out. Nothing was saved: work the list out again.`)
    }
    const made: number[] = []
    for (const d of decisions) {
      const s = byId.get(d.suggestion)!
      if (!d.accept) { await decide(conn, orgId, userId, s.id, 'rejected', d.reason!.trim()); continue }
      const c = now.get(s.code)!
      const basis = c.kind === 'reuse' ? `Suggestion, worked from your ${c.reuse!.simulated ? 'simulated ' : ''}waste records and EPA's published recovery range. An engineer must check it.` : `Suggestion, worked from your ${facts.year} bills and the middle share of ${PAST_SAID}`
      const id = await putOnPlan(conn, orgId, userId, site.facilityId, s, c, basis)
      await decide(conn, orgId, userId, s.id, 'accepted', d.reason?.trim() || null, id)
      made.push(id)
    }
    await closeArrived(conn, orgId, userId, facts)
    return { accepted: made.length, rejected: decisions.length - made.length, initiatives: made }
  })
}
