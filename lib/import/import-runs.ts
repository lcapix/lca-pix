/**
 * Imports saved onto a case (migrate-230, V2 pilot step 2f). Each Save of the
 * study import (POST /api/ingest/apply) leaves one row: the file, the kind it
 * was read as, whether it made the case or added to it, and the review notes
 * the reviewer kept ("a range was given, so the midpoint was used"). Save
 * used to drop those notes; the case's Inventory tab lists them now.
 */

type Conn = { query: (sql: string, params?: unknown[]) => Promise<any> }

export interface ImportRun {
  run_id: number
  connector: string | null
  source_file: string | null
  appended: boolean
  notes: string[]
  created_at: string
  created_by_name: string | null
}

/** Record an import on the caller's connection (the import's transaction). Returns how many notes were kept. */
export async function recordImportRun(
  conn: Conn,
  run: { caseId: number; userId: number; connector: string | null; sourceFile: string | null; appended: boolean; notes: string[] },
): Promise<number> {
  await conn.query(
    `INSERT INTO import_runs (case_id, connector, source_file, appended, notes, created_by)
     VALUES (?, ?, ?, ?, ?::jsonb, ?)`,
    [run.caseId, run.connector, run.sourceFile, run.appended, JSON.stringify(run.notes), run.userId],
  )
  return run.notes.length
}

/** A case's imports, oldest first. */
export async function listImportRuns(
  query: <T>(sql: string, params?: unknown[]) => Promise<T[]>,
  caseId: number,
): Promise<ImportRun[]> {
  const rows = await query<any>(
    `SELECT r.run_id, r.connector, r.source_file, r.appended, r.notes, r.created_at, a.full_name
       FROM import_runs r LEFT JOIN account a ON a.id = r.created_by
      WHERE r.case_id = ?
      ORDER BY r.created_at, r.run_id`,
    [caseId],
  )
  return rows.map((r) => ({
    run_id: Number(r.run_id),
    connector: r.connector ?? null,
    source_file: r.source_file ?? null,
    appended: Boolean(r.appended),
    notes: Array.isArray(r.notes) ? r.notes.map(String) : [],
    created_at: new Date(r.created_at).toISOString(),
    created_by_name: r.full_name ?? null,
  }))
}
