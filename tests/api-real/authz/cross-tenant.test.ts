/**
 * Cross-tenant IDOR probes.
 *
 * Sweep: every id-bearing row of the permissions matrix is replayed
 *   - by userB (owner of Q, not a member of P) with P's ids, and
 *   - by P's owner with Q's ids (every P handle pointed at Q's resource),
 * and must answer 404 with a body that names nothing of the other tenant,
 * and write nothing.
 *
 * The body-borne probes (a parent step, a substance, a source case, an attach
 * step, a run override, legacy case ids, a document, a member, each from the
 * other tenant) were all on V1's study routes and left with them (doc 18,
 * 2026-12-14).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { call } from '../support/http';
import { loadHandler } from '../support/routes';
import { tableChecksums } from '../support/db';
import { buildRowRequest, loadPermissions, type PermissionRow } from '../support/permissions';
import { buildWorld, type World } from '../support/world';

const { rows } = loadPermissions();
const idRows = rows.filter((r) => Object.keys(r.params ?? {}).length > 0 || /^(body|form)\./.test(r.primary ?? ''))
  // A partner system's token opens these, never a person's session: another company's partner, the same sweep, is in security/pact.test.ts.
  .filter((r) => !r.path.startsWith('/api/pact/'));

let w: World;
let qOverrides: Record<string, number>;

beforeAll(async () => {
  w = await buildWorld();
  qOverrides = {
    // Q's organisation (userB's own): P's owner is not a member of it.
    '$P.org': w.Q.org,
    // userB's books: P's owner reaches none of them.
    '$P.books.account': w.Q.books.account,
    '$P.books.payable': w.Q.books.payable,
    '$P.books.entry': w.Q.books.entry,
    '$P.books.period': w.Q.books.period,
    '$P.books.facility': w.Q.books.facility,
    '$P.books.costCenter': w.Q.books.costCenter,
    '$P.books.meter': w.Q.books.meter,
    '$P.books.plantAccount': w.Q.books.plantAccount,
    '$P.books.cash': w.Q.books.cash,
    '$P.books.salesTax': w.Q.books.salesTax,
    '$P.books.revenue': w.Q.books.revenue,
    '$P.books.vendor': w.Q.books.vendor,
    '$P.books.customer': w.Q.books.customer,
    '$P.books.eurBank': w.Q.books.eurBank,
    '$P.books.usdBank': w.Q.books.usdBank,
    '$P.books.bill': w.Q.books.bill,
    '$P.books.voidBill': w.Q.books.voidBill,
    '$P.books.invoice': w.Q.books.invoice,
    '$P.books.payment': w.Q.books.payment,
    '$P.books.chequePayment': w.Q.books.chequePayment,
    '$P.books.bankLine': w.Q.books.bankLine,
    '$P.books.utilityVendor': w.Q.books.utilityVendor,
    '$P.books.utilityBill': w.Q.books.utilityBill,
    '$P.books.rateCard': w.Q.books.rateCard,
    '$P.books.item': w.Q.books.item,
    '$P.books.location': w.Q.books.location,
    '$P.books.asset': w.Q.books.asset,
    '$P.books.job': w.Q.books.job,
    '$P.books.run': w.Q.books.run,
    '$P.books.initiative': w.Q.books.initiative,
    '$P.books.orderVendor': w.Q.books.orderVendor,
    '$P.books.po': w.Q.books.po,
    '$P.books.obligation': w.Q.books.obligation,
    '$P.books.opBudget': w.Q.books.opBudget,
    '$P.books.original': w.Q.books.original,
    '$P.books.draft': w.Q.books.draft,
  };
});

async function probe(row: PermissionRow, direction: 'B->P' | 'owner->Q') {
  const fresh: Record<string, number> = {};
  if (direction === 'B->P' && row.fresh) fresh[row.fresh] = await w.fresh[row.fresh]();
  const caller = direction === 'B->P' ? 'userB' : 'owner';
  const { url, template, opts } = buildRowRequest(row, {
    w,
    caller,
    fresh,
    overrides: direction === 'owner->Q' ? qOverrides : undefined,
  });
  const handler = await loadHandler(template, row.method);
  const before = row.method !== 'GET' ? await tableChecksums() : null;
  const res = await call(handler, row.method, url, opts);
  expect(res.status, `${row.id} ${direction} ${row.method} ${url}: ${res.text.slice(0, 200)}`).toBe(404);
  if (row.not_found) expect(res.json).toEqual({ error: row.not_found });
  const secrets = direction === 'B->P' ? w.secretsOfP : w.secretsOfQ;
  for (const s of secrets) expect(res.text).not.toContain(s);
  if (before) expect(await tableChecksums(), `${row.id} ${direction}: nothing written`).toEqual(before);
}

describe('cross-tenant sweep over every id-bearing route', () => {
  it('covers the id-bearing rows', () => {
    // 29 since doc 18 took V1's project, case, component, flow and run rows (2026-12-14); all are books and company rows.
    expect(idRows.length).toBeGreaterThanOrEqual(29);
  });
  for (const row of idRows) {
    it(`${row.id} ${row.method} ${row.path}: userB with P's ids -> 404, nothing of P`, () => probe(row, 'B->P'));
    it(`${row.id} ${row.method} ${row.path}: P's owner with Q's ids -> 404, nothing of Q`, () => probe(row, 'owner->Q'));
  }
});
