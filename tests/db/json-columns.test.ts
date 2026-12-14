/**
 * Plan 08, rule 2 (Shreya, 2026-11-18: "json is never the way to store things"): business data lives in typed
 * columns. JSON is kept only where it is evidence or a frozen record of what happened (a reading as it was read, a
 * run's result, an audit entry's details); each column here says why. (V1's study and import columns left with their
 * tables, migrate-294.)
 * A new json or jsonb column fails this test until someone puts it on the list with its reason, or types it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { connect, rows } from './support/db'

const FROZEN = 'a frozen record of a run as it came out, never changed after'
const AUDIT = 'an audit entry: what changed, kept as it was'
const READ = 'evidence: what a reader took from a file, kept as read for review'
const ALLOWED: Record<string, string> = {
  'allocation_runs.result': FROZEN,
  'emission_runs.result': FROZEN,
  'job_charges.result': FROZEN,
  'product_runs.result': FROZEN,
  'audit_log.old_values': AUDIT,
  'audit_log.new_values': AUDIT,
  'books_events.details': AUDIT,
  'security_events.details': AUDIT,
  'org_deletions.rows_deleted': AUDIT,
  'integration_log.details': 'a log entry: what an outside source answered, kept as it answered',
  'document_drafts.reading': READ,
  'document_drafts.header_from': READ,
  'document_drafts.checks': READ,
  'document_draft_lines.checks': READ,
}

let conn: Awaited<ReturnType<typeof connect>>
beforeAll(async () => { conn = await connect() })
afterAll(async () => { await conn?.end() })

describe('JSON columns (plan 08, rule 2)', () => {
  it('every json or jsonb column is on the allow list with its reason, and every listed one exists', async () => {
    const found = (await rows<any>(conn as any, `SELECT table_name || '.' || column_name AS c FROM information_schema.columns
                                                  WHERE table_schema = 'public' AND data_type IN ('json', 'jsonb') ORDER BY 1`)).map((r) => r.c)
    expect(found.filter((c) => !(c in ALLOWED)), 'JSON columns with no reason on the list').toEqual([])
    expect(Object.keys(ALLOWED).filter((c) => !found.includes(c)), 'listed columns the schema no longer has').toEqual([])
  })
})
