/**
 * Phase 1 (silent failures): a read that fails is an error, never an empty
 * answer. Each route below used to catch every error around one read and go
 * on as if it found nothing; now it tolerates only a schema gap (an older
 * database without the column or table, lib/db-errors isSchemaGap) and lets
 * anything else fail the request. Each test plants one failing read. (The V1
 * case, step, project, run and export routes and their tests left with V1's
 * study code, doc 18, 2026-12-14.)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as auth from '@/lib/auth';
import * as db from '@/lib/db-helpers';
import { GET as statusGET } from '@/app/api/integrations/status/route';

vi.mock('@/lib/auth');
vi.mock('@/lib/db-helpers');

const dbDown = () => Object.assign(new Error('connect ECONNRESET 10.0.0.5:5432'), { code: 'ECONNRESET' });
const gap = (code: 'ER_BAD_FIELD_ERROR' | 'ER_NO_SUCH_TABLE' = 'ER_BAD_FIELD_ERROR') =>
  Object.assign(new Error('relation or column does not exist'), { code });

type Rule = [RegExp, () => unknown];
/** queryOne / query answer by SQL; the first matching rule wins, else null / []. */
function serve(one: Rule[], many: Rule[] = []) {
  vi.mocked(db.queryOne).mockImplementation(async (sql: string) => {
    for (const [re, answer] of one) if (re.test(sql)) return answer() as any;
    return null;
  });
  vi.mocked(db.query).mockImplementation(async (sql: string) => {
    for (const [re, answer] of many) if (re.test(sql)) return answer() as any;
    return [] as any;
  });
}
const fail = (err: () => Error) => () => {
  throw err();
};

const req = (url: string, init: RequestInit = {}) =>
  new Request(`http://t${url}`, {
    ...init,
    headers: { Authorization: 'Bearer x', 'Content-Type': 'application/json' },
  }) as any;

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(auth.requireAuth).mockResolvedValue(1);
  vi.mocked(db.execute).mockResolvedValue(1 as any);
});

describe('GET /api/integrations/status', () => {
  it('a failed read is a 500, not a dashboard of zeros', async () => {
    serve([[/FROM substances/, fail(dbDown)]]);
    const res = await statusGET(req('/api/integrations/status'));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toMatch(/ECONNRESET|10\.0\.0\.5/);
  });

  it('an older schema still reads as empty', async () => {
    serve([[/FROM substances/, fail(() => gap('ER_NO_SUCH_TABLE'))]], [[/FROM cost_rates/, fail(() => gap('ER_NO_SUCH_TABLE'))]]);
    const res = await statusGET(req('/api/integrations/status'));
    expect(res.status).toBe(200);
  });
});
