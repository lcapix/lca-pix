/**
 * The expert's suggestions in the map agent's rows (migrate-307), against Postgres: each rule refuses its bad row by name,
 * what a suggestion says is never edited, it is decided once, another company neither sees nor links one, and the plant
 * map's own rows and rules stay as migrate-280 made them. Everything runs in one transaction that is rolled back.
 */
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it } from 'vitest'
import { connect, rows } from './support/db'
import { createAccount } from './support/world'
import { seedSite } from '@/lib/ledger/sites'

let conn: Awaited<ReturnType<typeof connect>>
let user: number, a: number, b: number
const site = new Map<number, number>()
let mapRun: number, expertRun: number, theirRun: number
const COLUMNS = ['change_code', 'saves_per_year', 'kg_per_year', 'cost_once', 'currency', 'initiative_id']

/** Which rule refused a statement (a constraint, or the trigger's words); null when it was taken. The transaction goes on. */
async function refusal(sql: string, params: unknown[] = []): Promise<string | null> {
  await conn.query('SAVEPOINT s')
  try { await conn.query(sql, params); await conn.query('RELEASE SAVEPOINT s'); return null }
  catch (e: any) { await conn.query('ROLLBACK TO SAVEPOINT s'); return e.constraint ?? String(e.message) }
}
const id = async (sql: string, key: string, params: unknown[] = []) => Number((await rows<any>(conn, `WITH x AS (${sql} RETURNING ${key}) SELECT ${key} FROM x`, params))[0][key])
const run = (org: number, task: string) => id(`INSERT INTO agent_runs (org_id, facility_id, task, model, names_sent) VALUES (?, ?, ?, 'test', 1)`, 'run_id', [org, site.get(org), task])
const row = (o: Record<string, unknown>, runId = expertRun, org = a): [string, unknown[]] => {
  const all = { org_id: org, run_id: runId, model: 'test', ...o }
  return [`INSERT INTO agent_proposals (${Object.keys(all).join(', ')}) VALUES (${Object.keys(all).map(() => '?').join(', ')})`, Object.values(all)]
}
const put = (o: Record<string, unknown>, runId?: number, org?: number) => { const [s, p] = row(o, runId, org); return id(s, 'proposal_id', p) }
const change = { item_kind: 'change', printed_name: 'Lower the air pressure', change_code: '2.4231', saves_per_year: '1234.56', kg_per_year: '789.012345678', cost_once: '250.00', currency: 'USD', why: 'It runs all year.' }
const record = { item_kind: 'record', printed_name: 'Compressor hours', change_code: 'record:hours', question: 'How many hours a year does the compressor run?' }
const decide = (p: number, status: string, more = '') => `UPDATE agent_proposals SET status = '${status}', decided_by = ${user}, decided_at = now()${more} WHERE proposal_id = ${p}`

beforeAll(async () => {
  conn = await connect()
  user = await createAccount(conn, 'expert-a')
  const other = await createAccount(conn, 'expert-b')
  const orgOf = async (u: number) => Number((await rows<any>(conn, `SELECT current_org_id FROM account WHERE id = ?`, [u]))[0].current_org_id)
  a = await orgOf(user); b = await orgOf(other)
  for (const o of [a, b]) {
    await seedSite(conn as any, o)
    site.set(o, Number((await rows<any>(conn, `SELECT facility_id FROM facilities WHERE org_id = ? ORDER BY facility_id LIMIT 1`, [o]))[0].facility_id))
  }
})
afterAll(async () => {
  for (const o of [a, b]) await conn.query('DELETE FROM organizations WHERE org_id = ?', [o])
  await conn.query(`DELETE FROM account WHERE username COLLATE "C" LIKE 'expert-_-%'`)
  await conn.end()
})
beforeEach(async () => {
  await conn.beginTransaction()
  mapRun = await run(a, 'plant_map'); expertRun = await run(a, 'expert'); theirRun = await run(b, 'expert')
})
afterEach(async () => { await conn.rollback() })

describe('what each kind of row must carry', () => {
  it('takes a change with both figures, one that says what is missing, and a record request', async () => {
    for (const o of [
      change,
      { ...change, printed_name: 'Reuse solvent', kg_per_year: null, question: 'Carbon not known: no factor for this solvent' },
      { item_kind: 'change', printed_name: 'Recover heat', change_code: '2.2437', question: 'Needs the gas bills' },
      record,
    ]) expect(await refusal(...row(o))).toBeNull()
  })
  it.each([
    ['money and no kg, saying nothing', { ...change, kg_per_year: null }, 'agent_proposals_suggestion'],
    ['kg and no money, saying nothing', { ...change, saves_per_year: null }, 'agent_proposals_suggestion'],
    ['no code', { ...change, change_code: null }, 'agent_proposals_suggestion'],
    ['a tier on a change', { ...change, proposed_tier: 'line' }, 'agent_proposals_suggestion'],
    ['money with no currency', { ...change, currency: null }, 'agent_proposals_money'],
    ['a currency with no money', { item_kind: 'change', printed_name: 'X', change_code: 'c', question: 'q', currency: 'USD' }, 'agent_proposals_money'],
    ['a currency that is not three letters', { ...change, currency: 'us1' }, 'agent_proposals_currency_check'],
    ['a cost below zero', { ...change, cost_once: '-1' }, 'agent_proposals_cost_once_check'],
    ['a record request with a figure', { ...record, saves_per_year: '1', currency: 'USD' }, 'agent_proposals_suggestion'],
    ['a record request with no question', { ...record, question: null }, 'agent_proposals_suggestion'],
    ['a record request that names no record', { ...record, change_code: null }, 'agent_proposals_suggestion'],
    ['a kind nobody approved', { item_kind: 'idea', printed_name: 'X', proposed_tier: 'line' }, 'agent_proposals_item_kind_check'],
  ])('refuses %s', async (_what, o, rule) => { expect(await refusal(...row(o))).toBe(rule) })
  it('refuses a run with a task nobody approved', async () => {
    expect(await refusal(`INSERT INTO agent_runs (org_id, facility_id, task, model, names_sent) VALUES (?, ?, 'guide', 'test', 0)`, [a, site.get(a)])).toBe('agent_runs_task_check')
  })
})

describe('what a suggestion says is never edited, and it is decided once', () => {
  it.each([
    ['printed_name', "'Y'"], ['change_code', "'z'"], ['saves_per_year', '9'], ['kg_per_year', '9'], ['cost_once', '9'], ['currency', "'EUR'"],
    ['why', "'other'"], ['question', "'other'"], ['model', "'other'"], ['item_kind', "'record'"],
  ])('a draft keeps its %s', async (k, v) => {
    const p = await put(change)
    expect(await refusal(`UPDATE agent_proposals SET ${k} = ${v} WHERE proposal_id = ${p}`)).toMatch(/never edited/)
  })
  it('keeps the question of a record request', async () => {
    expect(await refusal(`UPDATE agent_proposals SET question = 'other' WHERE proposal_id = ${await put(record)}`)).toMatch(/never edited/)
  })
  it('is accepted only with money, by a person, once', async () => {
    const none = await put({ item_kind: 'change', printed_name: 'Recover heat', change_code: '2.2437', question: 'Needs the gas bills' })
    expect(await refusal(decide(none, 'accepted'))).toBe('agent_proposals_check4')
    const p = await put(change)
    expect(await refusal(`UPDATE agent_proposals SET status = 'accepted', decided_at = now() WHERE proposal_id = ${p}`)).toBe('agent_proposals_check3')
    expect(await refusal(decide(p, 'accepted'))).toBeNull()
    expect(await refusal(decide(p, 'rejected'))).toMatch(/decided once/)
    expect(await refusal(`UPDATE agent_proposals SET reason = 'later' WHERE proposal_id = ${p}`)).toMatch(/decided once/)
  })
  it('a record request closes as arrived, or as not kept', async () => {
    expect(await refusal(decide(await put(record), 'accepted'))).toBeNull()
    expect(await refusal(decide(await put({ ...record, printed_name: 'Gas bills' }), 'rejected', `, reason = 'We do not have it'`))).toBeNull()
  })
  it('links the cut it became once; a deleted cut empties only the link', async () => {
    const cut = (org: number, name: string) => id(`INSERT INTO initiatives (org_id, facility_id, initiative_name, source) VALUES (?, ?, ?, 'test')`, 'initiative_id', [org, site.get(org), name])
    const p = await put(change), mine = await cut(a, 'mine'), second = await cut(a, 'second'), theirs = await cut(b, 'theirs')
    const link = (i: number) => `UPDATE agent_proposals SET initiative_id = ${i} WHERE proposal_id = ${p}`
    expect(await refusal(decide(p, 'accepted'))).toBeNull()
    expect(await refusal(link(theirs))).toBe('agent_proposals_initiative_fkey')
    expect(await refusal(link(mine))).toBeNull()
    expect(await refusal(link(second))).toMatch(/never edited/)
    await conn.query(`DELETE FROM initiatives WHERE initiative_id = ?`, [mine])
    expect(await rows(conn, `SELECT status, initiative_id, saves_per_year::text AS saves FROM agent_proposals WHERE proposal_id = ?`, [p])).toEqual([{ status: 'accepted', initiative_id: null, saves: '1234.56' }])
  })
})

describe('the plant map keeps its own rows and rules', () => {
  it('takes its rows as before, with none of the six columns', async () => {
    const line = await put({ item_kind: 'line', printed_name: 'Line', proposed_tier: 'line', why: 'w' }, mapRun)
    const step = await put({ item_kind: 'operation', printed_name: 'Cut', proposed_tier: 'operation' }, mapRun)
    const odd = await put({ item_kind: 'step', printed_name: 'Odd', question: 'Where?' }, mapRun)
    expect(await refusal(`UPDATE agent_proposals SET parent_id = ${line}, why = 'edited while a draft' WHERE proposal_id = ${step}`)).toBeNull()
    expect(await refusal(decide(odd, 'accepted', `, answered_tier = 'task', answered_parent_id = ${step}`))).toBeNull()
    expect(await refusal(decide(line, 'accepted'))).toBeNull()
    expect(await refusal(decide(line, 'rejected'))).toMatch(/decided once/)
    const kept = await rows<any>(conn, `SELECT ${COLUMNS.join(', ')} FROM agent_proposals WHERE run_id = ?`, [mapRun])
    expect(kept).toHaveLength(3)
    for (const r of kept) expect(Object.values(r)).toEqual(COLUMNS.map(() => null))
  })
  it.each([
    ['a tier and a question', { item_kind: 'line', printed_name: 'L', proposed_tier: 'line', question: 'q' }, 'agent_proposals_check'],
    ['neither', { item_kind: 'line', printed_name: 'L' }, 'agent_proposals_check'],
    ['money', { item_kind: 'line', printed_name: 'L', proposed_tier: 'line', saves_per_year: '5', currency: 'USD' }, 'agent_proposals_suggestion'],
    ['a change code', { item_kind: 'line', printed_name: 'L', proposed_tier: 'line', change_code: 'c' }, 'agent_proposals_suggestion'],
  ])('refuses a map row with %s', async (_what, o, rule) => { expect(await refusal(...row(o, mapRun))).toBe(rule) })
  it('refuses an accepted question with no tier', async () => {
    expect(await refusal(decide(await put({ item_kind: 'step', printed_name: 'Odd', question: 'Where?' }, mapRun), 'accepted'))).toBe('agent_proposals_check4')
  })
})

describe('another company', () => {
  it('sees none of the rows, changes none, and writes none for this one or onto its run', async () => {
    const mine = await put(change), theirs = await put({ ...change, printed_name: 'Theirs' }, theirRun, b)
    await conn.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'lcapix_rls_probe') THEN CREATE ROLE lcapix_rls_probe NOLOGIN; END IF; END $$`)
    await conn.query(`GRANT SELECT, INSERT, UPDATE ON agent_proposals TO lcapix_rls_probe`)
    await conn.query(`GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO lcapix_rls_probe`)
    await conn.query(`SET LOCAL ROLE lcapix_rls_probe`)
    await conn.query(`SELECT set_config('app.org_id', ?, true)`, [String(b)])
    expect(await rows(conn, `SELECT proposal_id FROM agent_proposals`)).toEqual([{ proposal_id: theirs }])
    await conn.query(decide(mine, 'rejected'))
    expect(await refusal(...row({ ...change, printed_name: 'Slipped in' }))).toMatch(/row-level security/)
    expect(await refusal(...row({ ...change, printed_name: 'Onto their run' }, expertRun, b))).toMatch(/foreign key|run_id/)
    await conn.query(`RESET ROLE`)
    expect(await rows(conn, `SELECT status FROM agent_proposals WHERE proposal_id = ?`, [mine])).toEqual([{ status: 'draft' }])
  })
})
