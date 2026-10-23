// POST /api/cases/[caseId]/changes/try: prove one change by a run (Magic
// Insights, 2026-10-22). The case is copied as a comparative case, the one
// change is made on the copy (its flow-built costs follow), and the copy is
// run, so the number on screen is a run's, not an estimate. Body:
// { kind: 'cut', flow_id, share } or { kind: 'swap', flow_id, to_substance_id }.

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { queryOne, transaction } from '@/lib/db-helpers';
import { requireAuth } from '@/lib/auth';
import { caseAccessDenied, isAuthError, projectAccessDenied } from '@/lib/route-guard';
import { parseId } from '@/lib/ids';
import { internalError, readJson } from '@/lib/http';
import { enforceRateLimit, RATE_LIMITS } from '@/lib/rate-limit';
import { canonicalizeRegion } from '@/lib/factor-selection';
import { buildGoalScope, canonicalMethod } from '@/lib/run-snapshot';
import { copyCaseInventory, copyCaseReferenceFields } from '@/lib/case-copy';
import { COLUMN_LIMITS, fitToColumn } from '@/lib/field-limits';
import { applyChange, CUT_SHARE } from '@/lib/changes/what-if';
import { execOn, refreshFlowCosts } from '@/lib/costs/flow-costs';
import { runCaseInTransaction } from '@/lib/runs/run-case';
import { FU_REASON, functionalUnitSet } from '@/lib/workspace/run-gate';
import { isClimate } from '@/lib/workspace/inventory';

const Body = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('cut'), flow_id: z.number().int().positive(), share: z.number().gt(0).lt(1).optional() }).strict(),
  z.object({ kind: z.literal('swap'), flow_id: z.number().int().positive(), to_substance_id: z.number().int().positive() }).strict(),
]);

export async function POST(request: NextRequest, { params }: { params: Promise<{ caseId: string }> }) {
  try {
    const userId = await requireAuth(request);
    const caseId = parseId((await params).caseId);
    const source = await queryOne<any>(`SELECT * FROM case_table WHERE case_id = ?`, [caseId]);
    if (!source) return NextResponse.json({ error: 'Case not found' }, { status: 404 });
    // Like Duplicate: reach the case, and may make cases in its project.
    const denied =
      (await caseAccessDenied(userId, caseId, undefined, { notFound: 'Case not found' })) ??
      (await projectAccessDenied(userId, Number(source.project_id), 'editor', { notFound: 'Case not found' }));
    if (denied) return denied;
    const limited = await enforceRateLimit(RATE_LIMITS.assessments, [userId]);
    if (limited) return limited;

    const json = await readJson(request);
    if (!json.ok) return json.response;
    const parsed = Body.safeParse(json.body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'body: { kind: "cut", flow_id, share } or { kind: "swap", flow_id, to_substance_id }' }, { status: 400 });
    }
    const change = parsed.data;

    // The flow is this case's, and a swap stays in its family (the catalogue's variant_of).
    const flow = await queryOne<any>(
      `SELECT f.flow_id, f.component_id, c.component_name, s.substance_id, s.substance_name, s.variant_of
         FROM flows f JOIN component c ON c.component_id = f.component_id JOIN substances s ON s.substance_id = f.substance_id
        WHERE f.flow_id = ? AND c.case_id = ?`,
      [change.flow_id, caseId],
    );
    if (!flow) return NextResponse.json({ error: 'flow_id: not a flow of this case' }, { status: 400 });
    let label: string;
    if (change.kind === 'swap') {
      const family = flow.variant_of ?? flow.substance_id;
      const to = await queryOne<any>(
        `SELECT substance_id, substance_name FROM substances
          WHERE substance_id = ? AND (variant_of = ? OR substance_id = ?) AND is_custom = 0`,
        [change.to_substance_id, family, family],
      );
      if (!to || Number(to.substance_id) === Number(flow.substance_id)) {
        return NextResponse.json({ error: 'to_substance_id: another substance in the same family' }, { status: 400 });
      }
      label = `Swap ${flow.substance_name} for ${to.substance_name} in ${flow.component_name}`;
    } else {
      label = `Use ${Math.round((change.share ?? CUT_SHARE) * 100)}% less ${flow.substance_name} in ${flow.component_name}`;
    }

    // A new comparative case named after the change (a number added if the name is taken).
    const C = COLUMN_LIMITS.case_table;
    const base = fitToColumn(label, { kind: 'chars', max: C.case_name.max - 4 });
    let name = base;
    for (let n = 2; await queryOne<any>(
      `SELECT case_id FROM case_table WHERE project_id = ? AND LOWER(TRIM(case_name)) = LOWER(TRIM(?)) LIMIT 1`,
      [source.project_id, name],
    ); n++) name = `${base} (${n})`;

    const copy = await transaction(async (conn) => {
      const [ins]: any = await conn.query(
        `INSERT INTO case_table (project_id, created_by, parent_case_id, case_name, case_type, description, region_code)
         VALUES (?, ?, ?, ?, 'comparative', ?, ?)`,
        [source.project_id, userId, caseId, name, fitToColumn(`Magic Insights: ${label}`, C.description), source.region_code ?? null],
      );
      const newCaseId = Number(ins.insertId);
      await copyCaseReferenceFields(conn, source, newCaseId);
      const copied = await copyCaseInventory(conn, caseId, newCaseId);
      const newFlowId = copied.flowIds.get(Number(flow.flow_id))!;
      await applyChange(execOn(conn), { ...change, flow_id: newFlowId });
      await refreshFlowCosts(execOn(conn), copied.stepIds.get(Number(flow.component_id))!, userId);
      return { caseId: newCaseId };
    });

    // Run the copy, as Run Assessment would: the study's method, the case's
    // region, and the functional unit it needs.
    const project = await queryOne<any>(`SELECT * FROM project WHERE project_id = ?`, [source.project_id]);
    const caseRow = await queryOne<any>(`SELECT * FROM case_table WHERE case_id = ?`, [copy.caseId]);
    const body = { success: true, case_id: copy.caseId, case_name: name, label };
    if (project && 'functional_unit' in project && !functionalUnitSet(project.functional_unit)) {
      return NextResponse.json({ ...body, run_id: null, run_refused: FU_REASON }, { status: 201 });
    }
    const method = canonicalMethod(project?.lcia_method || 'CML 2001') ?? 'CML 2001';
    const region = canonicalizeRegion(source.region_code || project?.region_code || 'Global');
    const run = await transaction((conn) =>
      runCaseInTransaction(conn, {
        caseId: copy.caseId,
        caseName: name,
        runName: 'Magic Insights change',
        method,
        regionCode: region,
        userId,
        goalScope: buildGoalScope(project, caseRow),
      }),
    );
    const climate = run.lcaResult.total_impacts.find((t) => isClimate(t.category_name));
    return NextResponse.json(
      { ...body, run_id: run.runId, climate: climate ? { value: climate.impact_value, unit: climate.unit } : null },
      { status: 201 },
    );
  } catch (error: any) {
    if (isAuthError(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    return internalError('changes try', 'Could not try the change', error);
  }
}
