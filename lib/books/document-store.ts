// Where an original is kept (V2 Phase 11.1). Postgres today; a private blob
// store can replace this object without changing the routes.

import { createHash } from 'node:crypto'
import type { Conn } from '@/lib/ledger/books'
import { recognise, type RecognisedKind } from './recognise'

export interface OriginalKey {
  orgId: number
  documentId: number
}

export interface OriginalBody {
  mediaType: string
  bytes: Buffer
}

/** The bytes of one kept file. A blob store implements the same two calls. */
export interface DocumentStore {
  save(key: OriginalKey, file: OriginalBody): Promise<void>
  read(key: OriginalKey): Promise<OriginalBody | null>
}

const rowsOf = async (conn: Conn, sql: string, params: unknown[] = []): Promise<any[]> => {
  const [rows] = await conn.query(sql, params)
  return rows as any[]
}

export function postgresDocumentStore(conn: Conn): DocumentStore {
  return {
    async save(key, file) {
      await conn.query(
        `INSERT INTO document_files (document_id, org_id, media_type, size_bytes, bytes) VALUES (?, ?, ?, ?, ?)`,
        [key.documentId, key.orgId, file.mediaType, file.bytes.length, file.bytes],
      )
    },
    async read(key) {
      const [row] = await rowsOf(
        conn,
        `SELECT media_type, bytes FROM document_files WHERE org_id = ? AND document_id = ?`,
        [key.orgId, key.documentId],
      )
      if (!row) return null
      const bytes = Buffer.isBuffer(row.bytes) ? row.bytes : Buffer.from(row.bytes)
      return { mediaType: String(row.media_type), bytes }
    },
  }
}

export interface KeptDocument {
  document_id: number
  file_name: string | null
  content_hash: string
  doc_kind: string
  media_type: string
  size_bytes: number
  recognised: RecognisedKind
  received_at: string
  /** No draft yet: the file is only kept. */
  status: 'kept'
  lines_held: number
  lines_posted: number
}

function present(row: any): KeptDocument {
  return {
    document_id: Number(row.document_id),
    file_name: row.file_name === null || row.file_name === undefined ? null : String(row.file_name),
    content_hash: String(row.content_hash),
    doc_kind: String(row.doc_kind),
    media_type: String(row.media_type),
    size_bytes: Number(row.size_bytes),
    recognised: row.recognised as RecognisedKind,
    received_at: String(row.received_at),
    status: 'kept',
    lines_held: 0,
    lines_posted: 0,
  }
}

const LIST_SQL = `SELECT d.document_id, d.file_name, d.content_hash, d.doc_kind, d.received_at::text AS received_at,
            f.media_type, f.size_bytes
       FROM documents d
       JOIN document_files f ON f.document_id = d.document_id AND f.org_id = d.org_id`

/**
 * Keep these bytes, or return the document already kept for the same bytes.
 * The recognised kind is stored with the file as its media type.
 */
export async function keepOriginal(
  conn: Conn,
  orgId: number,
  userId: number,
  file: { name: string | null; bytes: Buffer },
): Promise<{ document: KeptDocument; duplicate: boolean }> {
  const hash = createHash('sha256').update(file.bytes).digest('hex')
  const seen = recognise(file.bytes)
  const name = file.name ? file.name.slice(0, 255) : null
  const load = async (id: number) => {
    const [row] = await rowsOf(conn, `${LIST_SQL} WHERE d.org_id = ? AND d.document_id = ?`, [orgId, id])
    return present({ ...row, recognised: seen.kind })
  }
  const [existing] = await rowsOf(conn, `SELECT document_id FROM documents WHERE org_id = ? AND content_hash = ?`, [orgId, hash])
  if (existing) return { document: await load(Number(existing.document_id)), duplicate: true }
  const [inserted] = await conn.query(
    `INSERT INTO documents (org_id, doc_kind, content_hash, file_name, uploaded_by) VALUES (?, 'other', ?, ?, ?)`,
    [orgId, hash, name, userId],
  )
  const documentId = Number((inserted as any).insertId)
  await postgresDocumentStore(conn).save({ orgId, documentId }, { mediaType: seen.mediaType, bytes: file.bytes })
  return { document: await load(documentId), duplicate: false }
}

export async function listOriginals(conn: Conn, orgId: number): Promise<KeptDocument[]> {
  const rows = await rowsOf(conn, `${LIST_SQL} WHERE d.org_id = ? ORDER BY d.document_id`, [orgId])
  return rows.map((row) => present({ ...row, recognised: rowKind(row) }))
}

function rowKind(row: any): RecognisedKind {
  const media = String(row.media_type)
  if (media === 'application/pdf') return 'pdf'
  if (media === 'application/x-ofx') return 'ofx'
  if (media === 'application/xml' || media === 'text/xml') return 'xml'
  if (media === 'text/csv') return 'csv'
  if (media === 'text/plain') return 'text'
  return 'other'
}

export async function readOriginal(conn: Conn, orgId: number, documentId: number): Promise<(OriginalBody & { fileName: string | null }) | null> {
  const file = await postgresDocumentStore(conn).read({ orgId, documentId })
  if (!file) return null
  const [doc] = await rowsOf(conn, `SELECT file_name FROM documents WHERE org_id = ? AND document_id = ?`, [orgId, documentId])
  return { ...file, fileName: doc?.file_name == null ? null : String(doc.file_name) }
}
