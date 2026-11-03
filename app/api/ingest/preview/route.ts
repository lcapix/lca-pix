/**
 * POST /api/ingest/preview — document upload → ingestion plan (nothing written).
 *
 * Multipart form: file (the document), connector ('itac'), plant_id; for a
 * spreadsheet read by the bom, routing or equipment reader also project_id
 * (the organisation whose saved column map applies, migrate-229) and
 * column_roles (JSON, header → role, the roles a person gave at review).
 * Runs the ported lcapix-ingest pipeline — extract (SheetJS) → structure
 * (deterministic ITAC connector) → map (fuzzy substance match + named unit
 * conversions, against the LIVE substance catalog) — and returns the full
 * plan for the review screen. The plan is the human gate: nothing reaches the
 * database until /api/ingest/apply receives the (possibly edited) plan back.
 */
import { NextRequest, NextResponse } from 'next/server';
import { query, queryOne } from '@/lib/db-helpers';
import { requireAuth } from '@/lib/auth';
import { caseAccessDenied, isAuthError, projectAccessDenied } from '@/lib/route-guard';
import { structureItac, listPlantIds } from '@/lib/ingest/itac';
import { isBomHeader, structureBom } from '@/lib/ingest/bom';
import { isRoutingHeader, structureRouting } from '@/lib/ingest/routing';
import { isEquipmentHeader, structureEquipment, type CaseStep } from '@/lib/ingest/equipment';
import { mapModel, type CatalogSubstance } from '@/lib/ingest/maplca';
import { readSheet, workbookText, limitedRange, SHEET_LIMITS, type SheetRead } from '@/lib/ingest/sheet-reader';
import type { ProcessModel } from '@/lib/ingest/schema';
import {
  MAX_UPLOAD_BYTES,
  MULTIPART_OVERHEAD_BYTES,
  UPLOAD_TOO_LARGE_MESSAGE,
  readUploadForm,
  sniffUpload,
} from '@/lib/ingest/extract-text';
import {
  PayloadTooLargeError,
  RATE_LIMITS,
  declaredContentLength,
  enforceRateLimit,
} from '@/lib/rate-limit';
import { parseId } from '@/lib/ids';
import { withOrg } from '@/lib/org';
import { checkColumnRoles, isStructuredConnector, type ColumnRoles } from '@/lib/ingest/column-roles';
import { findMap, headerKey } from '@/lib/ingest/column-maps';

export const runtime = 'nodejs';
// Uploads are capped at 12 MB (the full ITAC database workbook is ~16 MB and
// has to be split; on Vercel the body limit is 4.5 MB). Parsing a large
// workbook takes a few seconds; an AI-structured document can take longer.
export const maxDuration = 60;

const tooLarge = () => NextResponse.json({ error: UPLOAD_TOO_LARGE_MESSAGE }, { status: 413 });

/** Which column map a structured read used: the review's roles, the organisation's saved map, or none. */
interface ColumnMapUsed {
  connector: string;
  headers: string[];
  header_key: string;
  /** How many headers the reader recognised by name on its own. */
  recognised: number;
  source: 'review' | 'saved' | null;
  saved_at?: string;
  saved_by?: string | null;
  saved_from?: string | null;
}

export async function POST(request: NextRequest) {
  try {
    const userId = await requireAuth(request);

    // Refuse an oversized upload before reading it (M6, ING-3).
    if ((declaredContentLength(request) ?? 0) > MAX_UPLOAD_BYTES + MULTIPART_OVERHEAD_BYTES) {
      return tooLarge();
    }

    // Each preview can fan out to several LLM calls: 10 per user per hour.
    // What is left is returned with the plan (F2.2 "Reads left this hour").
    let readsLeft = 0;
    const limited = await enforceRateLimit(RATE_LIMITS.ingestPreview, [userId], undefined, (r) => {
      readsLeft = r.remaining;
    });
    if (limited) return limited;

    let form: FormData;
    try {
      form = await readUploadForm(request);
    } catch (e) {
      if (e instanceof PayloadTooLargeError) return tooLarge();
      return NextResponse.json({ error: 'Could not read the upload' }, { status: 400 });
    }
    const file = form.get('file');
    const connector = String(form.get('connector') ?? 'itac');
    const plantId = String(form.get('plant_id') ?? '').trim();
    // The organisation whose saved maps apply: the project's, for an editor of it.
    const projectId = parseId(form.get('project_id'));
    let mapOrgId: number | null = null;
    if (projectId) {
      const denied = await projectAccessDenied(userId, projectId, 'editor', { notFound: 'Project not found' });
      if (denied) return denied;
      mapOrgId = Number((await queryOne<any>(`SELECT org_id FROM project WHERE project_id = ?`, [projectId]))?.org_id) || null;
    }
    let reviewRoles: unknown = undefined;
    const rawRoles = form.get('column_roles');
    if (rawRoles !== null && String(rawRoles).trim() !== '') {
      try {
        reviewRoles = JSON.parse(String(rawRoles));
      } catch {
        return NextResponse.json({ error: 'column_roles: header to role, as JSON' }, { status: 400 });
      }
    }
    let columnMap: ColumnMapUsed | null = null;
    // The review's roles, checked against the file's own header row; else the
    // organisation's saved map for that header row; else none.
    const rolesFor = async (read: SheetRead): Promise<{ roles: ColumnRoles; from: 'saved' | 'review' } | NextResponse> => {
      const base = { connector, headers: read.headers, header_key: headerKey(read.headers), recognised: read.recognised };
      if (!isStructuredConnector(connector)) return { roles: {}, from: 'review' };
      if (reviewRoles !== undefined) {
        const checked = checkColumnRoles(connector, reviewRoles, read.headers);
        if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 });
        columnMap = { ...base, source: 'review' };
        return { roles: checked.roles, from: 'review' };
      }
      const saved = mapOrgId ? await withOrg(mapOrgId, (conn) => findMap(conn, mapOrgId!, connector, read.headers)) : null;
      if (saved) {
        columnMap = { ...base, source: 'saved', saved_at: saved.updated_at, saved_by: saved.updated_by_name, saved_from: saved.source_file };
        read.notes.push(`Read with the column map saved${saved.source_file ? ` from ${saved.source_file}` : ''} for files with these columns.`);
        return { roles: saved.roles, from: 'saved' };
      }
      columnMap = { ...base, source: null };
      return { roles: {}, from: 'review' };
    };

    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'No file uploaded' }, { status: 400 });
    }
    const STRUCTURED = ['itac', 'bom', 'equipment'];
    const LLM_HINTS = ['sds', 'epd', 'routing'];
    if (![...STRUCTURED, ...LLM_HINTS].includes(connector)) {
      return NextResponse.json(
        {
          error: `Unknown connector '${connector}'. Available: itac (DOE ITAC workbook), ` +
            `bom (bill-of-materials CSV/XLSX), equipment (machine list CSV/XLSX), ` +
            `routing (CSV/XLSX, or PDF via the AI path), sds / epd (AI-structured PDF/HTML/text).`,
        },
        { status: 400 }
      );
    }

    if (file.size > MAX_UPLOAD_BYTES) return tooLarge();
    const buf = Buffer.from(await file.arrayBuffer());
    // The bytes must match an allowed extension (no docx/zip/images read as text).
    const sniffed = sniffUpload(buf, file.name);
    if (!sniffed.ok) {
      return NextResponse.json({ error: sniffed.error }, { status: 415 });
    }
    let pm: ProcessModel | undefined;
    const lotSizeRaw = Number(form.get('lot_size'));
    const lotSize = Number.isFinite(lotSizeRaw) && lotSizeRaw > 0 ? lotSizeRaw : null;

    // 'routing' is dual-mode: a spreadsheet routing is parsed deterministically;
    // a PDF/text traveler goes through the LLM path below.
    const isSpreadsheet =
      sniffed.kind === 'xlsx' || sniffed.kind === 'xls' || /\.(csv|tsv)$/i.test(file.name);

    if ((connector === 'bom' || connector === 'routing') && isSpreadsheet) {
      // Locate the table wherever it is (any sheet, header on any of the first
      // rows, cleaned headers), then run the deterministic connector on it.
      let read: SheetRead | null = null;
      try {
        // A header row with none of the reader's words is still read (its
        // first row), so a person can name what each column holds.
        read = readSheet(buf, file.name, connector === 'bom' ? isBomHeader : isRoutingHeader, undefined, { firstRowIfUnknown: true });
      } catch (e: any) {
        return NextResponse.json(
          { error: `Could not open ${file.name} as a spreadsheet (${e?.message ?? 'unreadable file'}).` },
          { status: 400 }
        );
      }
      let named = false;
      if (read) {
        const r = await rolesFor(read);
        if (r instanceof NextResponse) return r;
        named = Object.keys(r.roles).length > 0;
        pm =
          connector === 'bom'
            ? structureBom(read.rows, file.name, plantId || undefined, {
                massHints: read.massHints,
                decimalComma: read.decimalComma,
                roles: r.roles,
                rolesFrom: r.from,
              })
            : structureRouting(read.rows, file.name, plantId || undefined, {
                lotSize,
                timeHints: read.timeHints,
                decimalComma: read.decimalComma,
                roles: r.roles,
                rolesFrom: r.from,
              });
        pm.notes.unshift(...read.notes);
      }
      // Nothing recognisable (fewer than two headers the reader knows, and no
      // roles named): read the sheet text with the AI path instead. Same step
      // checks, same human review. Without it, the columns are offered for
      // a person to name.
      const found =
        !!pm &&
        (named || (read?.recognised ?? 0) >= 2) &&
        (connector === 'routing'
          ? pm.nodes.some((n) => n.tier === 'operation')
          : pm.flows.length > 0 || pm.notes.some((n) => /has no mass/.test(n)));
      if (!found && !named) {
        const unread = pm;
        try {
          const { structureWithLLM } = await import('@/lib/ingest/llm-structure');
          const aiPm = await structureWithLLM(workbookText(buf, file.name), connector, file.name);
          aiPm.notes.unshift(
            'The columns were not recognised, so this spreadsheet was read by the AI path. Check every line before applying.',
          );
          pm = aiPm;
          columnMap = null;
        } catch (e: any) {
          if (!unread) {
            return NextResponse.json(
              {
                error: `No ${connector === 'bom' ? 'bill-of-materials' : 'routing'} table found in ${file.name} (no recognisable column headers), and the AI fallback failed: ${e?.message}`,
              },
              { status: 400 }
            );
          }
          pm = unread;
          pm.notes.push(
            `Few of these column headers are ones the reader knows, and the AI reader is not available (${e?.message}). ` +
              `Give each column its role under Columns, then Read again.`,
          );
        }
      }
    } else if (connector === 'itac') {
      // The ITAC workbook has a fixed layout: the ASSESS sheet.
      const XLSX = await import('xlsx');
      let wb;
      try {
        wb = XLSX.read(buf, { type: 'buffer', sheetRows: SHEET_LIMITS.maxRows + 30 });
      } catch (e: any) {
        return NextResponse.json(
          { error: `Could not open ${file.name} as a workbook (${e?.message ?? 'unreadable file'}).` },
          { status: 400 }
        );
      }
      {
        if (!plantId) {
          return NextResponse.json(
            { error: 'plant_id is required (an ITAC assessment ID, e.g. WV0661)' },
            { status: 400 }
          );
        }
        const assess = wb.Sheets['ASSESS'];
        if (!assess) {
          return NextResponse.json(
            { error: `No ASSESS sheet found. Sheets present: ${wb.SheetNames.join(', ')}` },
            { status: 400 }
          );
        }
        const { range } = limitedRange(assess);
        const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(assess, range ? { range } : {});
        try {
          pm = structureItac(rows, plantId, file.name);
        } catch {
          const ids = listPlantIds(rows, plantId);
          return NextResponse.json(
            {
              error: `Assessment '${plantId}' not found in ${file.name}.`,
              matching_ids: ids.sample,
              matching_count: ids.total,
            },
            { status: 404 }
          );
        }
      }
    } else if (connector === 'equipment') {
      // An equipment list adds energy to the steps of an EXISTING case, joined
      // on the work center and using the hours the routing gave each step.
      const targetCaseId = parseId(form.get('target_case_id'));
      if (!targetCaseId) {
        return NextResponse.json(
          { error: 'An equipment list adds energy to the steps of an existing case: choose that case first.' },
          { status: 400 }
        );
      }
      const caseRow = await queryOne<any>(`SELECT project_id FROM case_table WHERE case_id = ?`, [targetCaseId]);
      if (!caseRow) return NextResponse.json({ error: 'Case not found' }, { status: 404 });
      const denied = await caseAccessDenied(userId, targetCaseId, 'editor', { notFound: 'Case not found' });
      if (denied) return denied;
      const comps = await query<any>(
        `SELECT c.component_id, c.component_name, c.component_type, c.description, c.labor_hours,
                c.parent_component_id, p.component_name AS parent_name
           FROM component c
           LEFT JOIN component p ON p.component_id = c.parent_component_id
          WHERE c.case_id = ?`,
        [targetCaseId]
      );
      const steps: CaseStep[] = (comps as any[])
        .filter((c) => c.component_type === 'operation' || c.component_type === 'elemental_task')
        .map((c) => ({
          id: Number(c.component_id),
          name: String(c.component_name),
          // The routing wrote "Work center: X" on the step; else its parent group.
          workCenter:
            String(c.description ?? '').match(/Work center:\s*([^;\[\]]+)/i)?.[1]?.trim() ||
            c.parent_name ||
            null,
          hoursPerUnit: c.labor_hours != null ? Number(c.labor_hours) : null,
        }));
      let read: SheetRead | null = null;
      try {
        read = readSheet(buf, file.name, isEquipmentHeader, undefined, { firstRowIfUnknown: true });
      } catch (e: any) {
        return NextResponse.json(
          { error: `Could not open ${file.name} as a spreadsheet (${e?.message ?? 'unreadable file'}).` },
          { status: 400 }
        );
      }
      if (!read) {
        return NextResponse.json(
          { error: `No equipment table found in ${file.name}: it needs a work center column and a rated power column.` },
          { status: 400 }
        );
      }
      const r = await rolesFor(read);
      if (r instanceof NextResponse) return r;
      pm = structureEquipment(read.rows, file.name, {
        productName: (comps as any[]).find((c) => !c.parent_component_id)?.component_name ?? 'Product',
        steps,
        powerHints: read.powerHints,
        decimalComma: read.decimalComma,
        roles: r.roles,
        rolesFrom: r.from,
      });
      pm.notes.unshift(...read.notes);
      if (read.recognised < 2 && !Object.keys(r.roles).length) {
        pm.notes.push('This list needs a work center column and a rated power column: give each column its role under Columns, then Read again.');
      }
    } else {
      // LLM-structured connectors (sds / epd / routing): extract text → model.
      const { extractDocText } = await import('@/lib/ingest/extract-text');
      const { structureWithLLM } = await import('@/lib/ingest/llm-structure');
      let text = '';
      let pages: { total: number; read: number } | undefined;
      try {
        ({ text, pages } = await extractDocText(buf, file.name));
      } catch (e: any) {
        return NextResponse.json(
          { error: `Could not read text from ${file.name} (${e?.message ?? 'unreadable file'}).` },
          { status: 400 }
        );
      }
      if (!text || text.trim().length < 40) {
        return NextResponse.json(
          { error: 'Could not extract readable text (a scanned PDF may need OCR).' },
          { status: 400 }
        );
      }
      try {
        pm = await structureWithLLM(text, connector as 'sds' | 'epd' | 'routing', file.name);
      } catch (e: any) {
        return NextResponse.json({ error: e.message }, { status: 400 });
      }
      if (pages && pages.read < pages.total) {
        pm.notes.push(
          `Only the first ${pages.read} of ${pages.total} PDF pages were read; the rest of the document was not structured.`,
        );
      }
    }

    // Map against the live catalog, factor coverage included so the review
    // screen can warn about zero-factor matches before anything is created.
    // Only what the caller may use (ING-9, L3): the library and their own
    // custom substances; another user's private one is never a match or a
    // candidate, so its name and id never reach this response.
    const catalogSql = (scoped: boolean) =>
      `SELECT s.substance_id, s.substance_name, s.unit, s.category,
              COALESCE(fc.factor_count, 0) AS factor_count
       FROM substances s
       LEFT JOIN (
         SELECT substance_id, COUNT(*) AS factor_count
         FROM driver_impact_factors
         WHERE factor_value <> 0
         GROUP BY substance_id
       ) fc ON fc.substance_id = s.substance_id
       ${scoped ? 'WHERE s.is_custom = 0 OR s.created_by = ?' : ''}
       ORDER BY s.substance_id`;
    let substances: any[];
    try {
      substances = await query<any>(catalogSql(true), [userId]);
    } catch (err: any) {
      // No migrate-020: there are no custom substances, so every row is library.
      if (err?.code !== 'ER_BAD_FIELD_ERROR') throw err;
      substances = await query<any>(catalogSql(false));
    }
    if (!pm) {
      return NextResponse.json({ error: 'Nothing could be read from this document.' }, { status: 400 });
    }
    const plan = mapModel(pm, substances as CatalogSubstance[]);

    return NextResponse.json({ success: true, connector, plant_id: plantId, plan, column_map: columnMap, reads_left: readsLeft });
  } catch (error: any) {
    if (isAuthError(error)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    console.error('Ingest preview error:', error);
    return NextResponse.json({ error: 'Failed to build ingestion preview' }, { status: 500 });
  }
}
