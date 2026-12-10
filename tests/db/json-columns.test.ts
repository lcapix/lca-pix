/**
 * Plan 08, rule 2 (Shreya, 2026-11-18: "json is never the way to store things"): business data lives in typed
 * columns. JSON is kept only where it is evidence or a frozen record of what happened (a reading as it was read, a
 * run's result, an audit entry's details), a saved layout, or older study data P4 moves; each column here says why.
 * A new json or jsonb column fails this test until someone puts it on the list with its reason, or types it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { connect, rows } from './support/db'

const FROZEN = 'a frozen record of a run as it came out, never changed after'
const AUDIT = 'an audit entry: what changed, kept as it was'
const READ = 'evidence: what a reader took from a file, kept as read for review'
const STUDY = "V2's study side, business data not yet typed: typed when P4 moves the study side (08a parity ledger)"
const ALLOWED: Record<string, string> = {
  'allocation_runs.result': FROZEN,
  'emission_runs.result': FROZEN,
  'job_charges.result': FROZEN,
  'product_runs.result': FROZEN,
  'should_cost_sheets.result': FROZEN,
  'should_cost_sheets.input': 'a frozen record: the sheet as it was asked for, kept beside its result',
  'assessment_runs.run_snapshot': FROZEN,
  'comparison_results.case_results': FROZEN,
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
  'import_runs.notes': READ,
  'import_held_lines.source_values': READ,
  'component.source_values': READ,
  'flows.source_values': READ,
  'import_column_maps.headers': 'a saved layout: the file headers a person mapped, so the same layout reads the same way',
  'import_column_maps.roles': 'a saved layout: the role a person gave each header',
  'case_table.learning_state': STUDY,
  'component.drivers': STUDY,
  'component_cost_basis.cost_lines': STUDY,
  'comparison_metadata.assessment_run_ids': STUDY,
  'comparison_runs.case_ids': STUDY,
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
