/**
 * Oversized and malformed JSON bodies: a request the client controls must
 * get a 4xx, never a 500 (a 500 here is a database error the route did not
 * validate for: MySQL strict mode refuses a value longer than its column).
 * Cells that answer 500 today are it.fails, each naming its cause.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { api } from '../support/api';
import { rowCounts, tableChecksums } from '../support/db';
import { buildWorld, type World } from '../support/world';

let w: World;
beforeAll(async () => {
  w = await buildWorld();
});

type Probe = { method: 'POST' | 'PUT'; url: (w: World) => string; token: (w: World) => string };
const P = (method: Probe['method'], url: Probe['url'], token: Probe['token'] = (w) => w.users.owner.token): Probe => ({ method, url, token });

const send = (p: Probe, opts: { json?: unknown; raw?: string }) =>
  p.method === 'POST' ? api.post(p.url(w), { token: p.token(w), ...opts }) : api.put(p.url(w), { token: p.token(w), ...opts });

// ── Malformed JSON ──────────────────────────────────────────────────────────
// Routes whose body is optional by design (duplicate, pubchem enrich) or that
// answer before parsing (insights without a model key) are not listed.
const JSON_ROUTES: Array<[string, Probe, string | null]> = [
  ['POST /api/auth/signup', P('POST', () => '/api/auth/signup'), null],
  ['POST /api/auth/login', P('POST', () => '/api/auth/login'), null],
  ['POST /api/auth/verify-email', P('POST', () => '/api/auth/verify-email'), null],
  ['POST /api/auth/password/forgot', P('POST', () => '/api/auth/password/forgot'), null],
  ['POST /api/auth/password/reset', P('POST', () => '/api/auth/password/reset'), null],
  ['POST /api/auth/password/change', P('POST', () => '/api/auth/password/change'), null],
  ['PUT /api/auth/profile', P('PUT', () => '/api/auth/profile'), null],
  ['POST /api/orgs/members', P('POST', () => '/api/orgs/members'), null],
  ['POST /api/invitations/peek', P('POST', () => '/api/invitations/peek'), null],
  ['POST /api/invitations/accept', P('POST', () => '/api/invitations/accept'), null],
  ['POST /api/invitations/decline', P('POST', () => '/api/invitations/decline'), null],
  ['POST /api/orgs/current/export', P('POST', () => '/api/orgs/current/export'), null],
  // R6.11: the second step and your second factors, and the company's rule.
  ['POST /api/auth/second-step', P('POST', () => '/api/auth/second-step'), null],
  ['POST /api/auth/second-factor/app', P('POST', () => '/api/auth/second-factor/app'), null],
  ['POST /api/auth/second-factor/app/confirm', P('POST', () => '/api/auth/second-factor/app/confirm'), null],
  ['POST /api/auth/second-factor/recovery-codes', P('POST', () => '/api/auth/second-factor/recovery-codes'), null],
  ['POST /api/auth/second-factor/passkey/options', P('POST', () => '/api/auth/second-factor/passkey/options'), null],
  ['POST /api/auth/second-factor/passkey', P('POST', () => '/api/auth/second-factor/passkey'), null],
  ['PUT /api/orgs/current/second-factor', P('PUT', () => '/api/orgs/current/second-factor'), null],
  // Since doc 18 (2026-12-14) the V1 study's routes (projects, cases, components, flows, comparisons, the study
  // import) are gone; the books' core write stands in for them.
  ['POST /api/books/entries', P('POST', () => '/api/books/entries'), null],
  ['POST /api/substances', P('POST', () => '/api/substances'), null],
  ['POST /api/integrations/bls/fetch-wage', P('POST', () => '/api/integrations/bls/fetch-wage'), null],
  ['POST /api/integrations/openlca/import', P('POST', () => '/api/integrations/openlca/import', (w) => w.users.padmin.token), null],
];

describe('malformed JSON body -> 4xx', () => {
  for (const [name, probe, bug] of JSON_ROUTES) {
    const test = async () => {
      const before = await rowCounts();
      for (const raw of ['{not json', '{"a":', '\u0000\u0001', '"just a string"', '[]']) {
        const res = await send(probe, { raw });
        expect(res.status, `${name} ${JSON.stringify(raw)}: ${res.text.slice(0, 120)}`).toBeGreaterThanOrEqual(400);
        expect(res.status, `${name} ${JSON.stringify(raw)}`).toBeLessThan(500);
      }
      expect(await rowCounts()).toEqual(before);
    };
    // Fixed: every route reads its body with lib/http.ts readJson, which
    // answers 400 for invalid JSON or a body that is not an object.
    if (bug) it.fails(`${name} (500 today: ${bug})`, test);
    else it(name, test);
  }
});

// ── Oversized fields ───────────────────────────────────────────────────────
const LONG = (n: number) => 'L'.repeat(n);

// The fourth column: the 400 error a too-long value must get (the route names
// the field), or null where 2xx (a safe truncation) or any other 4xx is fine.
const FIELD_PROBES: Array<[string, Probe, (w: World) => unknown, RegExp | null]> = [
  ['PUT /api/auth/profile company 161 chars', P('PUT', () => '/api/auth/profile'), () => ({ fullName: 'ok', company: LONG(161) }), /company.*160 characters/i],
  ['POST /api/auth/signup email 5 KB', P('POST', () => '/api/auth/signup'), () => ({ email: `${LONG(5000)}@x.test`, password: 'Long-enough-1' }), null],
  ['POST /api/auth/login password 5 KB', P('POST', () => '/api/auth/login'), () => ({ email: 'a@b.test', password: LONG(5000) }), null],
  ['POST /api/auth/verify-email token 5 KB', P('POST', () => '/api/auth/verify-email'), () => ({ token: LONG(5000), password: 'Long-enough-1' }), null],
  ['POST /api/auth/password/forgot email 5 KB', P('POST', () => '/api/auth/password/forgot'), () => ({ email: `${LONG(5000)}@x.test` }), null],
  ['POST /api/auth/password/reset password 5 KB', P('POST', () => '/api/auth/password/reset'), () => ({ token: LONG(43), password: LONG(5000) }), null],
  ['POST /api/orgs/members email 5 KB', P('POST', () => '/api/orgs/members'), () => ({ email: `${LONG(5000)}@x.test`, org_role: 'member' }), null],
  ['POST /api/invitations/accept token 5 KB', P('POST', () => '/api/invitations/accept'), () => ({ token: LONG(5000) }), null],
  ['POST /api/invitations/peek token 5 KB', P('POST', () => '/api/invitations/peek'), () => ({ token: LONG(5000) }), null],
  ['POST /api/invitations/decline token 5 KB', P('POST', () => '/api/invitations/decline'), () => ({ token: LONG(5000) }), null],
  ['POST /api/orgs/current/export password 5 KB', P('POST', () => '/api/orgs/current/export'), () => ({ password: LONG(5000) }), null],
  ['POST /api/auth/second-step ticket 5 KB', P('POST', () => '/api/auth/second-step'), () => ({ ticket: LONG(5000), code: '123456' }), null],
  ['POST /api/auth/second-factor/app/confirm code 5 KB', P('POST', () => '/api/auth/second-factor/app/confirm'), () => ({ code: LONG(5000) }), null],
  ['POST /api/auth/second-factor/recovery-codes password 5 KB', P('POST', () => '/api/auth/second-factor/recovery-codes'), () => ({ password: LONG(5000) }), null],
  ['POST /api/auth/second-factor/passkey label 5 KB', P('POST', () => '/api/auth/second-factor/passkey'), () => ({ label: LONG(5000), credential: {} }), null],
  // A credential of junk: the hand-rolled CBOR and key parsing (lib/auth/webauthn.ts) must refuse it, never throw.
  ['POST /api/auth/second-factor/passkey credential of junk 5 KB', P('POST', () => '/api/auth/second-factor/passkey'),
    () => ({ label: 'ok', credential: { id: LONG(5000), rawId: LONG(5000), type: 'public-key', response: { clientDataJSON: LONG(5000), attestationObject: LONG(5000) } } }), null],
  ['POST /api/auth/password/change new password 5 KB', P('POST', () => '/api/auth/password/change'), () => ({ current_password: 'Not-the-password-1', new_password: LONG(5000) }), null],
  ['POST /api/substances name 5 KB', P('POST', () => '/api/substances'),
    () => ({ name: LONG(5000), kind: 'input', unit: 'kg', method: 'CML 2001', impactCategory: 'Global Warming', factorValue: 1, source: 'EPD 2025' }), null],
];

describe('oversized fields -> 4xx or a safe truncation, never 500', () => {
  // Each route checks string lengths against the column sizes in
  // lib/field-limits.ts before it writes anything, and answers 400 naming the
  // field (it used to answer 500, or a misleading 409 "needs migrate-014").
  for (const [name, probe, body, refusal] of FIELD_PROBES) {
    it(name, async () => {
      const before = refusal ? await tableChecksums() : null;
      const res = await send(probe, { json: body(w) });
      expect(res.status, `${name}: ${res.text.slice(0, 160)}`).toBeLessThan(500);
      expect(res.status === 200 || res.status === 201 || (res.status >= 400 && res.status < 500 && res.status !== 409)).toBe(true);
      if (refusal) {
        expect(res.status, res.text.slice(0, 160)).toBe(400);
        expect(res.json.error).toMatch(refusal);
        expect(await tableChecksums(), `${name}: a refused write must change nothing`).toEqual(before);
      }
    });
  }
});

describe('numbers the columns cannot hold', () => {
  // Until doc 18 (2026-12-14): a component quantity, a flow quantity and the case scale, all V1. A book entry's
  // amount is the V2 number a person types.
  it('a book entry of 1e309 or 1e20 is refused with a 4xx, never a 500, and nothing is posted', async () => {
    const before = await tableChecksums();
    for (const amount of ['1e309', '1e20', '99999999999999999999999.99']) {
      const res = await api.post('/api/books/entries', {
        token: w.users.owner.token,
        json: {
          posting_date: w.P.books.date,
          memo: `Huge ${amount}`,
          lines: [{ account_id: w.P.books.account, debit: amount }, { account_id: w.P.books.payable, credit: amount }],
        },
      });
      expect(res.status, `${amount}: ${res.text.slice(0, 160)}`).toBeGreaterThanOrEqual(400);
      expect(res.status, amount).toBeLessThan(500);
    }
    expect(await tableChecksums()).toEqual(before);
  });
});
