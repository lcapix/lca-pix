/**
 * Suggestions on Plan (T7) through the route, by role: the owner and an admin may ask the expert, since asking sends the
 * plant's figures out; the accountant may decide and may not ask; a member opens none of it; another company sees its own.
 * With no key nothing is sent, whoever asks.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { api, expectStatus } from '../support/api';
import { inviteAndAccept } from '../support/orgs';
import { parkedPost } from '../support/parked';
import { call } from '../support/http';
import { loadHandler } from '../support/routes';
import { createUser, type TestUser } from '../support/users';

const PATH = '/api/w/expert', FILE = `${PATH}/[[...path]]`, SEEN = 'a'.repeat(64);
const DECIDE = { run: 999999, decisions: [{ suggestion: 999999, accept: true }] };
const who: Record<'owner' | 'admin' | 'accountant' | 'member' | 'outsider', TestUser> = {} as any;
const get = async (u?: TestUser) => call(await loadHandler(FILE, 'GET'), 'GET', PATH, { params: {}, ...(u ? { token: u.token } : {}) });
const post = async (u: TestUser | undefined, what: string, json: unknown) => call(await loadHandler(FILE, 'POST'), 'POST', `${PATH}/${what}`, { params: { path: [what] } as any, json, ...(u ? { token: u.token } : {}) });

beforeAll(async () => {
  who.owner = await createUser('expert-owner', { company: 'Expert Flow Plating' });
  who.outsider = await createUser('expert-outsider', { company: 'Another Expert Plating' });
  const orgId = expectStatus(await api.get('/api/orgs', { token: who.owner.token }), 200, 'orgs').json.current.org_id;
  await parkedPost(who.owner.token, '/api/books');
  for (const role of ['admin', 'accountant', 'member'] as const) {
    who[role] = await createUser(`expert-${role}`);
    await inviteAndAccept(who.owner, who[role], role);
    expectStatus(await api.post('/api/orgs/current', { token: who[role].token, json: { org_id: orgId } }), 200, 'switch');
  }
});

describe('Suggestions, by role', () => {
  it('no session is 401 and a member is 403, to read and to write', async () => {
    expect((await get()).status).toBe(401);
    expect((await get(who.member)).status).toBe(403);
    for (const [what, body] of [['work-out', {}], ['ask', { seen: SEEN }], ['save', DECIDE]] as const) {
      expect((await post(undefined, what, body)).status, `${what}, no session`).toBe(401);
      expect((await post(who.member, what, body)).status, `${what}, a member`).toBe(403);
    }
  });

  it('the accountant decides and does not ask; the owner and an admin may do both', async () => {
    const can: Record<string, unknown> = {};
    for (const role of ['owner', 'admin', 'accountant'] as const) can[role] = expectStatus(await get(who[role]), 200, role).json.can;
    expect(can).toEqual({ owner: { decide: true, ask: true }, admin: { decide: true, ask: true }, accountant: { decide: true, ask: false } });
    const refused = await post(who.accountant, 'ask', { seen: SEEN });
    expect([refused.status, refused.json.error]).toEqual([403, "Only the owner or an admin can ask the expert: it sends the plant's figures out."]);
    // Past the role check, nothing is there to save: refused for that, never 403.
    for (const role of ['owner', 'admin', 'accountant'] as const) expect([400, 409], role).toContain((await post(who[role], 'save', DECIDE)).status);
  });

  it('with no key nothing is sent, and it says so', async () => {
    const r = await post(who.owner, 'ask', { seen: SEEN });
    expect([r.status, r.json.error]).toEqual([400, 'The expert is not set up on this server, so nothing was sent.']);
  });

  it('another company sees its own names only', async () => {
    const mine = JSON.stringify(expectStatus(await get(who.owner), 200, 'mine').json), theirs = JSON.stringify(expectStatus(await get(who.outsider), 200, 'theirs').json);
    expect([mine.includes('Expert Flow Plating'), theirs.includes('Expert Flow Plating'), theirs.includes('Another Expert Plating')]).toEqual([true, false, true]);
  });
});
