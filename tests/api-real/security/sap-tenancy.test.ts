/**
 * One SAP connection per deployment belongs to one company (doc 15 R6.9, gap 1), through the /w route against the
 * real database. The settings name the company (SAP_ORG_ID): it sees SAP as connected; another company's owner sees
 * "not connected" and their pull is refused before anything reaches SAP. Nothing here calls SAP.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, expectStatus } from '../support/api';
import { call } from '../support/http';
import { loadHandler } from '../support/routes';
import { createUser, type TestUser } from '../support/users';

const w = async (u: TestUser, method: 'GET' | 'POST', path: string[], json?: unknown) =>
  call(await loadHandler('/api/w/[[...path]]', method), method, `/api/w/${path.join('/')}`, { token: u.token, json, params: { path } as any });

const SAP = { SAP_BASE_URL: 'https://sap.example.invalid', SAP_USER: 'READONLY', SAP_PASSWORD: 'not-a-real-password' };

afterEach(() => vi.unstubAllEnvs());

describe('SAP belongs to the company the settings name', () => {
  it('the named company sees SAP connected; another company sees it not connected and its pull is refused', async () => {
    const mine = await createUser('sapmine', { company: 'SAP Owner Plating' });
    const theirs = await createUser('saptheirs', { company: 'Other Plating' });
    const myOrg = expectStatus(await api.get('/api/orgs', { token: mine.token }), 200, 'orgs').json.current.org_id;
    for (const u of [mine, theirs]) expectStatus(await w(u, 'GET', []), 200, 'open the books');
    for (const [k, v] of Object.entries({ ...SAP, SAP_ORG_ID: String(myOrg) })) vi.stubEnv(k, v);

    expect((await w(mine, 'GET', ['connect', 'sap'])).json).toEqual({ connected: true, may_pull: true });
    expect((await w(theirs, 'GET', ['connect', 'sap'])).json).toEqual({ connected: false, may_pull: true });
    const pull = await w(theirs, 'POST', ['connect', 'sap'], {});
    expect(pull.status).toBe(400);
    expect(pull.json.error).toMatch(/^SAP is not connected, so nothing was pulled/);
  });

  it('in production, settings that name no company serve none', async () => {
    const u = await createUser('sapnobody');
    expectStatus(await w(u, 'GET', []), 200, 'open the books');
    for (const [k, v] of Object.entries(SAP)) vi.stubEnv(k, v);
    vi.stubEnv('NODE_ENV', 'production');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await w(u, 'GET', ['connect', 'sap'])).json.connected).toBe(false);
    expect((await w(u, 'POST', ['connect', 'sap'], {})).status).toBe(400);
    warn.mockRestore();
  });
});
