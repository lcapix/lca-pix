/**
 * An organisation's data, exported and deleted (V2 Phase 8), against
 * Postgres. Two organisations, each with a project world (two cases, a
 * five-level tree, a flow on each leaf; tests/db/support/world.ts) and set-up
 * books; the walk must take all of one and none of the other, never a
 * person's account or shared reference data, and the delete must leave the
 * other untouched.
 */
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connect, rows } from './support/db';
import { seedWorld, type World } from './support/world';
import { openFiscalYear, postEntry, seedChart } from '@/lib/ledger/books';
import { seedSite } from '@/lib/ledger/sites';
import { ensureControlAccounts } from '@/lib/ledger/payables';
import { deleteOrg, exportOrg, orgData } from '@/lib/org-data';

type Conn = Awaited<ReturnType<typeof connect>>;
let conn: Conn;
let a: World;
let b: World;
let orgA: number;
let orgB: number;

async function asOrg<T>(org: number, fn: () => Promise<T>): Promise<T> {
  await conn.beginTransaction();
  try {
    await conn.query(`SELECT set_config('app.org_id', ?, true), set_config('app.user_id', ?, true)`, [String(org), String(org === orgA ? a.ownerId : b.ownerId)]);
    const out = await fn();
    await conn.commit();
    return out;
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  }
}
const c = () => conn as any;

async function books(org: number) {
  await asOrg(org, async () => {
    await seedChart(c(), org);
    await seedSite(c(), org);
    await ensureControlAccounts(c(), org);
    await openFiscalYear(c(), org, 2025);
    const [cash] = await rows(conn, `SELECT account_id FROM gl_accounts WHERE org_id = ? AND account_number = '1000'`, [org]);
    const [eq] = await rows(conn, `SELECT account_id FROM gl_accounts WHERE org_id = ? AND account_number = '3000'`, [org]);
    await postEntry(c(), org, { postingDate: '2025-01-02', memo: 'Owner puts money in', lines: [{ accountId: cash.account_id, debit: '1.00' }, { accountId: eq.account_id, credit: '1.00' }] });
  });
}

/** Rows each table holds for an organisation, by org_id where it has one. */
async function census(org: number) {
  const tables = await rows(conn, `SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'org_id' AND table_name <> 'org_deletions' ORDER BY 1`);
  const out: Record<string, number> = {};
  for (const t of tables) out[t.table_name] = Number((await rows(conn, `SELECT COUNT(*)::int AS n FROM "${t.table_name}" WHERE org_id = ?`, [org]))[0].n);
  return out;
}

beforeAll(async () => {
  conn = await connect();
  a = await seedWorld(conn);
  b = await seedWorld(conn);
  orgA = (await rows(conn, `SELECT org_id FROM project WHERE project_id = ?`, [a.projectId]))[0].org_id;
  orgB = (await rows(conn, `SELECT org_id FROM project WHERE project_id = ?`, [b.projectId]))[0].org_id;
  await books(orgA);
  await books(orgB);
  // An import saved onto one of A's cases, with a note the reader wrote (migrate-230).
  await rows(conn, `INSERT INTO import_runs (case_id, connector, source_file, notes, created_by) VALUES (?, 'bom', 'parts_list.csv', ?::jsonb, ?)`, [
    a.cases[0].caseId,
    JSON.stringify(['Not read, by your column roles: "short name".']),
    a.ownerId,
  ]);
});

afterAll(async () => {
  await b?.cleanup();
  await conn?.end();
});

describe('the walk', () => {
  it("takes the organisation's tables and everything under its projects, and nothing of the other's, no account, no reference data", async () => {
    const { tables } = await asOrg(orgA, () => orgData(c(), orgA));
    expect(tables.get('project')!.map((p) => p.project_id)).toEqual([a.projectId]);
    expect(tables.get('case_table')!.map((r) => r.case_id).sort()).toEqual(a.cases.map((x) => x.caseId).sort());
    expect(tables.get('component')!.length).toBe(10);
    expect(tables.get('flows')!.map((f) => f.flow_id).sort()).toEqual(a.cases.map((x) => x.flowId).sort());
    expect(tables.get('project_members')!.map((m) => m.user_id).sort()).toEqual([a.ownerId, a.memberId].sort());
    expect(tables.get('journal_entries')!.length).toBe(1);
    expect(tables.get('import_runs')!.map((r) => [r.case_id, r.source_file])).toEqual([[a.cases[0].caseId, 'parts_list.csv']]);
    for (const t of ['account', 'substances', 'org_deletions']) expect(tables.has(t)).toBe(false);
    for (const [t, list] of tables) for (const r of list) if ('org_id' in r) expect([t, r.org_id]).toEqual([t, orgA]);
  });

  it('the export: a ZIP of JSON Lines a table, its manifest counting each', async () => {
    const out = await asOrg(orgA, () => exportOrg(c(), orgA));
    const buf = out.zip;
    const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    const files = new Map<string, string>();
    let at = buf.readUInt32LE(end + 16);
    for (let i = 0; i < buf.readUInt16LE(end + 10); i++) {
      const size = buf.readUInt32LE(at + 20);
      const nameLen = buf.readUInt16LE(at + 28);
      const local = buf.readUInt32LE(at + 42);
      const dataAt = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      files.set(buf.subarray(at + 46, at + 46 + nameLen).toString('utf8'), inflateRawSync(buf.subarray(dataAt, dataAt + size)).toString('utf8'));
      at += 46 + nameLen;
    }
    const manifest = JSON.parse(files.get('manifest.json')!);
    expect(manifest.organisation.org_id).toBe(orgA);
    // The schema the export was taken under: the last migration applied.
    expect(manifest.schema).toBe(readdirSync(path.join(process.cwd(), 'db', 'pg', 'migrations')).filter((f) => /^migrate-\d+-.*\.sql$/.test(f)).sort().pop());
    for (const [t, n] of Object.entries(manifest.tables) as Array<[string, number]>) {
      const text = files.get(`tables/${t}.jsonl`)!;
      expect([t, text === '' ? 0 : text.trimEnd().split('\n').length]).toEqual([t, n]);
    }
    expect(JSON.parse(files.get('tables/flows.jsonl')!.split('\n')[0]).unit).toBe('kWh');
  });
});

describe('delete', () => {
  it("removes every row of the organisation and its projects, keeps the other's and both people's accounts, and records the counts", async () => {
    const before = await census(orgB);
    const gone = await asOrg(orgA, () => deleteOrg(c(), orgA, a.ownerId));
    expect(gone!.rows_deleted).toMatchObject({ project: 1, case_table: 2, component: 10, import_runs: 1, journal_entries: 1, organizations: 1 });
    expect(Object.values(await census(orgA)).every((n) => n === 0)).toBe(true);
    for (const t of ['case_table', 'component', 'flows']) {
      const ids = t === 'case_table' ? a.cases.map((x) => x.caseId) : t === 'flows' ? a.cases.map((x) => x.flowId) : a.cases.flatMap((x) => x.componentIds);
      const key = t === 'case_table' ? 'case_id' : t === 'flows' ? 'flow_id' : 'component_id';
      expect(await rows(conn, `SELECT 1 FROM ${t} WHERE ${key} = ANY(?)`, [ids])).toEqual([]);
    }
    expect(await census(orgB)).toEqual(before);
    expect((await rows(conn, `SELECT COUNT(*)::int AS n FROM account WHERE id IN (?, ?)`, [a.ownerId, a.memberId]))[0].n).toBe(2);
    const [record] = await rows(conn, `SELECT org_id, deleted_by, rows_deleted FROM org_deletions WHERE org_id = ?`, [orgA]);
    expect(record).toMatchObject({ org_id: orgA, deleted_by: a.ownerId });
    expect(record.rows_deleted.project).toBe(1);
  });
});
