/**
 * F37. Organisations (V2 Phase 2a, migrate-200), against the real database.
 * A new account has its own organisation (named after its company) as its
 * current one; only an owner or admin changes its settings; a person switches
 * only to an organisation they belong to (joined by invitation, R6.6). V1's
 * project cases left with V1's study tables (doc 18, 2026-12-14).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { api } from '../support/api';
import { inviteAndAccept } from '../support/orgs';
import { createUser, type TestUser } from '../support/users';

let ana: TestUser;
let ben: TestUser;
let anaOrg: number;
let benOrg: number;

beforeAll(async () => {
  ana = await createUser('org-ana', { company: 'Acme Plating' });
  ben = await createUser('org-ben');
});

describe('F37 organisations', () => {
  it('a new account starts in its own organisation, named after its company', async () => {
    const res = await api.get('/api/orgs', { token: ana.token });
    expect(res.status, res.text).toBe(200);
    expect(res.json.current).toMatchObject({ org_name: 'Acme Plating', org_role: 'owner' });
    expect(res.json.orgs).toHaveLength(1);
    anaOrg = res.json.current.org_id;
    benOrg = (await api.get('/api/orgs', { token: ben.token })).json.current.org_id;
    expect(benOrg).not.toBe(anaOrg);
  });

  it('settings: the owner changes them; they hold; a bad value is refused', async () => {
    const put = await api.put('/api/orgs/current/settings', { token: ana.token, json: { currency: 'EUR', discount_rate: 0.07, fiscal_year_start_month: 4 } });
    expect(put.status, put.text).toBe(200);
    expect(put.json.settings).toMatchObject({ org_id: anaOrg, currency: 'EUR', discount_rate: 0.07, fiscal_year_start_month: 4 });
    expect((await api.get('/api/orgs/current/settings', { token: ana.token })).json.settings.currency).toBe('EUR');
    expect((await api.put('/api/orgs/current/settings', { token: ana.token, json: { discount_rate: 7 } })).status).toBe(400);
    expect((await api.put('/api/orgs/current/settings', { token: ana.token, json: { currency: 'euro' } })).status).toBe(400);
  });

  it('switching: only to an organisation you belong to', async () => {
    expect((await api.post('/api/orgs/current', { token: ben.token, json: { org_id: anaOrg } })).status).toBe(404);
    // Ana invites Ben as a member and he accepts: he belongs to her organisation, and may switch to it.
    await inviteAndAccept(ana, ben, 'member');
    await api.post('/api/orgs/current', { token: ben.token, json: { org_id: benOrg } });
    const sw = await api.post('/api/orgs/current', { token: ben.token, json: { org_id: anaOrg } });
    expect(sw.status, sw.text).toBe(200);
    expect(sw.json.current).toMatchObject({ org_id: anaOrg, org_role: 'member' });
    // A member is not an owner or admin: settings stay the owner's to change.
    expect((await api.put('/api/orgs/current/settings', { token: ben.token, json: { currency: 'USD' } })).status).toBe(403);
    expect((await api.get('/api/orgs/current/settings', { token: ben.token })).json.settings.currency).toBe('EUR');
  });
});
