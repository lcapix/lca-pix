/**
 * F52. The accountant, wages, and an organisation's data (V2 Phase 8, D8),
 * through the routes against the real database:
 *  - the owner invites an accountant and an admin by email and they join by
 *    accepting (doc 15 R6.6); the
 *    accountant works in the books (the trial balance, the year-end set) but
 *    does not set them up, change their settings, manage people, export or
 *    delete the organisation;
 *  - only the owner decides who sees wages and whether payroll is kept as
 *    totals; a payroll journal line by line comes only from a role that sees
 *    wages, and as totals from any books role. The journal sent is RFC 4180's
 *    own example (it has no amounts, so the importer refuses it, 400): no
 *    payroll journal is made up, so reaching the importer is what is tested;
 *  - a role taken away closes the books; the owner exports everything as JSON
 *    Lines and deletes the organisation only with its name typed back.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { api, expectStatus } from '../support/api';
import { createUser, uniqueEmail, type TestUser } from '../support/users';
import { inviteAndAccept, invitationTokenFor } from '../support/orgs';
import { parkedPost } from '../support/parked';
import { call } from '../support/http';
import { loadHandler } from '../support/routes';

// The /w screens' routes are catch-alls, loaded by their files (as the matrix loads R249 to R253).
const w = async (u: TestUser, method: 'GET' | 'POST', path: string[], json?: unknown, area: 'w' | 'w/plant-map' = 'w') =>
  call(await loadHandler(`/api/${area}/[[...path]]`, method), method, `/api/${area}/${path.join('/')}`, { token: u.token, json, params: { path } as any });

let owner: TestUser;
let accountant: TestUser;
let admin: TestUser;
let orgId: number;
let orgName: string;
const as = (u: TestUser) => ({
  get: (url: string) => api.get(url, { token: u.token }),
  post: (url: string, json?: unknown) => api.post(url, { token: u.token, json }),
  put: (url: string, json: unknown) => api.put(url, { token: u.token, json }),
  patch: (url: string, json: unknown) => api.patch(url, { token: u.token, json }),
  delete: (url: string, json?: unknown) => api.delete(url, { token: u.token, json }),
});

function rfc4180(): FormData {
  const fd = new FormData();
  fd.append('file', new File(['field_name,field_name,field_name\r\naaa,bbb,ccc\r\nzzz,yyy,xxx\r\n'], 'journal.csv', { type: 'text/csv' }));
  fd.append('map', JSON.stringify({ account: 'field_name', debit: 'field_name', credit: 'field_name' }));
  fd.append('pay_date', '2025-01-31');
  return fd;
}

beforeAll(async () => {
  owner = await createUser('roles-owner', { company: 'Roles Flow Plating' });
  accountant = await createUser('roles-accountant');
  admin = await createUser('roles-admin');
  const org = expectStatus(await as(owner).get('/api/orgs'), 200, 'orgs').json.current;
  orgId = org.org_id;
  orgName = org.org_name;
  await parkedPost(owner.token, '/api/books'); // R6.1: POST /api/books is on v2-parked (support/parked.ts)
});

describe('F52 people and roles', () => {
  it('the owner invites an accountant and an admin; they join by accepting; any address gets the same answer; a member is 409', async () => {
    const sent = expectStatus(await as(owner).post('/api/orgs/members', { email: accountant.email, org_role: 'accountant' }), 202, 'invite accountant').json;
    expect(sent.invitation).toMatchObject({ email: accountant.email, org_role: 'accountant' });
    // Invited is not joined (R6.6, gap 8): nobody is in until they accept.
    expect((await as(owner).get('/api/orgs/members')).json.members.map((m: any) => m.org_role)).toEqual(['owner']);
    const joined = expectStatus(await as(accountant).post('/api/invitations/accept', { token: await invitationTokenFor(accountant.email) }), 200, 'accept').json.org;
    expect(joined).toMatchObject({ org_id: orgId, org_role: 'accountant' });
    await inviteAndAccept(owner, admin, 'admin');
    // An address with no account gets the same answer as one with an account: nothing says who has one.
    const unknown = await as(owner).post('/api/orgs/members', { email: uniqueEmail('nobody-roles'), org_role: 'member' });
    expect(unknown.status).toBe(202);
    expect(Object.keys(unknown.json).sort()).toEqual(Object.keys(sent).sort());
    expect(Object.keys(unknown.json.invitation).sort()).toEqual(Object.keys(sent.invitation).sort());
    expect((await as(owner).post('/api/orgs/members', { email: accountant.email, org_role: 'member' })).status).toBe(409);
    const list = expectStatus(await as(owner).get('/api/orgs/members'), 200, 'members').json.members;
    expect(list.map((m: any) => m.org_role)).toEqual(['owner', 'admin', 'accountant']);
    for (const u of [accountant, admin]) expectStatus(await as(u).post('/api/orgs/current', { org_id: orgId }), 200, 'switch');
  });

  it('the accountant works in the books, but does not set them up, change settings, manage people, export or delete', async () => {
    const acc = as(accountant);
    // R6.1 (doc 15): the trial balance and POST /api/books are on v2-parked; the entries answer to the same books check
    // (booksCaller). Who may set the books up on a first /w visit is R6.8's (roles in /w).
    expectStatus(await acc.get('/api/books/entries'), 200, 'entries');
    expectStatus(await acc.get('/api/books/year-end?fiscal_year=2025&format=json'), 200, 'year-end');
    expectStatus(await acc.get('/api/books/settings'), 200, 'settings read');
    const refusals: Array<[string, Promise<any>, number]> = [
      ['settings', acc.put('/api/books/settings', { allow_negative_stock: false }), 403],
      ['members', acc.get('/api/orgs/members'), 403],
      ['export', acc.post('/api/orgs/current/export', { password: accountant.password }), 403],
      ['delete', acc.delete('/api/orgs/current', { confirm_name: orgName, acknowledge_retention: true, password: accountant.password }), 403],
    ];
    for (const [what, p, status] of refusals) expect([what, (await p).status]).toEqual([what, status]);
    expect((await acc.put('/api/books/settings', { allow_negative_stock: false })).json.error).toBe("Only the organisation's owner or an admin can do this");
  });

  // R6.8 (doc 15 gap 11): inside /w the accountant does the daily work; the company's setup is the owner's or an admin's.
  it('in /w the accountant does not rename the company, pull from SAP or shape the plant map, but keeps its cost accounting', async () => {
    const refused = "Only the organisation's owner or an admin can do this";
    expectStatus(await w(owner, 'GET', []), 200, 'the owner opens the books (the first /w visit)');
    expect((await w(accountant, 'GET', [])).status).toBe(200);
    const rename = await w(accountant, 'POST', ['company'], { name: 'Renamed by the accountant' });
    expect(rename.status).toBe(403);
    expect(rename.json.error).toBe(refused);
    expect((await w(owner, 'GET', ['connect', 'sap'])).json.may_pull).toBe(true);
    expect((await w(accountant, 'GET', ['connect', 'sap'])).json.may_pull).toBe(false);
    expect((await w(accountant, 'POST', ['connect', 'sap'], {})).status).toBe(403);
    // The plant map: the agent is never asked for an accountant, and no place is added.
    expect((await w(owner, 'GET', [], undefined, 'w/plant-map')).json.may_shape).toBe(true);
    expect((await w(accountant, 'GET', [], undefined, 'w/plant-map')).json.may_shape).toBe(false);
    expect((await w(accountant, 'POST', ['propose'], {}, 'w/plant-map')).status).toBe(403);
    expect((await w(accountant, 'POST', ['save'], { run: 1, decisions: [] }, 'w/plant-map')).status).toBe(403);
    expect((await w(accountant, 'POST', ['places'], { name: 'Line 1', kind: 'line' }, 'w/plant-map')).status).toBe(403);
    const added = expectStatus(await w(admin, 'POST', ['places'], { name: 'Plating line', kind: 'line' }, 'w/plant-map'), 200, 'admin adds a line');
    const place = String(added.json.made);
    expect((await w(accountant, 'POST', ['places', place], { name: 'Renamed line' }, 'w/plant-map')).status).toBe(403);
    expect((await w(accountant, 'POST', ['places', place, 'retire'], {}, 'w/plant-map')).status).toBe(403);
    expect((await w(accountant, 'POST', ['places', place, 'drivers'], { basis: 'hour', label: 'Power' }, 'w/plant-map')).status).toBe(403);
    // Its cost accounting stays: the line's practical capacity, with where the hours come from.
    expectStatus(await w(accountant, 'POST', ['places', place, 'capacity'], { hours: '4000', source: 'Two shifts, 50 weeks' }, 'w/plant-map'), 200, 'accountant sets capacity');
    // The owner still renames the company.
    expectStatus(await w(owner, 'POST', ['company'], { name: orgName }), 200, 'owner renames');
  });

  it("a company's first /w visit sets its books up: the owner's or an admin's, never the accountant's", async () => {
    const owner2 = await createUser('roles-owner-unopened', { company: 'Roles Flow Unopened' });
    const early = await createUser('roles-accountant-early');
    const org2 = expectStatus(await as(owner2).get('/api/orgs'), 200, 'orgs').json.current.org_id;
    await inviteAndAccept(owner2, early, 'accountant');
    expectStatus(await as(early).post('/api/orgs/current', { org_id: org2 }), 200, 'switch');
    const waits = await w(early, 'GET', []);
    expect(waits.status).toBe(403);
    expect(waits.json.error).toBe("The company's owner or an admin opens its books first; then its accountant works in them");
    expect((await w(early, 'GET', [], undefined, 'w/plant-map')).status).toBe(403);
    expectStatus(await w(owner2, 'GET', []), 200, 'the owner opens the books');
    expectStatus(await w(early, 'GET', []), 200, 'then the accountant works in them');
  });

  it('only the owner decides who sees wages; line-by-line payroll is for those roles, totals for any books role', async () => {
    expect((await as(admin).put('/api/books/settings', { payroll_detail: 'totals' })).status).toBe(403);
    expect((await as(owner).put('/api/books/settings', { wage_roles: ['admin'] })).status).toBe(400);
    const lines = await api.post('/api/books/payroll-runs', { token: accountant.token, form: rfc4180() });
    expect([lines.status, lines.json.error]).toEqual([403, 'Only the roles that see wages bring in a payroll journal line by line; the owner can keep payroll as totals instead']);
    const set = expectStatus(await as(owner).put('/api/books/settings', { payroll_detail: 'totals' }), 200, 'totals').json.settings;
    expect([set.payroll_detail, set.wage_roles]).toEqual(['totals', ['owner', 'admin']]);
    // Kept as totals, the accountant reaches the importer, which refuses RFC 4180's example (no amounts).
    expect((await api.post('/api/books/payroll-runs', { token: accountant.token, form: rfc4180() })).status).toBe(400);
    expect(expectStatus(await as(owner).put('/api/books/settings', { wage_roles: ['owner', 'accountant'], payroll_detail: 'lines' }), 200, 'wage roles').json.settings.wage_roles).toEqual(['owner', 'accountant']);
    expect((await api.post('/api/books/payroll-runs', { token: accountant.token, form: rfc4180() })).status).toBe(400);
    expect((await api.post('/api/books/payroll-runs', { token: admin.token, form: rfc4180() })).status).toBe(403);
  });

  it('a role taken away closes the books; an admin cannot unmake an admin; removing a person ends their access', async () => {
    expect((await as(admin).patch(`/api/orgs/members/${admin.id}`, { org_role: 'member' })).status).toBe(403);
    expectStatus(await as(owner).patch(`/api/orgs/members/${accountant.id}`, { org_role: 'member' }), 200, 'demote');
    const closed = await as(accountant).get('/api/books/entries');
    expect([closed.status, closed.json.error]).toEqual([403, "Only the organisation's owner, an admin or its accountant can open its books"]);
    expectStatus(await as(admin).delete(`/api/orgs/members/${accountant.id}`), 200, 'remove');
    const theirs = expectStatus(await as(accountant).get('/api/orgs'), 200, 'orgs').json;
    expect(theirs.orgs.map((o: any) => o.org_id)).not.toContain(orgId);
    expect(theirs.current.org_id).not.toBe(orgId);
    expect((await as(owner).delete(`/api/orgs/members/${owner.id}`)).status).toBe(403);
  });
});

describe("F52 an organisation's data", () => {
  // R6.10 (doc 15 gap 4): both ask for the owner's password again; a session alone carries nothing away.
  it('the owner exports everything; deleting takes the name typed back, then the organisation is gone', async () => {
    expect((await as(owner).get('/api/orgs/current/export')).status).toBe(405);
    const unasked = await as(owner).post('/api/orgs/current/export', {});
    expect([unasked.status, unasked.json.code, unasked.json.field]).toEqual([400, 'password_needed', 'password']);
    const wrong = await as(owner).post('/api/orgs/current/export', { password: 'not-the-password-9' });
    expect([wrong.status, wrong.json.code]).toEqual([403, 'password_wrong']);
    const zip = await as(owner).post('/api/orgs/current/export', { password: owner.password });
    expect([zip.status, zip.headers.get('content-type')]).toEqual([200, 'application/zip']);
    expect(Buffer.from(zip.bytes).includes(Buffer.from('manifest.json'))).toBe(true);
    expect((await as(owner).delete('/api/orgs/current', { confirm_name: 'Not this one', acknowledge_retention: true, password: owner.password })).status).toBe(400);
    expect((await as(owner).delete('/api/orgs/current', { confirm_name: orgName, password: owner.password })).status).toBe(400);
    const noPassword = await as(owner).delete('/api/orgs/current', { confirm_name: orgName, acknowledge_retention: true });
    expect([noPassword.status, noPassword.json.code]).toEqual([400, 'password_needed']);
    const wrongPassword = await as(owner).delete('/api/orgs/current', { confirm_name: orgName, acknowledge_retention: true, password: 'not-the-password-9' });
    expect([wrongPassword.status, wrongPassword.json.code]).toEqual([403, 'password_wrong']);
    // Each wrong password is in the owner's security log, as what it was refused for.
    const log = expectStatus(await as(owner).get('/api/auth/security-events'), 200, 'log').json.events;
    expect(log.filter((e: any) => e.kind === 'sign_in.failed').map((e: any) => e.details.during)).toEqual(expect.arrayContaining(['export_company', 'delete_company']));
    const gone = expectStatus(await as(owner).delete('/api/orgs/current', { confirm_name: orgName, acknowledge_retention: true, password: owner.password }), 200, 'delete').json.deleted;
    expect(gone).toMatchObject({ org_id: orgId, org_name: orgName });
    expect(gone.rows_deleted.gl_accounts).toBeGreaterThan(0);
    // The admin is left with an organisation of their own; the owner too, made afresh: one, however many of the page's
    // requests arrive at once to find none (ensureOrg locks the account row; before, each could make one).
    expect(expectStatus(await as(admin).get('/api/orgs'), 200, 'orgs').json.orgs.map((o: any) => o.org_id)).not.toContain(orgId);
    const atOnce = await Promise.all(Array.from({ length: 6 }, () => as(owner).get('/api/orgs')));
    expect(atOnce.map((r) => r.status)).toEqual(Array(6).fill(200));
    const fresh = expectStatus(await as(owner).get('/api/orgs'), 200, 'orgs').json;
    expect(fresh.current.org_id).not.toBe(orgId);
    expect(fresh.orgs.map((o: any) => o.org_id)).toEqual([fresh.current.org_id]);
    expect(new Set(atOnce.map((r) => r.json.current.org_id))).toEqual(new Set([fresh.current.org_id]));
  });
});
