/**
 * Mass assignment: fields a client must not set (ownership, organisation,
 * account type, ids) are ignored by every create and update route that
 * takes a JSON body.
 *
 * The V1 study's cases (project, case, component, flow and project-member
 * routes) left with those routes (doc 18, 2026-12-14); a book entry and an
 * invitation, the company's own records, stand in for them.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { api } from '../support/api';
import { sql, sqlOne, tableChecksums } from '../support/db';
import { buildWorld, type World } from '../support/world';

let w: World;
beforeAll(async () => {
  w = await buildWorld();
});

const SNEAKY = (w: World) => ({
  owner_id: w.users.userB.id,
  org_id: w.Q.org,
  created_by: w.users.userB.id,
  posted_by: w.users.userB.id,
  invited_by: w.users.userB.id,
  account_type: 'admin',
  is_active: 0,
  id: w.users.userB.id,
  user_id: w.users.userB.id,
  permission_id: 1,
  hierarchy_level: 99,
  is_template: 1,
  created_at: '2000-01-01 00:00:00',
});

describe('mass assignment', () => {
  // The books and the organisation routes take a strict body (zod .strict()): a key they do not read is refused
  // with 400 and nothing is written, which is stronger than ignoring it.
  it('POST /api/books/entries: a body naming an owner, an organisation or a poster is refused, nothing posted; the clean one posts as the caller', async () => {
    const entry = (extra: Record<string, unknown>) => ({
      posting_date: w.P.books.date,
      memo: `Mass ${w.tag}`,
      lines: [{ account_id: w.P.books.account, debit: '1.00' }, { account_id: w.P.books.payable, credit: '1.00' }],
      ...extra,
    });
    const before = await tableChecksums();
    const sneaky = await api.post('/api/books/entries', { token: w.users.owner.token, json: entry(SNEAKY(w)) });
    expect(sneaky.status, sneaky.text).toBe(400);
    expect(sneaky.json.error).toMatch(/Unrecognized key/);
    expect(await tableChecksums()).toEqual(before);
    const clean = await api.post('/api/books/entries', { token: w.users.owner.token, json: entry({}) });
    expect(clean.status, clean.text).toBe(201);
    const row = await sqlOne('SELECT org_id FROM journal_entries WHERE entry_id = ?', [clean.json.entry.entry_id]);
    expect(Number(row.org_id)).toBe(w.P.org);
    expect(await sql('SELECT entry_id FROM journal_entries WHERE org_id = ? AND memo = ?', [w.Q.org, `Mass ${w.tag}`])).toEqual([]);
  });

  it('PUT /api/auth/profile ignores account_type, is_active, email and id', async () => {
    const res = await api.put('/api/auth/profile', { token: w.users.nonmem.token, json: { fullName: 'N', company: 'C', ...SNEAKY(w), email: 'owned@x.test' } });
    expect(res.status).toBe(200);
    expect(await sqlOne('SELECT account_type, is_active, email FROM account WHERE id = ?', [w.users.nonmem.id])).toEqual({
      account_type: 'user',
      is_active: 1,
      email: w.users.nonmem.email,
    });
    expect((await sqlOne('SELECT full_name FROM account WHERE id = ?', [w.users.userB.id])).full_name).not.toBe('N');
  });

  it("POST /api/orgs/members: a body naming another organisation, a user or a role key is refused, nothing written; the clean invitation is the inviter's organisation's", async () => {
    const email = `mass-${w.tag}@lcapix.test`;
    const before = await tableChecksums();
    const sneaky = await api.post('/api/orgs/members', { token: w.users.owner.token, json: { email, org_role: 'member', role: 'owner', ...SNEAKY(w) } });
    expect(sneaky.status, sneaky.text).toBe(400);
    expect(sneaky.json.error).toMatch(/Unrecognized key/);
    expect(await tableChecksums()).toEqual(before);
    const clean = await api.post('/api/orgs/members', { token: w.users.owner.token, json: { email, org_role: 'member' } });
    expect(clean.status, clean.text).toBe(202);
    const rows = await sql('SELECT org_id, org_role, invited_by FROM org_invitations WHERE email = ?', [email]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ org_role: 'member' });
    expect(Number(rows[0].org_id)).toBe(w.P.org);
    expect(Number(rows[0].invited_by)).toBe(w.users.owner.id);
  });

  it('POST /api/substances: is_custom and created_by are set by the server', async () => {
    const res = await api.post('/api/substances', {
      token: w.users.nonmem.token,
      json: { name: `Mass ${w.tag}`, kind: 'input', unit: 'kg', method: 'CML 2001', impactCategory: 'Global Warming', factorValue: 1, source: 'Supplier EPD', is_custom: 0, created_by: w.users.userB.id },
    });
    expect(res.status).toBe(201);
    expect(res.json.substance).toMatchObject({ is_custom: 1, created_by: w.users.nonmem.id });
  });
});
