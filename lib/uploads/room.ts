/**
 * The company limit on the server (doc 15 R6.7): what a company keeps, and the refusal when a file would take it past
 * its limit. keepOriginal (lib/books/document-store.ts) is where every kept file is written, so it checks here under a
 * lock held to commit: two drops at once for one company take turns, and neither slips past the limit. Records also
 * asks before a file is read (addFile), so a refusal comes before the reading's work, not after.
 */
import { BooksError } from '@/lib/ledger/books'
import { companyFull, companyMaxBytes, FILE_MAX_BYTES, FILES_PER_DROP, fileTooLarge, type Room } from './limits'

type Conn = { query: (sql: string, params?: unknown[]) => Promise<any> }

/** A file the company may not keep: its size, or the company's limit. Answered 413 with the sentence; nothing kept. */
export class UploadRefused extends BooksError {
  readonly status = 413
  constructor(message: string) {
    super(message)
    this.name = 'UploadRefused'
  }
}

/** The lock key space for a company's kept files (7235 is the company's first setup: lib/workspace/sql.ts). */
const FILES_LOCK = 7237

/** Bytes the company keeps now: the size recorded with each kept original. */
export async function companyUsedBytes(conn: Conn, orgId: number): Promise<number> {
  const [rows] = await conn.query(`SELECT COALESCE(SUM(size_bytes), 0)::bigint AS used FROM document_files WHERE org_id = ?`, [orgId])
  return Number((rows as any[])[0]?.used ?? 0)
}

/** The limits and what the company keeps, for the browser's own check. */
export async function companyRoom(conn: Conn, orgId: number): Promise<Room> {
  return { file_bytes: FILE_MAX_BYTES, company_bytes: companyMaxBytes(), used_bytes: await companyUsedBytes(conn, orgId), per_drop: FILES_PER_DROP }
}

/**
 * Refuse a file that is over one file's limit or would take the company past its own. With `lock`, the company's
 * kept files are locked to the end of the transaction first, so the sum read is the sum written against.
 */
export async function checkRoom(conn: Conn, orgId: number, name: string, size: number, opts: { lock?: boolean } = {}): Promise<void> {
  if (size > FILE_MAX_BYTES) throw new UploadRefused(fileTooLarge(name, size))
  if (opts.lock) await conn.query(`SELECT pg_advisory_xact_lock(${FILES_LOCK}, ?)`, [orgId])
  const used = await companyUsedBytes(conn, orgId)
  const max = companyMaxBytes()
  if (used + size > max) throw new UploadRefused(companyFull(name, size, used, max))
}
