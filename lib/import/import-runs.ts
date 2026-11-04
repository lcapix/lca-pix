/**
 * Imports saved onto a case (migrate-230, V2 pilot step 2f). Each Save of the
 * study import (POST /api/ingest/apply) leaves one row: the file, the kind it
 * was read as, whether it made the case or added to it, and the review notes
 * the reviewer kept ("a range was given, so the midpoint was used"). Save
 * used to drop those notes; the case's Inventory tab lists them now.
 * migrate-231: the row points at the text kept from its file (case_documents),
 * so "From the files" can show what was read ("Read the file").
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
  /** The text kept from this import's file, if it was kept (GET /api/cases/:id/documents?id=). */
  document_id: number | null
  document_chars: number | null
}

/** Record an import on the caller's connection (the import's transaction): its id, and how many notes were kept. */
export async function recordImportRun(
  conn: Conn,
  run: { caseId: number; userId: number; connector: string | null; sourceFile: string | null; appended: boolean; notes: string[] },
): Promise<{ runId: number; notesKept: number }> {
  const [res] = await conn.query(
    `INSERT INTO import_runs (case_id, connector, source_file, appended, notes, created_by)
     VALUES (?, ?, ?, ?, ?::jsonb, ?)`,
    [run.caseId, run.connector, run.sourceFile, run.appended, JSON.stringify(run.notes), run.userId],
  )
  return { runId: Number(res.insertId), notesKept: run.notes.length }
}

/**
 * Point an import of this case at the text kept from its file, once. Null when
 * the import is not this case's (the caller answers 404, as for a missing one);
 * 'linked' when it already has its file.
 */
export async function linkImportDocument(
  conn: Conn,
  caseId: number,
  runId: number,
  documentId: number,
): Promise<'ok' | 'linked' | null> {
  const [rows] = await conn.query(
    `SELECT document_id FROM import_runs WHERE run_id = ? AND case_id = ? FOR UPDATE`,
    [runId, caseId],
  )
  const row = (rows as any[])[0]
  if (!row) return null
  if (row.document_id != null) return 'linked'
  await conn.query(`UPDATE import_runs SET document_id = ? WHERE run_id = ?`, [documentId, runId])
  return 'ok'
}

/** A case's imports, oldest first. */
export async function listImportRuns(
  query: <T>(sql: string, params?: unknown[]) => Promise<T[]>,
  caseId: number,
): Promise<ImportRun[]> {
  const rows = await query<any>(
    `SELECT r.run_id, r.connector, r.source_file, r.appended, r.notes, r.created_at, a.full_name,
            d.document_id, CHAR_LENGTH(d.content) AS document_chars
       FROM import_runs r
       LEFT JOIN account a ON a.id = r.created_by
       LEFT JOIN case_documents d ON d.document_id = r.document_id AND d.case_id = r.case_id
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
    document_id: r.document_id == null ? null : Number(r.document_id),
    document_chars: r.document_chars == null ? null : Number(r.document_chars),
  }))
}
