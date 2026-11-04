import { NextRequest, NextResponse } from 'next/server';
import { query, queryOne, execute, transaction } from '@/lib/db-helpers';
import { linkImportDocument } from '@/lib/import/import-runs';
import { requireAuth } from '@/lib/auth';
import { caseAccessDenied, isAuthError } from '@/lib/route-guard';
import {
  extractDocText,
  readUploadForm,
  sniffUpload,
  MAX_UPLOAD_BYTES,
  UPLOAD_TOO_LARGE_MESSAGE,
} from '@/lib/ingest/extract-text';
import { readSheet } from '@/lib/ingest/sheet-reader';
import { PayloadTooLargeError, RATE_LIMITS, enforceRateLimit } from '@/lib/rate-limit';
import { parseId } from '@/lib/ids';

/**
 * The documents a case was built from, kept so a person can read from them
 * while they model. The importer used to read a file in memory and drop it,
 * which left a person typing from a document the app could no longer show.
 *
 * Text only. A stored document is a reference to read, not an attachment to
 * download: it exists so a flow can be checked against the line it came from.
 */

// Enough for a routing pack or a long EPD; well under MEDIUMTEXT's 16MB.
const MAX_CHARS = 400_000;
const MAX_BYTES = MAX_UPLOAD_BYTES;
// case_documents.doc_type is VARCHAR(64).
const MAX_DOC_TYPE = 64;

/** Migration 021 adds the table; until it is applied, say so plainly. */
function missingTable(err: any) {
  return err?.code === 'ER_NO_SUCH_TABLE';
}

/**
 * Any project member may read a case's documents; attaching and deleting
 * them needs 'editor' (a viewer must not plant or remove reference material).
 */
async function caseAccess(request: NextRequest, caseIdParam: string, level?: 'editor') {
  const userId = await requireAuth(request);
  const caseId = parseId(caseIdParam);
  const caseData = await queryOne<any>('SELECT project_id FROM case_table WHERE case_id = ?', [caseId]);
  if (!caseData) return { error: NextResponse.json({ error: 'Case not found' }, { status: 404 }) };
  // A non-member (or a member the project's own-cases rule hides this case
  // from) gets the same 404 as a missing case; a viewer who tries to attach or
  // delete gets 403.
  const denied = await caseAccessDenied(userId, caseId, level, { notFound: 'Case not found' });
  if (denied) return { error: denied };
  return { userId, caseId };
}

/** The named import is not this case's, or already has its file; the upload rolls back. */
class LinkRefused extends Error {
  constructor(readonly status: 404 | 409) {
    super('import link refused');
  }
}

const tooLarge = () => NextResponse.json({ error: UPLOAD_TOO_LARGE_MESSAGE }, { status: 413 });

// GET /api/cases/[caseId]/documents          -> the list (no content)
// GET /api/cases/[caseId]/documents?id=12    -> one document with its text
export async function GET(request: NextRequest, { params }: { params: Promise<{ caseId: string }> }) {
  try {
    const { caseId: caseIdParam } = await params;
    const access = await caseAccess(request, caseIdParam);
    if (access.error) return access.error;

    const id = new URL(request.url).searchParams.get('id');

    if (id) {
      const doc = await queryOne<any>(
        `SELECT document_id, filename, doc_type, content, created_at
           FROM case_documents WHERE document_id = ? AND case_id = ?`,
        [parseId(id), access.caseId],
      );
      if (!doc) return NextResponse.json({ error: 'Document not found' }, { status: 404 });
      return NextResponse.json({ success: true, document: doc });
    }

    const documents = await query<any>(
      `SELECT document_id, filename, doc_type, created_at,
              CHAR_LENGTH(COALESCE(content, '')) AS char_count
         FROM case_documents WHERE case_id = ?
         ORDER BY created_at, document_id`,
      [access.caseId],
    );
    return NextResponse.json({ success: true, documents });
  } catch (error: any) {
    if (missingTable(error)) return NextResponse.json({ success: true, documents: [] });
    if (isAuthError(error)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    console.error('List case documents error:', error);
    return NextResponse.json({ error: 'Failed to load documents' }, { status: 500 });
  }
}

// POST /api/cases/[caseId]/documents — multipart: file, doc_type, run_id?
// run_id is the import (POST /api/ingest/apply) this file was read for: the
// text is tied to that import record, so "From the files" can show it
// (migrate-231). It must be this case's import and not already have its file.
export async function POST(request: NextRequest, { params }: { params: Promise<{ caseId: string }> }) {
  try {
    const { caseId: caseIdParam } = await params;
    const access = await caseAccess(request, caseIdParam, 'editor');
    if (access.error) return access.error;
    // Per person, a limit on uploads (SECURITY_PLAN.md S7).
    const limited = await enforceRateLimit(RATE_LIMITS.uploads, [access.userId!]);
    if (limited) return limited;

    // Size is checked before the body is buffered (Content-Length, then a
    // capped read), not after request.formData() has read all of it.
    let form: FormData;
    try {
      form = await readUploadForm(request);
    } catch (e) {
      if (e instanceof PayloadTooLargeError) return tooLarge();
      return NextResponse.json({ error: 'Could not read the upload' }, { status: 400 });
    }
    const file = form.get('file');
    const docTypeRaw = form.get('doc_type');
    const docType = typeof docTypeRaw === 'string' ? docTypeRaw.trim() || null : null;
    const runIdRaw = form.get('run_id');
    const runId = runIdRaw == null || runIdRaw === '' ? null : parseId(runIdRaw);
    if (Number.isNaN(runId)) {
      return NextResponse.json({ error: 'run_id must be an import id' }, { status: 400 });
    }

    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'No file uploaded' }, { status: 400 });
    }
    if (docType && docType.length > MAX_DOC_TYPE) {
      return NextResponse.json(
        { error: `doc_type must be at most ${MAX_DOC_TYPE} characters` },
        { status: 400 },
      );
    }
    if (file.size > MAX_BYTES) return tooLarge();

    const buf = Buffer.from(await file.arrayBuffer());
    const sniffed = sniffUpload(buf, file.name);
    if (!sniffed.ok) {
      return NextResponse.json({ error: sniffed.error }, { status: 415 });
    }

    // A spreadsheet's text is its rows; anything else goes through the same
    // extractor the importer uses, so what is stored is what the importer read.
    let text = '';
    if (sniffed.kind === 'xlsx' || sniffed.kind === 'xls' || /\.(csv|tsv)$/i.test(file.name)) {
      try {
        const read = readSheet(buf, file.name, () => true);
        if (read?.rows?.length) {
          // The sheet reader adds bookkeeping columns (__row); they are its
          // business, not something to show somebody reading their own document.
          const cols = Object.keys(read.rows[0]).filter((c) => !c.startsWith('__'));
          text = [
            cols.join('\t'),
            ...read.rows.map((r: any) => cols.map((c) => String(r[c] ?? '')).join('\t')),
          ].join('\n');
        }
      } catch {
        // fall through to the plain-text path below
      }
    }
    if (!text) {
      const extracted = await extractDocText(buf, file.name);
      text = extracted.text;
    }

    text = text.replace(/\u0000/g, '').trim();
    if (!text) {
      return NextResponse.json(
        { error: 'No readable text in that file. Scanned images are not read.' },
        { status: 400 },
      );
    }
    const truncated = text.length > MAX_CHARS;
    if (truncated) text = text.slice(0, MAX_CHARS);

    const kept = await transaction(async (conn) => {
      const [ins]: any = await conn.query(
        `INSERT INTO case_documents (case_id, filename, doc_type, content, uploaded_by)
         VALUES (?, ?, ?, ?, ?)`,
        [access.caseId, file.name.slice(0, 255), docType, text, access.userId],
      );
      const id = Number(ins.insertId);
      if (runId == null) return { id };
      const linked = await linkImportDocument(conn, access.caseId!, runId, id);
      if (linked === 'ok') return { id };
      // Nothing is kept: the text belongs to an import this request cannot name.
      throw new LinkRefused(linked === 'linked' ? 409 : 404);
    });
    const documentId = kept.id;

    return NextResponse.json({
      success: true,
      document: { document_id: documentId, filename: file.name, doc_type: docType, char_count: text.length },
      truncated,
    });
  } catch (error: any) {
    if (error instanceof LinkRefused) {
      return error.status === 404
        ? NextResponse.json({ error: 'Import not found' }, { status: 404 })
        : NextResponse.json({ error: 'That import already has its file.' }, { status: 409 });
    }
    if (missingTable(error)) {
      return NextResponse.json(
        { error: 'Reference documents need migration 021. Run it, then attach the file again.' },
        { status: 503 },
      );
    }
    if (isAuthError(error)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    console.error('Attach case document error:', error);
    return NextResponse.json({ error: 'Failed to attach document' }, { status: 500 });
  }
}

// DELETE /api/cases/[caseId]/documents?id=12
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ caseId: string }> }) {
  try {
    const { caseId: caseIdParam } = await params;
    const access = await caseAccess(request, caseIdParam, 'editor');
    if (access.error) return access.error;

    const id = new URL(request.url).searchParams.get('id');
    if (!id || !/^\d+$/.test(id)) {
      return NextResponse.json({ error: 'Missing document id' }, { status: 400 });
    }

    const removed = await execute('DELETE FROM case_documents WHERE document_id = ? AND case_id = ?', [
      parseId(id),
      access.caseId,
    ]);
    if (!removed) return NextResponse.json({ error: 'Document not found' }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (error: any) {
    if (missingTable(error)) return NextResponse.json({ success: true });
    if (isAuthError(error)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    console.error('Delete case document error:', error);
    return NextResponse.json({ error: 'Failed to delete document' }, { status: 500 });
  }
}
