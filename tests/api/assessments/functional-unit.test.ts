/**
 * The run route applies the one run rule too (2026-10-22): the Run buttons
 * refuse a case whose study has no functional unit, and so does the route,
 * before the engine runs or anything is written.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { POST } from '@/app/api/cases/[caseId]/assessments/route';
import * as auth from '@/lib/auth';
import * as db from '@/lib/db-helpers';
import * as engine from '@/lib/lca-engine';
import { FU_REASON } from '@/lib/workspace/run-gate';

vi.mock('@/lib/auth');
vi.mock('@/lib/db-helpers');
vi.mock('@/lib/lca-engine');

const run = () =>
  POST(
    new Request('http://t/api/cases/3/assessments', {
      method: 'POST',
      headers: { Authorization: 'Bearer x', 'Content-Type': 'application/json' },
      body: JSON.stringify({ calculation_method: 'CML 2001', region_code: 'US' }),
    }) as any,
    { params: Promise.resolve({ caseId: '3' }) } as any,
  );

function world(functionalUnit: string | null | undefined) {
  vi.mocked(auth.requireAuth).mockResolvedValue(1);
  vi.mocked(auth.checkProjectAccess).mockResolvedValue(true);
  vi.mocked(db.queryOne).mockImplementation(async (sql: string) => {
    if (/SELECT case_id, project_id/.test(sql)) return { case_id: 3, project_id: 5, created_by: 1 } as any;
    if (/SELECT project_id, case_name FROM case_table/.test(sql)) return { project_id: 5, case_name: 'Base' } as any;
    if (/SELECT \* FROM project/.test(sql)) return (functionalUnit === undefined ? { project_id: 5 } : { project_id: 5, functional_unit: functionalUnit }) as any;
    if (/SELECT \* FROM case_table/.test(sql)) return { case_id: 3 } as any;
    return null;
  });
  vi.mocked(db.transaction).mockImplementation(async (cb: any) =>
    cb({ query: vi.fn(async (sql: string) => (/INSERT INTO assessment_runs/.test(sql) ? [{ insertId: 77 }] : [[]])) }),
  );
  vi.mocked(engine.calculateCaseImpacts).mockRejectedValue(new Error('the engine was reached'));
  vi.mocked(db.insert).mockResolvedValue(78);
}

beforeEach(() => vi.resetAllMocks());

describe('POST /api/cases/:id/assessments and the functional unit', () => {
  it.each([[''], ['   '], [null]])('refuses a study whose functional unit is %j, before the engine', async (fu) => {
    world(fu);
    const res = await run();
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(FU_REASON);
    expect(engine.calculateCaseImpacts).not.toHaveBeenCalled();
    expect(db.transaction).not.toHaveBeenCalled();
  });

  it('a study with a functional unit goes on to the engine', async () => {
    world('1 mug');
    await run();
    expect(engine.calculateCaseImpacts).toHaveBeenCalled();
  });

  it('a database without the column runs as before', async () => {
    world(undefined);
    await run();
    expect(engine.calculateCaseImpacts).toHaveBeenCalled();
  });
});
