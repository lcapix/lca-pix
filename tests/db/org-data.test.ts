/**
 * An organisation's data, exported and deleted (V2 Phase 8), against
 * Postgres. Two organisations, each with an owner and a member
 * (tests/db/support/world.ts), set-up books and a custom substance of the
 * owner's; the export must take all of one and none of the other, never a
 * person's account or shared reference data, and the delete must leave the
 * other untouched. Every table that hangs under the organisation's rows
 * carries org_id, so a table added later is never missed.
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
  orgA = a.orgId;
  orgB = b.orgId;
  await books(orgA);
  await books(orgB);
});

afterAll(async () => {
  await b?.cleanup();
  await conn?.end();
});

describe('the walk', () => {
  it("takes the organisation's tables, and nothing of the other's, no account, no reference data", async () => {
    const { tables } = await asOrg(orgA, () => orgData(c(), orgA));
    expect(tables.get('organizations')!.map((o) => o.org_id)).toEqual([orgA]);
    expect(tables.get('org_members')!.map((m) => m.user_id).sort()).toEqual([a.ownerId, a.memberId].sort());
    expect(tables.get('journal_entries')!.length).toBe(1);
    expect(tables.get('gl_accounts')!.length).toBeGreaterThan(0);
    for (const t of ['account', 'substances', 'org_deletions']) expect(tables.has(t)).toBe(false);
    for (const [t, list] of tables) for (const r of list) if ('org_id' in r) expect([t, r.org_id]).toEqual([t, orgA]);
  });

  it('every table that refers to an organisation\'s rows carries org_id itself (only a person\'s account points at one)', async () => {
    const under = await rows(
      conn,
      `SELECT DISTINCT cl.relname AS child, pl.relname AS parent
         FROM pg_constraint k
         JOIN pg_class cl ON cl.oid = k.conrelid JOIN pg_namespace n ON n.oid = cl.relnamespace AND n.nspname = 'public'
         JOIN pg_class pl ON pl.oid = k.confrelid
        WHERE k.contype = 'f'
          AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = pl.relname AND column_name = 'org_id')
          AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = cl.relname AND column_name = 'org_id')
        ORDER BY 1, 2`,
    );
    // account.current_org_id: the organisation a person is looking at, a person's row and never the organisation's.
    expect(under).toEqual([{ child: 'account', parent: 'organizations' }]);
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
    expect(JSON.parse(files.get('tables/journal_entries.jsonl')!.split('\n')[0]).memo).toBe('Owner puts money in');
  });
});

describe('delete', () => {
  it("removes every row of the organisation, keeps the other's and both people's accounts, and records the counts", async () => {
    const before = await census(orgB);
    const gone = await asOrg(orgA, () => deleteOrg(c(), orgA, a.ownerId));
    expect(gone!.rows_deleted).toMatchObject({ org_members: 2, journal_entries: 1, organizations: 1 });
    expect(Object.values(await census(orgA)).every((n) => n === 0)).toBe(true);
    expect(await census(orgB)).toEqual(before);
    expect((await rows(conn, `SELECT COUNT(*)::int AS n FROM account WHERE id IN (?, ?)`, [a.ownerId, a.memberId]))[0].n).toBe(2);
    const [record] = await rows(conn, `SELECT org_id, deleted_by, rows_deleted FROM org_deletions WHERE org_id = ?`, [orgA]);
    expect(record).toMatchObject({ org_id: orgA, deleted_by: a.ownerId });
    expect(record.rows_deleted.journal_entries).toBe(1);
  });
});
